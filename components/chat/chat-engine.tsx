// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
"use client"

import { useChat } from "@ai-sdk/react"
import {
    type ChatStatus,
    DefaultChatTransport,
    getToolName,
    isTextUIPart,
    isToolUIPart,
} from "ai"
import { nanoid } from "nanoid"
import { useSearchParams } from "next/navigation"
import type React from "react"
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react"
import { toast } from "sonner"
import type { ValidationState } from "@/components/chat/ValidationCard"
import { useDiagram } from "@/contexts/diagram-context"
import { useDiagramToolHandlers } from "@/hooks/use-diagram-tool-handlers"
import { useDictionary } from "@/hooks/use-dictionary"
import {
    getSelectedAIConfig,
    type UseModelConfigReturn,
    useModelConfig,
} from "@/hooks/use-model-config"
import {
    type SessionData,
    useSessionManager,
} from "@/hooks/use-session-manager"
import { useValidateDiagram } from "@/hooks/use-validate-diagram"
import { getApiEndpoint } from "@/lib/base-path"
import { findCachedResponse } from "@/lib/cached-responses"
import {
    type ChatToolName,
    type ChatUIMessage,
    type MessageSelection,
    noticeMessage,
} from "@/lib/chat-message"
import { buildChatHeaders } from "@/lib/chat-request"
import { chatFetch, requestHistory } from "@/lib/chat-transport"
import {
    type AiCanvasState,
    diagramFingerprint,
    diagramForMessage,
} from "@/lib/diagram-context"
import { isSameDocument } from "@/lib/diagram-diff"
import {
    listDiagramPages,
    pageModelXml,
    placeOnPage,
    replacePageModel,
} from "@/lib/diagram-pages"
import { EMPTY_DRAWIO_DOCUMENT } from "@/lib/drawio/drawio-config"
import {
    clearHighlights,
    fitOpenedDiagram,
    readDiagramDocument,
    selectPage,
} from "@/lib/drawio/editor-bridge"
import { formatMessage } from "@/lib/i18n/utils"
import { isPdfFile, isTextFile } from "@/lib/pdf-utils"
import {
    type DiagramListItem,
    getWorkspaceDiagram,
    type SessionMetadata,
    type StoredMessage,
    sanitizeMessages,
} from "@/lib/session-storage"
import type { UrlData } from "@/lib/url-utils"
import { type FileData, useFileProcessor } from "@/lib/use-file-processor"
import { useQuotaManager } from "@/lib/use-quota-manager"
import { formatXML, isRealDiagram } from "@/lib/utils"
import { markFileSaved, setFileDocumentId } from "@/lib/workspace-file-state"
import { rememberWorkspaceFile } from "@/lib/workspace-files"
import {
    createArchitecture,
    importChiparch,
} from "@/packages/chip-core/architecture.ts"
import { isChipTool } from "@/packages/chip-core/schema.ts"
import { openPage, serialize } from "@/packages/chip-core/xml.ts"
import {
    hideImageData,
    rememberImages,
} from "@/packages/mcp-server/src/embedded-images.ts"
import { parseDrawioFileContent } from "@/packages/mcp-server/src/load-diagram.ts"
import { prepareNewDiagram } from "@/packages/mcp-server/src/new-diagram.ts"
import { BLANK_MXFILE, hasCells } from "@/packages/mcp-server/src/pages.ts"
import { type SelectedCell, useCanvasStore } from "@/stores/canvas-store"
import { useSettingsStore } from "@/stores/settings-store"
import { useUiStore } from "@/stores/ui-store"
import { useVersionsStore } from "@/stores/versions-store"
import { APPENDED_FILE_SECTIONS_PATTERN } from "./message-text"
import { useDiagramStreaming } from "./use-diagram-streaming"
import { useVersions } from "./use-versions"

// sessionStorage key for the unsent input (survives remounts and reloads)
const SESSION_STORAGE_INPUT_KEY = "next-ai-draw-io-input"

const TOOL_ERROR_STATE = "output-error" as const
// 3 to support VLM validation retries (matches MAX_VALIDATION_RETRIES)
const MAX_AUTO_RETRY_COUNT = 3
// Limit for truncation continuation retries
const MAX_CONTINUATION_RETRY_COUNT = 2
// Save the session at most once per second
const SAVE_DEBOUNCE_MS = 1000

/**
 * Check if auto-resubmit should happen based on tool errors.
 * Only checks the LAST tool part (most recent tool call), not all tool parts.
 * A call the user stopped is not one to retry.
 */
function hasToolErrors(messages: ChatUIMessage[]): boolean {
    const lastMessage = messages[messages.length - 1]
    if (lastMessage?.role !== "assistant") return false
    const lastToolPart = lastMessage.parts.filter(isToolUIPart).at(-1)
    return (
        lastToolPart?.state === TOOL_ERROR_STATE &&
        lastToolPart.errorText !== "Stopped by user"
    )
}

/**
 * Snapshots keep the full multi-page document, but the model sees and
 * edits one page, the one the user is viewing (the first when unknown), so
 * give it that page's mxGraphModel. Older snapshots already hold a single
 * mxGraphModel and are returned as is.
 */
function getPageXml(xml: string, pageId: string | null): string {
    if (!xml.includes("<mxfile")) return xml
    const model = pageModelXml(xml, pageId)
    return model ? formatXML(model) : xml
}

/** The page the user is viewing; null with an external draw.io */
function viewedPageId(): string | null {
    return useCanvasStore.getState().currentPageId
}

function selectionOf(message: ChatUIMessage): MessageSelection {
    const selected = message.metadata?.selectedCells
    return Array.isArray(selected) ? selected : []
}

/** The message with the reasoning seconds measured on screen in its metadata */
function withReasoningSeconds(
    message: StoredMessage,
    seconds: Record<number, number> | undefined,
): StoredMessage {
    if (!seconds) return message
    const metadata = (message.metadata ?? {}) as {
        reasoningSeconds?: Record<number, number>
    }
    return {
        ...message,
        metadata: {
            ...metadata,
            reasoningSeconds: { ...metadata.reasoningSeconds, ...seconds },
        },
    }
}

function newLangfuseSessionId() {
    return `session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/**
 * Read the diagram document out of a .drawio, .xml or .drawio.svg file, with
 * its pages inflated: previews and the model read it before draw.io saves
 * it again. A broken or cut off file gives null.
 */
async function readDiagramFile(file: File): Promise<string | null> {
    const text = await file.text()
    if (/\.(?:chiparch|json)$/i.test(file.name)) {
        const { doc, root } = openPage(BLANK_MXFILE)
        createArchitecture(root, importChiparch(JSON.parse(text)))
        return serialize(doc)
    }
    const loaded = parseDrawioFileContent(text)
    return loaded.ok ? withUniquePageIds(loaded.xml) : null
}

/**
 * draw.io refuses a file whose pages share an id (EditorUi.setFileData: a
 * page without one gets its index, and ids are looked up in a plain object,
 * so "constructor" counts as taken too). Ids the file writes keep their
 * pages, for links to them; the others get a new one.
 */
function withUniquePageIds(xml: string): string {
    const doc = new DOMParser().parseFromString(xml, "text/xml")
    const pages = Array.from(doc.getElementsByTagName("diagram"))
    const usable = (id: string) => !(id in {})
    const written = pages.map((page) => page.getAttribute("id"))
    const taken = new Set<string>()
    const ids: (string | null)[] = written.map((id) => {
        if (id === null || taken.has(id) || !usable(id)) return null
        taken.add(id)
        return id
    })
    let changed = false
    pages.forEach((page, i) => {
        if (ids[i] !== null) return
        // As draw.io would number it, or else a new id
        let id = written[i] ?? String(i)
        if (taken.has(id) || !usable(id)) {
            const base = id && usable(id) ? id : "page"
            let n = 1
            while (taken.has(`${base}-${n}`)) n++
            id = `${base}-${n}`
        }
        taken.add(id)
        // Assign the same default as draw.io, so AI can target it before
        // the editor writes the file back.
        if (id !== written[i]) {
            page.setAttribute("id", id)
            changed = true
        }
    })
    return changed ? new XMLSerializer().serializeToString(doc) : xml
}

/** Update the current entry synchronously. A queued route navigation
 * from autosave could otherwise reopen the previous chat after New Chat. */
function replaceSessionInUrl(id: string | null) {
    const url = new URL(window.location.href)
    if (id) url.searchParams.set("session", id)
    else url.searchParams.delete("session")
    if (url.href !== window.location.href)
        window.history.replaceState(null, "", url)
}

// An attachment that could not be read (its file went away meanwhile)
class FileReadError extends Error {}

export interface ChatEngine {
    messages: ChatUIMessage[]
    status: ChatStatus
    error: Error | undefined
    isBusy: boolean
    /** The chat on screen is being left (saved, then another one shown) */
    isLeaving: boolean
    setMessages: (messages: ChatUIMessage[]) => void
    stop: () => void

    input: string
    setInput: (value: string) => void
    files: File[]
    pdfData: Map<File, FileData>
    setFiles: (files: File[]) => void
    urlData: Map<string, UrlData>
    setUrlData: React.Dispatch<React.SetStateAction<Map<string, UrlData>>>
    isExtractingAttachments: boolean

    /** Whether the message was sent */
    interruptAndSend: () => Promise<void>
    submit: () => Promise<boolean>
    improveWithSuggestions: (feedback: string) => Promise<void>
    regenerate: (messageIndex: number) => Promise<void>
    retryLastMessage: () => Promise<void>
    /** False when nothing was sent (another answer is being prepared) */
    editMessage: (messageIndex: number, newText: string) => Promise<boolean>

    /** Selected shapes that will be sent with the next message */
    chatSelection: SelectedCell[]
    dismissSelection: () => void

    sessions: SessionMetadata[]
    currentSessionId: string | null
    currentTitle: string | null
    isRestored: boolean
    diagramId: string
    getDiagramId: () => string
    diagramTitle: string
    diagrams: DiagramListItem[]
    targetPageId: string
    setTargetPage: (id: string) => void
    newChat: () => Promise<void>
    newDiagram: () => Promise<void>
    closeDiagram: () => Promise<void>
    selectDiagram: (id: string) => Promise<void>
    renameDiagram: (title: string) => void
    compactHistory: () => void
    selectSession: (id: string) => Promise<void>
    deleteSession: (id: string) => Promise<void>
    renameSession: (title: string) => Promise<void>
    /** keepComposer: what is typed and attached stays (a file dropped there) */
    openDiagramFile: (
        file: File,
        options?: {
            keepComposer?: boolean
            token?: string
            handle?: FileSystemFileHandle
        },
    ) => Promise<void>
    /**
     * Save the chat on screen, then leave the page (another language) with
     * the chat's session id; nothing happens while an answer runs
     */
    leavePage: (go: (sessionId: string | null) => void) => Promise<void>

    restoreVersion: (versionId: string) => void
    undoVersion: (versionId: string) => void

    langfuseSessionId: string
    loadedMessageIdsRef: React.RefObject<Set<string>>
    /** Seconds of the reasoning rows that streamed on screen */
    reasoningSecondsRef: React.RefObject<Map<string, Record<number, number>>>
    /** Stop was pressed in the turn on screen (until the next message) */
    stoppedRef: React.RefObject<boolean>
    validationStates: Record<string, ValidationState>
    modelConfig: UseModelConfigReturn
}

const ChatEngineContext = createContext<ChatEngine | null>(null)

export function useChatEngine(): ChatEngine {
    const engine = useContext(ChatEngineContext)
    if (!engine) {
        throw new Error("useChatEngine must be used inside ChatEngineProvider")
    }
    return engine
}

export function ChatEngineProvider({
    children,
}: {
    children: React.ReactNode
}) {
    const {
        loadDiagram: onDisplayChart,
        fetchDiagramXml,
        fetchDiagramDocument,
        hasPendingLoad,
        handleDiagramAutoSave,
        chartXML,
        chartXMLRef,
        latestSvgRef,
        clearDiagram,
        getThumbnailSvg,
        captureValidationPng,
        startTurn,
    } = useDiagram()

    const dict = useDictionary()
    const searchParams = useSearchParams()
    const urlSessionId = searchParams.get("session")

    const vlmValidationEnabled = useSettingsStore((s) => s.vlmValidationEnabled)
    const openSettings = useUiStore((s) => s.openSettings)
    const focusComposer = useUiStore((s) => s.focusComposer)

    const { files, pdfData, handleFileChange, setFiles } = useFileProcessor({
        tooLong: dict.errors.fileTooLong,
        readFailed: dict.errors.fileReadFailed,
    })
    const [urlData, setUrlData] = useState<Map<string, UrlData>>(new Map())
    const filesRef = useRef(files)
    filesRef.current = files
    const urlDataRef = useRef(urlData)
    urlDataRef.current = urlData

    const modelConfig = useModelConfig()
    const sessionManager = useSessionManager({ initialSessionId: urlSessionId })
    const [documentInfo, setDocumentInfoState] = useState(() => ({
        id: nanoid(),
        title: "",
    }))
    const documentInfoRef = useRef(documentInfo)
    useEffect(() => {
        setFileDocumentId(documentInfo.id)
    }, [documentInfo.id])
    const emptyChatBaseXmlRef = useRef<string | null>(null)
    const setDocumentInfo = (info: { id: string; title: string }) => {
        setFileDocumentId(info.id)
        documentInfoRef.current = info
        setDocumentInfoState(info)
    }
    const [targetPageId, setTargetPageId] = useState("")
    const targetPageRef = useRef("")
    const setTargetPage = (id: string) => {
        targetPageRef.current = id
        setTargetPageId(id)
        if (id) selectPage(id)
    }
    const [compactThrough, setCompactThrough] = useState<string>()
    const compactThroughRef = useRef<string | undefined>(undefined)
    const setCompactionPoint = (id: string | undefined) => {
        compactThroughRef.current = id
        setCompactThrough(id)
    }

    const draftBySession = useRef(new Map<string, string>())
    const [input, setInputState] = useState("")

    // Restore the unsent input from sessionStorage. A prompt in the address
    // (?prompt=, from the docs' gallery) wins, is kept like typed text, and
    // leaves the address so a reload does not bring it back.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search)
        const prompt = params.get("prompt")
        if (prompt) {
            try {
                sessionStorage.setItem(SESSION_STORAGE_INPUT_KEY, prompt)
            } catch {}
            params.delete("prompt")
            const query = params.toString()
            window.history.replaceState(
                window.history.state,
                "",
                `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
            )
        }
        let savedInput = prompt
        try {
            savedInput ??= sessionStorage.getItem(SESSION_STORAGE_INPUT_KEY)
        } catch {}
        if (savedInput) {
            inputRef.current = savedInput
            setInputState(savedInput)
        }
    }, [])

    // Latest composer contents, for code that runs after an await
    const inputRef = useRef("")
    const setInput = useCallback((value: string) => {
        inputRef.current = value
        setInputState(value)
        try {
            if (value) sessionStorage.setItem(SESSION_STORAGE_INPUT_KEY, value)
            else sessionStorage.removeItem(SESSION_STORAGE_INPUT_KEY)
        } catch {
            // A full or disabled storage area must not prevent editing or sending.
            try {
                sessionStorage.removeItem(SESSION_STORAGE_INPUT_KEY)
            } catch {}
        }
    }, [])

    const quotaManager = useQuotaManager({
        onConfigModel: () => openSettings("models"),
    })

    const [langfuseSessionId, setLangfuseSessionId] =
        useState(newLangfuseSessionId)

    // Title for a session that is not saved yet (opened file, early rename)
    const [pendingTitle, setPendingTitleState] = useState<string | null>(null)
    const pendingTitleRef = useRef<string | null>(null)
    const setPendingTitle = (title: string | null) => {
        pendingTitleRef.current = title
        setPendingTitleState(title)
    }

    // XML snapshot taken before each user message (keyed by message index)
    const xmlSnapshotsRef = useRef<Map<number, string>>(new Map())
    // The page the running turn's model reads and writes: the one the user
    // viewed when the message was sent (null: the first page)
    const turnPageIdRef = useRef<string | null>(null)
    // The canvas after each change the model made, by tool call: a message
    // sends the canvas only when it differs (lib/diagram-context.ts)
    const aiCanvasStatesRef = useRef<Map<string, AiCanvasState>>(new Map())
    // Index of the user message whose turn is running (versions belong to it)
    const currentTurnRef = useRef(0)
    const turnRevisionRef = useRef(0)
    // The chat (its generation) the running turn was sent in: a reply that
    // ends after another chat came on screen has nothing to say there
    const turnChatRef = useRef(0)

    const hasRestoredRef = useRef(false)
    const [isRestored, setIsRestored] = useState(false)

    // Session loaded without a diagram (prevents thumbnail contamination)
    const justLoadedSessionIdRef = useRef<string | null>(null)
    useEffect(() => {
        if (chartXML) justLoadedSessionIdRef.current = null
    }, [chartXML])

    const chipStepsRef = useRef(new Set<string>())
    const autoRetryCountRef = useRef(0)
    const continuationRetryCountRef = useRef(0)
    // Partial XML when output was truncated; non-empty means continuation mode
    const partialXmlRef = useRef<string>("")
    // Diagram before a cut off drawing, whose half drawn preview stays on
    // the canvas while append_diagram finishes it
    const continuationOriginalRef = useRef<string | null>(null)
    // Tool calls already applied, so remounts never replay old outputs
    const processedToolCallsRef = useRef<Set<string>>(new Set())
    // Set by Stop until the user sends the next message
    const stoppedRef = useRef(false)
    const preparingSendRef = useRef(false)
    // Set while the chat on screen is left (saved, then another one put on
    // screen): an answer started meanwhile would land in the next chat
    const leavingRef = useRef(false)
    const [isLeaving, setIsLeaving] = useState(false)
    // The user's provider the current turn was sent to, for its errors
    const requestProviderIdRef = useRef<string | undefined>(undefined)
    // Presses of Stop: a check that began before one still knows of it after
    // the next message clears stoppedRef
    const stopCountRef = useRef(0)
    // Diagram before each streamed display_diagram and edit_diagram preview
    // (key: toolCallId), shared between the streaming preview and the tool
    // handler
    const editDiagramOriginalXmlRef = useRef<Map<string, string>>(new Map())
    const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const [validationStates, setValidationStates] = useState<
        Record<string, ValidationState>
    >({})
    const handleValidationStateChange = useCallback(
        (toolCallId: string, state: ValidationState) => {
            setValidationStates((prev) => ({ ...prev, [toolCallId]: state }))
        },
        [],
    )

    // Failed VLM validations in the current user turn (reset on user action)
    const validationRetryCountRef = useRef(0)
    const { validateWithFallback, cancel: cancelValidation } =
        useValidateDiagram()

    const { handleToolCall } = useDiagramToolHandlers({
        partialXmlRef,
        continuationOriginalRef,
        editDiagramOriginalXmlRef,
        processedToolCallsRef,
        validationRetryCountRef,
        // A preview undone just before the tool call is in this one already
        chartXMLRef,
        turnPageIdRef,
        aiCanvasStatesRef,
        onDisplayChart,
        onFetchChart: fetchDiagramXml,
        onFetchDocument: fetchDiagramDocument,
        confirmCommit: async (before, expected) => {
            const actual = await fetchDiagramDocument()
            if (
                !isSameDocument(actual, expected) &&
                isSameDocument(actual, before)
            ) {
                throw new Error(
                    "The canvas did not apply the requested change. Inspect the current drawing and retry.",
                )
            }
        },
        fitNewShapes: (pageId) => {
            if (!pageId || pageId === viewedPageId()) fitOpenedDiagram()
        },
        captureValidationPng,
        validateDiagram: validateWithFallback,
        enableVlmValidation: vlmValidationEnabled,
        sessionId: langfuseSessionId,
        watchStop: () => {
            const stopsBefore = stopCountRef.current
            // Also when the page is gone
            return () =>
                stoppedRef.current ||
                stopCountRef.current !== stopsBefore ||
                !mountedRef.current
        },
        onValidationStateChange: handleValidationStateChange,
    })

    // The turn ends without finishing a cut off drawing: back to the
    // diagram before it
    const abandonContinuation = () => {
        const original = continuationOriginalRef.current
        if (original === null) return
        continuationOriginalRef.current = null
        // Previews drawn since are on top of the cut off one: none of them
        // may be undone to it later
        for (const id of editDiagramOriginalXmlRef.current.keys()) {
            processedToolCallsRef.current.add(id)
        }
        editDiagramOriginalXmlRef.current.clear()
        onDisplayChart(original, true, "revert")
    }

    // Requests made in the turn so far. The first carries the diagram the
    // message was sent with (exported then, or the snapshot it is sent
    // again from). Each later one, an automatic retry after a tool error,
    // carries the canvas as it is then: a drawing is committed before its
    // screenshot check can fail, and the model must go on from that
    // drawing, not from the one before the turn.
    const turnRequestsRef = useRef(0)
    const turnBeforeXmlRef = useRef<string | null>(null)
    const compactRetryRef = useRef(false)
    const transport = useMemo(
        () =>
            new DefaultChatTransport<ChatUIMessage>({
                api: getApiEndpoint("/api/chat"),
                fetch: chatFetch,
                prepareSendMessagesRequest: ({
                    id,
                    messages,
                    body,
                    trigger,
                    messageId,
                }) => {
                    const history = requestHistory(messages)
                    return {
                        body: {
                            ...body,
                            ...(history.trimmed && { continuation: true }),
                            compactThrough: compactThroughRef.current,
                            compactHistory: compactRetryRef.current,
                            ...(turnRequestsRef.current++ > 0 && {
                                continuation: true,
                                xml: hideImageData(
                                    getPageXml(
                                        chartXMLRef.current,
                                        turnPageIdRef.current,
                                    ),
                                ),
                            }),
                            id,
                            messages: history.messages,
                            trigger,
                            messageId,
                        },
                    }
                },
            }),
        [chartXMLRef],
    )

    const {
        messages,
        sendMessage,
        addToolOutput,
        status,
        error,
        setMessages,
        stop,
    } = useChat<ChatUIMessage>({
        transport,
        onToolCall: async ({ toolCall }) => {
            await handleToolCall({ toolCall }, addToolOutputSafely)
        },
        onFinish: ({ message, isAbort, isError, finishReason }) => {
            // Stopped, failed, or the reply just ended (a closed connection):
            // tool calls still streaming never reach the tool handler. Mark
            // them handled so a later render of the stream does not draw
            // their preview again.
            const cut = message.parts
                .filter(isToolUIPart)
                .filter((part) => part.state === "input-streaming")
            for (const part of cut) {
                processedToolCallsRef.current.add(part.toolCallId)
            }
            // A call that started just before Stop was not on screen yet, so
            // Stop did not mark it: it was stopped too, not cut off (Stop,
            // or the page going, aborts a reply). Not once another chat is
            // on screen: the call is not among its messages.
            if (isAbort && getChatGeneration() === turnChatRef.current) {
                for (const part of cut) stopToolCall(part)
            }
            if (isAbort || isError) return
            const latestPrompt =
                messagesRef.current
                    .findLast((m) => m.role === "user")
                    ?.parts.filter(isTextUIPart)
                    .map((part) => part.text)
                    .join(" ") ?? ""
            const reply = message.parts
                .filter(isTextUIPart)
                .map((part) => part.text)
                .join(" ")
            if (
                getChatGeneration() === turnChatRef.current &&
                cut.length === 0 &&
                turnBeforeXmlRef.current !== null &&
                (/(?:请|帮我|给我|^)(?:绘制|画一|画个|新增|添加|修改|更新|移动|删除|生成)|(?:^|please |can you )(?:draw|create|add|edit|update|move|remove|generate)\b/i.test(
                    latestPrompt.trim(),
                ) ||
                    /(?:已|已经)(?:绘制|画好|完成绘图|添加|修改|更新|生成)|\bI(?:'ve| have) (?:drawn|added|created|updated|edited|modified|removed)\b/i.test(
                        reply,
                    )) &&
                diagramFingerprint(
                    getPageXml(chartXMLRef.current, turnPageIdRef.current),
                ) === turnBeforeXmlRef.current &&
                !message.parts.some(isToolUIPart)
            ) {
                setMessages((current) => [
                    ...current,
                    noticeMessage({ text: dict.workbench.noCanvasChange }),
                ])
            }
            // The output budget ran out before the model called a tool (its
            // thinking took it all): nothing was drawn
            const outOfTokens =
                finishReason === "length" && !message.parts.some(isToolUIPart)
            if (cut.length === 0 && !outOfTokens) return
            // Ended with no error and no diagram: undo the preview, and say
            // so, as an error does (with Retry)
            const [originalXml] = editDiagramOriginalXmlRef.current.values()
            if (originalXml) onDisplayChart(originalXml, true, "revert")
            editDiagramOriginalXmlRef.current.clear()
            abandonContinuation()
            // Not in another chat that came on screen meanwhile
            if (getChatGeneration() !== turnChatRef.current) return
            setMessages((currentMessages) => [
                ...currentMessages,
                noticeMessage({
                    text: outOfTokens
                        ? dict.errors.llm.output_truncated
                        : dict.errors.answerEndedEarly,
                }),
            ])
        },
        onError: (error) => {
            // A diagram still streaming when the request failed never
            // reaches the tool handler: undo its preview. Only previews not
            // handled yet are stored, and the first one holds the diagram
            // before any of them.
            const [originalXml] = editDiagramOriginalXmlRef.current.values()
            if (originalXml) onDisplayChart(originalXml, true, "revert")
            editDiagramOriginalXmlRef.current.clear()
            abandonContinuation()

            // Server errors are JSON: a quota limit ({type: request, token or
            // tpm}), a provider error ({type: "provider", code, message}) or
            // {error}. The SDK puts the response body in error.message.
            let data: any = null
            try {
                data = JSON.parse(error.message)
            } catch {
                // Plain text, e.g. a network failure in the browser
            }
            if (data?.type === "request") {
                quotaManager.showQuotaLimitToast(data.used, data.limit)
                return
            }
            if (data?.type === "token") {
                quotaManager.showTokenLimitToast(data.used, data.limit)
                return
            }
            if (data?.type === "tpm") {
                quotaManager.showTPMLimitToast(data.limit)
                return
            }

            const isAccessCodeError = String(
                data?.error ?? error.message,
            ).includes("Invalid or missing access code")
            if (!isAccessCodeError)
                console.error("Chat error", data?.code ?? "request_failed")

            // A hint the user can act on, then the provider's own words
            let text: string = error.message
            let openModelConfig = false
            if (data?.type === "provider") {
                if (data.code === "context_too_long") {
                    compactRetryRef.current = true
                    toast.info(dict.workbench.longInput)
                }
                const hints = dict.errors.llm as Record<string, string>
                const hint = hints[data.code]
                text =
                    hint && data.message
                        ? `${hint}\n\n${data.message}`
                        : hint || data.message
                openModelConfig = [
                    "invalid_api_key",
                    "forbidden",
                    "model_not_found",
                    "server_key_forbidden",
                ].includes(data.code)
            } else if (typeof data?.error === "string") {
                text = data.error
            } else if (
                error.name === "TimeoutError" ||
                error.message === "Chat stream timed out"
            ) {
                text = dict.workbench.timedOut
            } else if (error.message === "Failed to fetch") {
                text = dict.errors.networkError
            }

            // Not in another chat that came on screen meanwhile
            if (getChatGeneration() !== turnChatRef.current) return

            // The provider the turn was sent to (none for a server model);
            // the model selected may have changed since, e.g. in another tab
            const providerId = requestProviderIdRef.current

            // In the chat, so it is cleared with the conversation; with a
            // button that opens model settings, on the page of the provider
            // that refused
            setMessages((currentMessages) => [
                ...currentMessages,
                noticeMessage({
                    text,
                    ...(openModelConfig && { openModelConfig, providerId }),
                }),
            ])

            if (isAccessCodeError) openSettings("general")
        },
        // Re-render streamed messages at most every 150 ms. The streaming
        // diagram preview draws on each update, so this also limits redraws
        experimental_throttle: 150,
        sendAutomaticallyWhen: ({ messages }) => {
            const send = shouldSendAgain(messages)
            // The turn ends here
            if (!send) abandonContinuation()
            return send
        },
    })

    // The SDK applies a tool output to the last message of the chat on
    // screen when its turn comes (after a running tool call). One of a chat
    // that was left belongs to none of these messages; and a chat emptied
    // meanwhile (New Chat right after Stop) has none to apply it to.
    const addToolOutputSafely = (
        params: Parameters<typeof addToolOutput>[0],
    ) => {
        if (getChatGeneration() !== turnChatRef.current)
            return Promise.resolve()
        return Promise.resolve(addToolOutput(params)).catch((error: unknown) =>
            console.warn("[chat] Tool output not applied:", error),
        )
    }

    // A call the user stopped before it reached the tool handler. The SDK
    // finds the call by its id; the tool name is for the types only.
    const stopToolCall = (part: Parameters<typeof getToolName>[0]) =>
        addToolOutputSafely({
            tool: getToolName(part) as ChatToolName,
            toolCallId: part.toolCallId,
            state: "output-error",
            errorText: "Stopped by user",
        })

    // After each request: send the next one (retry, continue a cut off
    // drawing) or end the turn
    const shouldSendAgain = (messages: ChatUIMessage[]) => {
        // The user stopped: a tool result that arrives later (a VLM
        // check still running) must not start a new request
        if (stoppedRef.current) return false
        // Another chat came on screen: these are its messages, and the
        // request would carry the left chat's diagram. Nor from a page that
        // is gone (its aborted turn's tool outputs still arrive).
        if (getChatGeneration() !== turnChatRef.current) return false
        if (!mountedRef.current) return false

        const isInContinuationMode = partialXmlRef.current.length > 0
        const shouldRetry = hasToolErrors(messages)

        // A successful native tool also needs a follow-up: the model may need
        // its new IDs to connect more pins, verify the edit, or answer the user.
        const message = messages.at(-1)
        const parts = message?.parts ?? []
        const step = parts.slice(
            parts.findLastIndex((p) => p.type === "step-start") + 1,
        )
        const calls = step.filter(isToolUIPart)
        const last = calls.at(-1)
        if (
            !shouldRetry &&
            message?.role === "assistant" &&
            last &&
            isChipTool(getToolName(last)) &&
            calls.every((p) => p.state === "output-available") &&
            !step
                .slice(step.indexOf(last) + 1)
                .some((p) => p.type === "text" && p.text.trim()) &&
            !chipStepsRef.current.has(last.toolCallId) &&
            chipStepsRef.current.size < 16
        ) {
            chipStepsRef.current.add(last.toolCallId)
            return true
        }

        if (!shouldRetry) {
            autoRetryCountRef.current = 0
            continuationRetryCountRef.current = 0
            partialXmlRef.current = ""
            return false
        }

        if (isInContinuationMode) {
            if (
                continuationRetryCountRef.current >=
                MAX_CONTINUATION_RETRY_COUNT
            ) {
                toast.error(
                    formatMessage(dict.errors.continuationRetryLimit, {
                        max: MAX_CONTINUATION_RETRY_COUNT,
                    }),
                )
                continuationRetryCountRef.current = 0
                partialXmlRef.current = ""
                return false
            }
            continuationRetryCountRef.current++
        } else {
            if (autoRetryCountRef.current >= MAX_AUTO_RETRY_COUNT) {
                toast.error(
                    formatMessage(dict.errors.retryLimit, {
                        max: MAX_AUTO_RETRY_COUNT,
                    }),
                )
                autoRetryCountRef.current = 0
                partialXmlRef.current = ""
                return false
            }
            autoRetryCountRef.current++
        }
        return true
    }

    const isBusy = status === "streaming" || status === "submitted"
    // isBusy of the latest render, for code that runs after an await
    const busyRef = useRef(isBusy)
    busyRef.current = isBusy
    // Canvas components (version cards, the compare dialog, "ask AI") read
    // the busy flag from the canvas store
    useEffect(() => {
        useCanvasStore.getState().set({ isBusy })
    }, [isBusy])
    // The page goes (another language mounts a new one): the answer stops,
    // so it cannot reach the next page's canvas
    const stopRef = useRef(stop)
    stopRef.current = stop
    // (Development runs this twice, with a cleanup in between)
    const mountedRef = useRef(false)
    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            stopRef.current()
        }
    }, [])
    // While an answer is sent or streams in, the chat must stay on screen:
    // the rest of the answer and its diagram would land in another chat
    // (Between the requests of one turn the SDK is idle for a moment; a cut
    // off drawing still waiting for its continuation keeps the turn going)
    const isTurnActive = () =>
        busyRef.current ||
        preparingSendRef.current ||
        continuationOriginalRef.current !== null
    // Sending, version actions: not during an answer, nor while leaving
    const canStartTurn = () => !isTurnActive() && !leavingRef.current

    // Message IDs loaded from a session (skip animations and replays)
    const loadedMessageIdsRef = useRef<Set<string>>(new Set())
    // Seconds each reasoning row took as it streamed (message id, then the
    // index of the row's first part); saved in the messages' metadata
    const reasoningSecondsRef = useRef(
        new Map<string, Record<number, number>>(),
    )

    useDiagramStreaming({
        messages,
        processedToolCallsRef,
        editDiagramOriginalXmlRef,
        loadedMessageIdsRef,
        turnPageIdRef,
    })

    const { restoreVersion, undoVersion } = useVersions({
        currentTurnRef,
        isBusy,
        isTurnActive: () => !canStartTurn(),
        getChatGeneration: sessionManager.getChatGeneration,
    })

    // ---------------------------------------------------------------------
    // Selection sent with the next message
    // ---------------------------------------------------------------------

    const selection = useCanvasStore((s) => s.selection)
    const [dismissedSelectionKey, setDismissedSelectionKey] = useState("")
    const selectionKey = selection.map((c) => c.id).join(",")
    const chatSelection =
        selectionKey === dismissedSelectionKey ? [] : selection
    // Once nothing is selected, picking the same shapes again attaches them
    useEffect(() => {
        if (selection.length === 0) setDismissedSelectionKey("")
    }, [selection.length])
    const dismissSelection = useCallback(
        () => setDismissedSelectionKey(selectionKey),
        [selectionKey],
    )

    // ---------------------------------------------------------------------
    // Sessions
    // ---------------------------------------------------------------------

    const messagesRef = useRef(messages)
    useEffect(() => {
        messagesRef.current = messages
    }, [messages])

    // Last synced session ID, to detect external changes (URL back/forward)
    const lastSyncedSessionIdRef = useRef<string | null>(null)
    // Message arrays of our own saves. A session holding one of them was
    // created by our own save, so it must not be treated as an external
    // switch (with two saves of a new chat at once, the first creates it).
    const savedMessagesRef = useRef(new WeakSet<object>())
    // Session was just loaded (skip the auto-save that would reorder it)
    const justLoadedSessionRef = useRef(false)

    const abandonContinuationRef = useRef(abandonContinuation)
    abandonContinuationRef.current = abandonContinuation
    // The chat on screen is left while its answer comes in: the answer stops
    // (also a screenshot check), and its calls are done with, so a render
    // that still shows its messages does not keep the next chat's diagram
    // as the one from before their previews
    const stopAnswerOfChatLeft = useCallback(() => {
        stopCountRef.current++
        cancelValidation()
        stopRef.current()
        // As Stop does: a cut off drawing waits for no continuation
        abandonContinuationRef.current()
        const last = messagesRef.current[messagesRef.current.length - 1]
        for (const part of (last?.parts ?? []) as any[]) {
            if (part.toolCallId)
                processedToolCallsRef.current.add(part.toolCallId)
        }
    }, [cancelValidation])

    // Counts the chats put on screen; the state changes in the render that
    // shows the chat's messages, which can come a render after its session
    const shownChatsRef = useRef(0)
    const [shownChats, setShownChats] = useState(0)
    // The messages shown when another chat was put on screen: useChat can
    // show that chat's own up to 150 ms later than the rest of its state
    const messagesBeforeShownRef = useRef<ChatUIMessage[] | null>(null)

    const lastDraftSessionRef = useRef<string | null>(null)
    const syncUIWithSession = useCallback(
        (
            data:
                | (SessionData & {
                      id?: string
                      document?: { title: string; showCanvas?: boolean }
                  })
                | null,
            keepDocument = false,
            keepComposer = false,
        ) => {
            // An answer still coming in belongs to the chat that was on
            // screen (browser back or forward): it stops, before this chat's
            // messages are put in its place, so none of it lands here
            if (busyRef.current) stopAnswerOfChatLeft()
            // They act on the chat that was on screen: its canvas (Undo of
            // a restore) or leaving it unsaved, and so does its title
            // waiting for a session
            toast.dismiss("version-restored")
            toast.dismiss("session-save-leave")
            setPendingTitle(null)
            emptyChatBaseXmlRef.current = keepDocument
                ? chartXMLRef.current
                : null
            if (!keepComposer) {
                const leaving = lastDraftSessionRef.current
                if (leaving) {
                    if (inputRef.current)
                        draftBySession.current.set(leaving, inputRef.current)
                    else draftBySession.current.delete(leaving)
                }
                clearComposer()
                if (data?.id)
                    setInput(draftBySession.current.get(data.id) ?? "")
            }
            lastDraftSessionRef.current = data?.id ?? null
            setLangfuseSessionId(data?.id ?? newLangfuseSessionId())
            setValidationStates({})
            aiCanvasStatesRef.current.clear()
            clearHighlights()
            setTargetPage(data?.targetPageId ?? "")
            setCompactionPoint(data?.compactThrough)
            compactRetryRef.current = false
            // A file can have no shapes and still be an explicit drawing,
            // for example a blank sheet with a custom paper size.
            useUiStore
                .getState()
                .setHeroDismissed(
                    !!data &&
                        (data.messages.length > 0 ||
                            (data.document?.showCanvas ??
                                (!!data.diagramXml &&
                                    data.diagramXml !==
                                        EMPTY_DRAWIO_DOCUMENT))),
                )
            // Its versions are not this chat's (old ones share their ids)
            useUiStore.getState().closeCompare()
            // Comes with this chat's state, in the same render
            shownChatsRef.current++
            setShownChats(shownChatsRef.current)
            messagesBeforeShownRef.current = messagesRef.current
            // Diagrams from before a preview of the chat left: saves and an
            // undone preview of this chat must not bring them here. A Stop
            // there is not one here either.
            editDiagramOriginalXmlRef.current.clear()
            continuationOriginalRef.current = null
            stoppedRef.current = false
            if (data) {
                const id =
                    data.diagramId ?? data.id ?? documentInfoRef.current.id
                const sameDocument = id === documentInfoRef.current.id
                setDocumentInfo({
                    id,
                    title:
                        data.diagramTitle ??
                        data.document?.title ??
                        data.title ??
                        "",
                })
                loadedMessageIdsRef.current = new Set(
                    (data.messages as { id: string }[]).map((m) => m.id),
                )
                setMessages(data.messages as unknown as ChatUIMessage[])
                xmlSnapshotsRef.current = new Map(data.xmlSnapshots)
                // The chat's messages show the model the canvas they were
                // sent with, pictures as references: its XML may name any
                // of them (embedded-images.ts)
                for (const xml of xmlSnapshotsRef.current.values()) {
                    rememberImages(xml)
                }
                if (data.diagramXml) {
                    if (
                        !sameDocument ||
                        chartXMLRef.current !== data.diagramXml
                    ) {
                        onDisplayChart(data.diagramXml, true, "load", {
                            pageId: data.targetPageId ?? null,
                        })
                    }
                } else if (!sameDocument) clearDiagram()
                if (!isRealDiagram(data.diagramXml)) latestSvgRef.current = ""
                useVersionsStore.getState().setVersions(data.versions ?? [])
            } else {
                loadedMessageIdsRef.current = new Set()
                setMessages([])
                xmlSnapshotsRef.current.clear()
                if (!keepDocument) {
                    setDocumentInfo({ id: nanoid(), title: "" })
                    sessionManager.setDocumentBase(undefined)
                    clearDiagram()
                }
                useVersionsStore.getState().clear()
            }
        },
        [
            setMessages,
            onDisplayChart,
            clearDiagram,
            stopAnswerOfChatLeft,
            sessionManager.setDocumentBase,
        ],
    )

    const buildSessionData = useCallback(
        async (
            options: { withThumbnail?: boolean } = {},
        ): Promise<SessionData> => {
            // Read together, before the wait for the thumbnail: what changes
            // meanwhile goes into the next save, not half into this one.
            // A drawing still streaming (the tab is hidden mid-answer) is
            // not saved: the diagram before its preview is.
            const [previewOriginal] = editDiagramOriginalXmlRef.current.values()
            const currentDiagramXml =
                continuationOriginalRef.current ??
                previewOriginal ??
                (!hasPendingLoad() ? readDiagramDocument() : null) ??
                chartXMLRef.current
            const messages = sanitizeMessages(messagesRef.current).map(
                (message) =>
                    withReasoningSeconds(
                        message,
                        reasoningSecondsRef.current.get(message.id),
                    ),
            )
            savedMessagesRef.current.add(messages)
            const data = {
                messages,
                xmlSnapshots: Array.from(xmlSnapshotsRef.current.entries()),
                diagramXml: currentDiagramXml,
                versions: useVersionsStore.getState().versions,
                title: pendingTitleRef.current ?? undefined,
                diagramId: documentInfoRef.current.id,
                diagramTitle:
                    documentInfoRef.current.title ||
                    dict.workbench.untitledDiagram,
                targetPageId: targetPageRef.current || undefined,
                showCanvas:
                    useUiStore.getState().heroDismissed ||
                    hasCells(currentDiagramXml),
                compactThrough: compactThroughRef.current,
            }
            let thumbnailDataUrl: string | undefined
            if (isRealDiagram(currentDiagramXml) && options.withThumbnail) {
                const freshThumb = await getThumbnailSvg()
                if (freshThumb) {
                    thumbnailDataUrl = freshThumb
                } else if (latestSvgRef.current) {
                    thumbnailDataUrl = latestSvgRef.current
                }
            }
            return { ...data, thumbnailDataUrl }
        },
        [getThumbnailSvg, hasPendingLoad, dict.workbench.untitledDiagram],
    )

    // Restore from the session manager once it has loaded
    useLayoutEffect(() => {
        if (hasRestoredRef.current) return
        if (sessionManager.isLoading) return
        hasRestoredRef.current = true
        try {
            const currentSession = sessionManager.currentSession
            if (currentSession) {
                justLoadedSessionRef.current = true
                syncUIWithSession(currentSession, false, true)
            } else {
                // A page of another language comes up empty: the versions
                // of the chat left unsaved are not this one's
                useVersionsStore.getState().clear()
            }
            lastSyncedSessionIdRef.current = sessionManager.currentSessionId
        } catch (error) {
            console.error("Failed to restore session:", error)
            toast.error(dict.errors.sessionCorrupted)
        } finally {
            setIsRestored(true)
        }
    }, [
        sessionManager.isLoading,
        sessionManager.currentSession,
        syncUIWithSession,
        dict.errors.sessionCorrupted,
    ])

    // Sync UI when the session changes externally (URL back/forward)
    useEffect(() => {
        if (!isRestored) return
        if (!sessionManager.isAvailable) return
        const newSessionId = sessionManager.currentSessionId
        const newSession = sessionManager.currentSession
        if (newSessionId !== sessionManager.getCurrentSessionId()) return
        if (newSessionId === lastSyncedSessionIdRef.current) return
        const isOwnNewSession =
            !!newSession && savedMessagesRef.current.has(newSession.messages)
        lastSyncedSessionIdRef.current = newSessionId
        if (isOwnNewSession) {
            lastDraftSessionRef.current = newSession.id
            // Renamed while that first save ran: it has the old title
            const title = pendingTitleRef.current
            setPendingTitle(null)
            if (title && title !== newSession.title) {
                sessionManager.renameSession(newSession.id, title)
            }
            return
        }
        justLoadedSessionRef.current = true
        syncUIWithSession(newSession)
    }, [
        isRestored,
        sessionManager.isAvailable,
        sessionManager.currentSessionId,
        sessionManager.currentSession,
        syncUIWithSession,
    ])

    const {
        isAvailable: sessionIsAvailable,
        currentSessionId,
        saveCurrentSession,
        getChatGeneration,
        getSaveTicket,
    } = sessionManager
    // Ref avoids re-running the save effect after every save
    const saveCurrentSessionRef = useRef(saveCurrentSession)
    saveCurrentSessionRef.current = saveCurrentSession

    const versions = useVersionsStore((s) => s.versions)
    const hasWorkspaceData = () => {
        if (
            sessionManager.getCurrentSessionId() ||
            messagesRef.current.length ||
            pendingTitleRef.current !== null
        )
            return true
        const base = emptyChatBaseXmlRef.current
        if (base !== null) return !isSameDocument(base, chartXMLRef.current)
        return (
            isRealDiagram(chartXMLRef.current) ||
            !!documentInfoRef.current.title
        )
    }

    // Debounced auto-save, only when not streaming
    useEffect(() => {
        if (!hasRestoredRef.current) return
        if (!sessionIsAvailable) return
        if (status === "streaming" || status === "submitted") return
        if (justLoadedSessionRef.current) {
            // Not before the render with the loaded chat's own state, its
            // messages included
            if (shownChats !== shownChatsRef.current) return
            if (messages === messagesBeforeShownRef.current) return
            justLoadedSessionRef.current = false
            // Shown as loaded: nothing to save. A message sent before they
            // were shown is a change of its own.
            const loaded = loadedMessageIdsRef.current
            if (
                messages.length === loaded.size &&
                messages.every((m) => loaded.has(m.id))
            ) {
                return
            }
        }
        if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current)

        // Capture the chat on screen at schedule time; the save is dropped
        // if another chat is on screen by the time it runs
        const scheduledForChat = getChatGeneration()
        const hasDiagramNow = isRealDiagram(chartXMLRef.current)
        const isNoDiagramSession =
            justLoadedSessionIdRef.current === currentSessionId

        saveDebounceRef.current = setTimeout(async () => {
            try {
                // Also a chat with just a title (an opened blank file)
                if (hasWorkspaceData()) {
                    // Taken before the data is read, for the chat it was
                    // scheduled for
                    const ticket = {
                        ...getSaveTicket(),
                        generation: scheduledForChat,
                    }
                    const sessionData = await buildSessionData({
                        withThumbnail: hasDiagramNow && !isNoDiagramSession,
                    })
                    await saveCurrentSessionRef.current(sessionData, ticket)
                }
            } catch (error) {
                console.error("Failed to save session:", error)
            }
        }, SAVE_DEBOUNCE_MS)

        return () => {
            if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current)
        }
    }, [
        chartXML,
        messages,
        versions,
        status,
        sessionIsAvailable,
        currentSessionId,
        getChatGeneration,
        getSaveTicket,
        buildSessionData,
        // A title typed for an empty chat saves it too
        pendingTitle,
        documentInfo,
        targetPageId,
        compactThrough,
        shownChats,
    ])

    // A save can finish just as another chat is put on screen. Only
    // publish the id that is still current, and leave a browser navigation alone.
    useEffect(() => {
        if (leavingRef.current) return
        const current = sessionManager.getCurrentSessionId()
        const displayed = new URLSearchParams(window.location.search).get(
            "session",
        )
        if (current && !displayed) replaceSessionInUrl(current)
    }, [
        sessionManager.currentSessionId,
        sessionManager.getCurrentSessionId,
        urlSessionId,
    ])

    // Save when the page is hidden (more reliable than beforeunload for IndexedDB)
    useEffect(() => {
        if (!sessionManager.isAvailable) return
        const handleVisibilityChange = async () => {
            if (document.visibilityState === "hidden" && hasWorkspaceData()) {
                try {
                    const ticket = sessionManager.getSaveTicket()
                    const sessionData = await buildSessionData({
                        withThumbnail: false,
                    })
                    await sessionManager.saveCurrentSession(sessionData, ticket)
                } catch (error) {
                    console.error(
                        "Failed to save session on visibility change:",
                        error,
                    )
                }
            }
        }
        document.addEventListener("visibilitychange", handleVisibilityChange)
        return () =>
            document.removeEventListener(
                "visibilitychange",
                handleVisibilityChange,
            )
    }, [sessionManager, buildSessionData])

    // ---------------------------------------------------------------------
    // Sending
    // ---------------------------------------------------------------------

    const isExtractingAttachments =
        files.some((f) => pdfData.get(f)?.isExtracting) ||
        Array.from(urlData.values()).some((d) => d.isExtracting)

    // Append PDF, text file and URL content to the user's text; images
    // become file parts when imageParts is given
    const processFilesAndAppendContent = async (
        baseText: string,
        imageParts?: any[],
    ): Promise<string> => {
        let userText = baseText
        for (const file of files) {
            if (isPdfFile(file)) {
                const extracted = pdfData.get(file)
                if (extracted?.text) {
                    userText += `\n\n[PDF: ${file.name}]\n${extracted.text}`
                }
            } else if (isTextFile(file)) {
                const extracted = pdfData.get(file)
                if (extracted?.text) {
                    userText += `\n\n[File: ${file.name}]\n${extracted.text}`
                }
            } else if (imageParts) {
                const reader = new FileReader()
                const dataUrl = await new Promise<string>((resolve, reject) => {
                    reader.onload = () => resolve(reader.result as string)
                    reader.onerror = () =>
                        reject(
                            new FileReadError(
                                formatMessage(dict.errors.fileReadFailed, {
                                    name: file.name,
                                }),
                            ),
                        )
                    reader.readAsDataURL(file)
                })
                imageParts.push({
                    type: "file",
                    url: dataUrl,
                    mediaType: file.type,
                })
            }
        }
        for (const [url, data] of urlData) {
            if (data.content) {
                userText += `\n\n[URL: ${url}]\nTitle: ${data.title}\n\n${data.content}`
            }
        }
        return userText
    }

    // xml: the page the model works on, as it is when the message is sent.
    // messageId: the user message sent again (regenerate, edit, retry); the
    // SDK puts the new one in its place and drops the answers after it
    const sendChatMessage = (
        parts: any,
        xml: string,
        turnIndex: number,
        selectedCells: MessageSelection,
        messageId?: string,
        pageId = targetPageRef.current || viewedPageId(),
    ) => {
        chipStepsRef.current.clear()
        autoRetryCountRef.current = 0
        continuationRetryCountRef.current = 0
        validationRetryCountRef.current = 0
        partialXmlRef.current = ""
        // The model sees the pictures in it as references; its XML gets
        // them back from here (embedded-images.ts). Those of the chat's
        // earlier canvases were kept when they were sent or the chat loaded.
        rememberImages(xml)
        continuationOriginalRef.current = null
        stoppedRef.current = false
        currentTurnRef.current = turnIndex
        turnRevisionRef.current++
        turnPageIdRef.current = pageId
        turnBeforeXmlRef.current = diagramFingerprint(xml)
        turnChatRef.current = getChatGeneration()
        // Busy from now on, before the next render says so
        busyRef.current = true
        // Its Undo would take this answer's diagram away
        toast.dismiss("version-restored")
        startTurn()
        // The outline of the last AI change is done with
        clearHighlights()

        const config = getSelectedAIConfig()
        const { customSystemMessage, minimalStyle, maxOutputTokens } =
            useSettingsStore.getState()
        // For this turn's errors: the provider these headers name (read with
        // them, from storage: another tab may have changed it meanwhile)
        requestProviderIdRef.current = config.providerId || undefined

        const selected = selectedCells.map(({ id, label, chip }) => ({
            id,
            label,
            ...(chip ? { chip } : {}),
        }))
        // The canvas goes with the message only when the model's own calls
        // no longer describe it; kept in the message for later requests
        const diagram = diagramForMessage({
            history: messagesRef.current.slice(0, turnIndex),
            pageXml: xml,
            pageId: turnPageIdRef.current,
            states: aiCanvasStatesRef.current,
        })
        const options = {
            body: {
                xml: hideImageData(xml),
                pageName: listDiagramPages(chartXMLRef.current).find(
                    (page) => page.id === pageId,
                )?.name,
                sessionId: langfuseSessionId,
                customSystemMessage,
                ...(selected.length > 0 && { selectedCells: selected }),
            },
            headers: buildChatHeaders(config, {
                minimalStyle,
                maxOutputTokens,
            }),
        }
        turnRequestsRef.current = 0
        if (!messageId) compactRetryRef.current = false
        // The canvas note and the selection stay with the message: every
        // later request sends them the same way, and regenerate and retry
        // keep the selection. Its chip names a connector as one.
        sendMessage(
            {
                ...(messageId !== undefined && { messageId }),
                parts,
                metadata: {
                    diagram,
                    ...(selected.length > 0 && {
                        selectedCells: selectedCells.map(
                            ({ id, label, isEdge, chip }) => ({
                                id,
                                label,
                                isEdge: !!isEdge,
                                ...(chip ? { chip } : {}),
                            }),
                        ),
                    }),
                },
            },
            options,
        )
    }

    const readTurnCanvas = async () => {
        const requested = targetPageRef.current || viewedPageId()
        // The generic editor's export also settles in-progress native
        // edits. Parametric pages and explicit targets can read XML directly.
        const document = await fetchDiagramDocument({
            waitForLoad: true,
            useExport:
                !targetPageRef.current &&
                !/\bchip(?:Kind|NodeKind)=/.test(chartXMLRef.current),
        })
        const pages = listDiagramPages(document)
        const pageId =
            pages.find((page) => page.id === requested)?.id ??
            pages[0]?.id ??
            null
        if (targetPageRef.current && pageId !== targetPageRef.current) {
            toast.error(dict.workbench.missingPage)
            return null
        }
        if (targetPageRef.current) selectPage(targetPageRef.current)
        return { document, xml: getPageXml(document, pageId), pageId }
    }

    // Export the current diagram, snapshot it for this message, and send.
    // False when another chat came on screen meanwhile (browser back or
    // forward), also since `generation` (when the send began): nothing is
    // sent.
    const sendWithCurrentDiagram = async (
        parts: any[],
        selectedCells: MessageSelection = [],
        generation = getChatGeneration(),
    ): Promise<boolean> => {
        const selectionPageId = viewedPageId()
        const canvas = await readTurnCanvas()
        if (
            !canvas ||
            getChatGeneration() !== generation ||
            leavingRef.current
        ) {
            return false
        }
        handleDiagramAutoSave({ xml: canvas.document })
        const turnIndex = messagesRef.current.length
        // Snapshot the full multi-page document (kept fresh by autosave) so
        // regenerate/edit can restore every page; the model gets the page
        // the user is viewing
        xmlSnapshotsRef.current.set(turnIndex, canvas.document)
        sendChatMessage(
            parts,
            canvas.xml,
            turnIndex,
            !targetPageRef.current || canvas.pageId === selectionPageId
                ? selectedCells
                : [],
            undefined,
            canvas.pageId,
        )
        compactRetryRef.current = false
        return true
    }

    const clearComposer = () => {
        setInput("")
        setFiles([])
        setUrlData(new Map())
    }

    // Whether the message was sent
    const submitInput = async (): Promise<boolean> => {
        const text = input
        if (
            text.trim().toLowerCase() === "/compact" &&
            !busyRef.current &&
            continuationOriginalRef.current === null
        ) {
            compactHistory(true)
            setInput("")
            return true
        }
        // busyRef: the value of the latest render
        if (!text.trim() || busyRef.current || isExtractingAttachments) {
            return false
        }
        // The first message is typed on the start screen: its answer shows
        // in the panel, also when the panel was closed before
        if (messagesRef.current.length === 0) {
            useUiStore.getState().setPanelOpen(true)
        }

        // Cached example: only with no messages and an empty canvas (same
        // rule as the server)
        if (
            messagesRef.current.length === 0 &&
            !hasCells(chartXMLRef.current)
        ) {
            // The file name keeps a user's own file from matching an example
            const cached = findCachedResponse(
                text.trim(),
                files.length > 0,
                files.length === 1 ? files[0].name : undefined,
            )
            if (cached) {
                const toolCallId = `cached-${Date.now()}`
                // The attached picture shows in the message, as when sent
                const fileParts: any[] = []
                const userText = await processFilesAndAppendContent(
                    text,
                    fileParts,
                )
                currentTurnRef.current = 0
                turnRevisionRef.current++
                startTurn()
                clearHighlights()
                setMessages([
                    {
                        id: `user-${Date.now()}`,
                        role: "user" as const,
                        parts: [
                            { type: "text" as const, text: userText },
                            ...fileParts,
                        ],
                    },
                    {
                        id: `assistant-${Date.now()}`,
                        role: "assistant" as const,
                        parts: [
                            {
                                type: "tool-display_diagram" as const,
                                toolCallId,
                                state: "output-available" as const,
                                input: { xml: cached.xml },
                                output: "Successfully displayed the diagram.",
                            },
                        ],
                    },
                ] as any)
                // Snapshot the canvas before the example so editing this message works
                xmlSnapshotsRef.current.set(
                    0,
                    chartXMLRef.current || BLANK_MXFILE,
                )
                // Load its diagram here: these messages never reach the
                // tool handler
                const prepared = prepareNewDiagram(cached.xml, {
                    pageId: "page-1",
                    pageName: "Page-1",
                })
                if (prepared.ok) {
                    const pageId = viewedPageId()
                    const placed = placeOnPage(
                        prepared.xml,
                        chartXMLRef.current,
                        pageId,
                    )
                    onDisplayChart(placed, true, "commit", {
                        toolCallId,
                        pageId,
                    })
                    // The next message can then leave the canvas out, as
                    // after a drawing of the model
                    aiCanvasStatesRef.current.set(toolCallId, {
                        pageId,
                        fingerprint: diagramFingerprint(
                            pageModelXml(placed, pageId) ?? placed,
                        ),
                        exact: prepared.fixes.length === 0,
                    })
                }
                clearComposer()
                return true
            }
        }

        // Another chat can come on screen while the attachments are read or
        // the diagram exports (browser back or forward): then nothing is sent
        const generation = getChatGeneration()
        const sentFiles = files
        const sentUrls = urlData
        const sentSelectionKey = selectionKey
        let sent = false
        try {
            const parts: any[] = []
            // The backend only reads the first text part, so combine them
            const userText = await processFilesAndAppendContent(text, parts)
            parts.unshift({ type: "text", text: userText })
            if (getChatGeneration() === generation) {
                // Clear right away, so text typed while the diagram exports
                // is kept
                clearComposer()
                sent = await sendWithCurrentDiagram(
                    parts,
                    chatSelection,
                    generation,
                )
            }
        } catch (error) {
            console.warn("Error preparing the message:", error)
            toast.error(
                error instanceof FileReadError
                    ? error.message
                    : dict.errors.failedToExport,
            )
        }
        if (sent) {
            // The selected shapes went with it, if they are still the ones
            // selected. Not before: a message that is not sent keeps them for
            // the next try, and a selection taken off or changed meanwhile
            // stays as it is.
            const nowSelected = useCanvasStore
                .getState()
                .selection.map((c) => c.id)
                .join(",")
            if (nowSelected === sentSelectionKey) {
                setDismissedSelectionKey(sentSelectionKey)
            }
            return true
        }
        // Nothing was sent: give the message back, unless something new
        // was typed or attached meanwhile
        if (
            !inputRef.current &&
            filesRef.current.length === 0 &&
            urlDataRef.current.size === 0
        ) {
            setInput(text)
            setFiles(sentFiles)
            // Also not over links attached in the same moment
            setUrlData((current) => (current.size > 0 ? current : sentUrls))
        }
        return false
    }

    const submit = async (): Promise<boolean> => {
        // While a send is prepared (attachments read, diagram exported) the
        // status is still "ready": a second Enter or click would send the
        // message again
        if (leavingRef.current) return false
        if (preparingSendRef.current) {
            toast.error(dict.errors.sendInProgress, { id: "send-in-progress" })
            return false
        }
        preparingSendRef.current = true
        try {
            return await submitInput()
        } finally {
            preparingSendRef.current = false
        }
    }

    const improveWithSuggestions = async (feedback: string) => {
        if (!canStartTurn()) return
        // Like submit: the diagram export comes first
        preparingSendRef.current = true
        try {
            await sendWithCurrentDiagram([{ type: "text", text: feedback }])
        } catch (error) {
            console.error("Error fetching chart data:", error)
            toast.error(dict.errors.failedToExport)
        } finally {
            preparingSendRef.current = false
        }
    }

    // Snapshots of the messages after this one go with them
    const dropLaterSnapshots = (messageIndex: number) => {
        for (const key of xmlSnapshotsRef.current.keys()) {
            if (key > messageIndex) xmlSnapshotsRef.current.delete(key)
        }
    }

    // Send the user message at index again with these parts, from the
    // diagram it was sent with
    const rerunFrom = (index: number, parts: any[]): boolean => {
        const savedXml = xmlSnapshotsRef.current.get(index)
        if (!savedXml) {
            console.error("No saved XML snapshot for message index:", index)
            toast.error(dict.errors.cannotResend)
            return false
        }
        const message = messages[index]
        const diagram = message.metadata?.diagram
        const originalPage = diagram && "xml" in diagram ? diagram.pageId : null
        const pageId = targetPageRef.current || originalPage || viewedPageId()
        const current = chartXMLRef.current
        if (
            pageId &&
            !listDiagramPages(current).some((page) => page.id === pageId)
        ) {
            toast.error(dict.workbench.missingPage)
            return false
        }
        const currentPage = getPageXml(current, pageId)
        const lastVersion = useVersionsStore.getState().versions.at(-1)
        const original = pageModelXml(savedXml, pageId)
        const canRestore =
            lastVersion &&
            original &&
            diagramFingerprint(getPageXml(lastVersion.xml, pageId)) ===
                diagramFingerprint(currentPage)
        if (canRestore) {
            onDisplayChart(
                replacePageModel(current, pageId, original),
                true,
                "load",
                { pageId },
            )
        } else if (pageId) {
            selectPage(pageId)
        }
        dropLaterSnapshots(index)
        useVersionsStore.getState().removeFromTurn(index)

        sendChatMessage(
            parts,
            canRestore ? original : currentPage,
            index,
            pageId === originalPage ? selectionOf(message) : [],
            message.id,
            pageId,
        )

        return true
    }

    const regenerate = async (messageIndex: number) => {
        if (!canStartTurn()) return
        let userMessageIndex = messageIndex - 1
        while (
            userMessageIndex >= 0 &&
            messages[userMessageIndex].role !== "user"
        ) {
            userMessageIndex--
        }
        if (userMessageIndex < 0) return
        const userParts = messages[userMessageIndex].parts
        if (!userParts.some((p: any) => p.type === "text")) return
        rerunFrom(userMessageIndex, userParts)
    }

    const settleReply = async () => {
        if (leavingRef.current || preparingSendRef.current) return false
        if (!isTurnActive()) return true
        const generation = getChatGeneration()
        handleStop()
        // The SDK stops asynchronously. Do not let callbacks from a stopped
        // stream write into the next turn or a different document.
        for (let i = 0; i < 150 && busyRef.current; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        return (
            mountedRef.current &&
            generation === getChatGeneration() &&
            canStartTurn()
        )
    }
    const editMessage = async (messageIndex: number, newText: string) => {
        if (isTurnActive() && !(await settleReply())) return false
        if (!canStartTurn()) return false
        const message = messages[messageIndex]
        if (message?.role !== "user") return false
        // The edit box only shows the typed text; keep appended file content
        const newParts = message.parts.map((part: any) => {
            if (part.type === "text") {
                const appended =
                    part.text.match(APPENDED_FILE_SECTIONS_PATTERN)?.[0] ?? ""
                return { ...part, text: newText + appended }
            }
            return part
        })
        return rerunFrom(messageIndex, newParts)
    }

    /**
     * Send the last user message again (after an error) with the canvas as
     * it is now: the failed answer's preview was undone, so what it shows
     * are the user's edits since and the versions that answer drew (they
     * stay in the strip). The message keeps the snapshot it was first sent
     * with, for a later regenerate.
     */
    const retryLastMessage = async () => {
        if (!canStartTurn()) return
        const index = messagesRef.current.map((m) => m.role).lastIndexOf("user")
        if (index < 0) return
        const message = messagesRef.current[index]
        const generation = getChatGeneration()
        // Like submit: the diagram export comes first
        preparingSendRef.current = true
        try {
            const canvas = await readTurnCanvas()
            // Another chat came on screen meanwhile (browser back/forward),
            // or this one is being left
            if (
                !canvas ||
                getChatGeneration() !== generation ||
                leavingRef.current
            ) {
                return
            }
            handleDiagramAutoSave({ xml: canvas.document })
            dropLaterSnapshots(index)
            if (!xmlSnapshotsRef.current.has(index)) {
                xmlSnapshotsRef.current.set(index, canvas.document)
            }
            sendChatMessage(
                message.parts,
                canvas.xml,
                index,
                selectionOf(message),
                message.id,
                canvas.pageId,
            )
        } catch (error) {
            console.error("Error fetching chart data:", error)
            toast.error(dict.errors.failedToExport)
        } finally {
            preparingSendRef.current = false
        }
    }

    const handleStop = useCallback(() => {
        stoppedRef.current = true
        stopCountRef.current++
        // A running screenshot check holds up the chat (the SDK waits for
        // the tool handler): end it, so the call gets its result now
        cancelValidation()
        const lastMessage = messages[messages.length - 1]
        // Calls the tool handler already took can still show as streaming:
        // the messages update at most every 150 ms (useChat throttle)
        const streaming = (lastMessage?.parts ?? [])
            .filter(isToolUIPart)
            .filter(
                (part) =>
                    part.state === "input-streaming" &&
                    !processedToolCallsRef.current.has(part.toolCallId),
            )
        for (const part of streaming) stopToolCall(part)
        stop()
        abandonContinuation()
    }, [messages, stopToolCall, stop, cancelValidation])

    // ---------------------------------------------------------------------
    // Session actions
    // ---------------------------------------------------------------------

    // The current chat could not be saved (storage full). The list where
    // old chats can be deleted shows only in an empty chat, so let the user
    // go on without saving. It replaces the plain message, and has its own
    // id so a later failed auto-save does not take its button away.
    const offerToContinueUnsaved = useCallback(
        (proceed: () => void) => {
            const revision = turnRevisionRef.current
            const generation = getChatGeneration()
            toast.dismiss("session-save-failed")
            toast.error(dict.errors.sessionSaveFailedLeave, {
                id: "session-save-leave",
                duration: 15000,
                action: {
                    label: dict.errors.continueWithoutSaving,
                    onClick: () => {
                        if (
                            revision === turnRevisionRef.current &&
                            generation === getChatGeneration()
                        ) {
                            proceed()
                        }
                    },
                },
            })
        },
        [dict, getChatGeneration],
    )

    // A new turn makes the offer stale: going on would clear the chat while
    // the answer streams in
    useEffect(() => {
        if (isBusy) toast.dismiss("session-save-leave")
    }, [isBusy])

    // Save the chat on screen before leaving it (also a diagram drawn
    // without messages, or a chat with just a title, like an opened blank
    // file). If that failed (storage full), stay on it unless the user goes
    // on without saving: then proceed runs later. Resolves to whether the
    // caller can leave now.
    const saveBeforeLeaving = async (proceed: () => void) => {
        if (!sessionManager.isAvailable) return true
        if (!hasWorkspaceData()) return true
        // Of the chat on screen now, also if another one comes on screen
        // while the thumbnail is taken
        const ticket = sessionManager.getSaveTicket()
        // The debounced save handles previews. A switch must never wait
        // for the embedded editor to render or export a fresh thumbnail.
        const sessionData = await buildSessionData()
        if (!(await sessionManager.saveCurrentSession(sessionData, ticket))) {
            offerToContinueUnsaved(proceed)
            return false
        }
        return true
    }

    // Browser back or forward puts another chat on screen without the app's
    // own leaving: this one is saved first, with what was sent and answered
    // so far, its answer stopped. A call left unfinished is saved as
    // stopped. No thumbnail: taking one would hold the switch for seconds
    // (the old one stays).
    // Meanwhile it is being left: nothing can be sent (a message being
    // prepared is given back to the input instead)
    const saveBeforeUrlSwitch = () =>
        whileLeaving(async () => {
            const wasAnswering = busyRef.current
            const save = sessionManager.isAvailable && hasWorkspaceData()
            // Read before the stop: it puts the diagram from before a cut
            // off drawing back, on the canvas only a moment later
            const ticket = save ? sessionManager.getSaveTicket() : null
            const reading = save ? buildSessionData() : null
            if (wasAnswering) stopAnswerOfChatLeft()
            if (!ticket || !reading) return
            const data = await reading
            const last = data.messages[data.messages.length - 1]
            if (wasAnswering && last?.role === "assistant") {
                // A call with a version drew its diagram (the messages
                // shown can be a moment behind); the others were stopped
                const drawn = new Set(
                    useVersionsStore
                        .getState()
                        .versions.map((v) => v.toolCallId),
                )
                const ended = (part: any) => {
                    if (
                        !part.toolCallId ||
                        (part.state !== "input-streaming" &&
                            part.state !== "input-available")
                    ) {
                        return part
                    }
                    if (drawn.has(part.toolCallId)) {
                        return {
                            ...part,
                            state: "output-available",
                            output:
                                part.type === "tool-edit_diagram"
                                    ? "Successfully applied the operations to the diagram."
                                    : "Successfully displayed the diagram.",
                        }
                    }
                    return {
                        ...part,
                        state: "output-error",
                        errorText: "Stopped by user",
                    }
                }
                const messages = [
                    ...data.messages.slice(0, -1),
                    { ...last, parts: last.parts.map(ended) },
                ]
                // Saved by this chat itself (the effect that follows
                // session changes must not put it on screen again)
                savedMessagesRef.current.add(messages)
                data.messages = messages
            }
            await sessionManager.saveCurrentSession(data, ticket)
        })
    const { setBeforeUrlSwitch } = sessionManager
    useEffect(() => {
        setBeforeUrlSwitch(saveBeforeUrlSwitch)
        return () => setBeforeUrlSwitch(null)
    })

    // Leaving the chat on screen: no answer can start until it is done
    // (Can run inside another: browser back while a file is being opened)
    const leavingCountRef = useRef(0)
    const whileLeaving = async (fn: () => unknown) => {
        leavingCountRef.current++
        leavingRef.current = true
        // The composer shows it: what is typed now could not be sent
        setIsLeaving(true)
        try {
            await fn()
        } finally {
            leavingCountRef.current--
            if (leavingCountRef.current === 0) {
                leavingRef.current = false
                setIsLeaving(false)
            }
        }
    }

    const selectSession = async (id: string) => {
        if (
            isTurnActive() &&
            (!window.confirm(dict.workbench.switchRunning) ||
                !(await settleReply()))
        )
            return
        if (!sessionManager.isAvailable || !canStartTurn()) return
        const open = async () => {
            if (isTurnActive()) return
            const sessionData = await sessionManager.switchSession(id)
            if (!sessionData) {
                // That chat is gone (deleted in another tab): this one
                // stays, and the save before may have just given it a
                // session, which the URL skipped while leaving
                const current = sessionManager.getCurrentSessionId()
                if (current) {
                    replaceSessionInUrl(current)
                }
                await sessionManager.refreshSessions()
                return
            }
            const hasRealDiagram = isRealDiagram(sessionData.diagramXml)
            justLoadedSessionRef.current = true
            // Use the new session's thumbnail, never the previous one's
            latestSvgRef.current = sessionData.thumbnailDataUrl || ""
            justLoadedSessionIdRef.current = hasRealDiagram ? null : id
            // Shown here: the effect that follows session changes must not
            // show it again (that would save it, first in the list)
            lastSyncedSessionIdRef.current = id
            setValidationStates({})
            syncUIWithSession(sessionData)
            replaceSessionInUrl(id)
        }
        // Going on without saving (storage full) is a leave of its own
        const proceed = () => whileLeaving(open)
        // A save meanwhile over the chat limit keeps the chat opened (also
        // an auto-save waiting for its thumbnail)
        await whileLeaving(() =>
            sessionManager.whileOpening(id, async () => {
                if (await saveBeforeLeaving(proceed)) await open()
            }),
        )
    }

    const deleteSession = async (id: string) => {
        if (!sessionManager.isAvailable) return
        const isCurrent = id === sessionManager.getCurrentSessionId()
        if (isCurrent && !canStartTurn()) return
        const remove = () =>
            sessionManager.deleteSession(id, () => {
                lastSyncedSessionIdRef.current = null
                syncUIWithSession(null, true)
                useUiStore.getState().setHeroDismissed(true)
                replaceSessionInUrl(null)
            })
        if (isCurrent) {
            await whileLeaving(async () => {
                if (await saveBeforeLeaving(() => void whileLeaving(remove)))
                    await remove()
            })
        } else {
            await remove()
        }
    }

    const startNewChat = (keepDocument: boolean, keepComposer = false) => {
        sessionManager.clearCurrentSession()
        lastSyncedSessionIdRef.current = null
        syncUIWithSession(null, keepDocument, keepComposer)
        useUiStore.getState().setHeroDismissed(true)
        replaceSessionInUrl(null)
    }

    const newChat = async () => {
        if (isTurnActive()) {
            if (window.electronAPI?.newWorkspaceWindow)
                await window.electronAPI.newWorkspaceWindow()
            else window.open(window.location.pathname, "_blank", "noopener")
            return
        }
        if (!canStartTurn()) return
        const start = () => {
            if (isTurnActive()) return
            startNewChat(true)
            useUiStore.getState().setPanelOpen(true)
            useUiStore.getState().setMobileView("chat")
            focusComposer()
        }
        await whileLeaving(async () => {
            if (await saveBeforeLeaving(start)) start()
        })
    }

    const changeDiagram = async (create: boolean) => {
        if (!canStartTurn()) return
        const start = () => {
            if (isTurnActive()) return
            startNewChat(false)
            if (create) {
                setDocumentInfo({
                    id: documentInfoRef.current.id,
                    title: dict.workbench.untitledDiagram,
                })
                useUiStore.getState().setMobileView("canvas")
            } else {
                useUiStore.getState().setHeroDismissed(false)
                useUiStore.getState().setMobileView("chat")
                focusComposer()
            }
        }
        await whileLeaving(async () => {
            if (await saveBeforeLeaving(start)) start()
        })
    }

    const selectDiagram = async (id: string) => {
        if (id === documentInfoRef.current.id || !canStartTurn()) return
        const recentChat = sessionManager.sessions.find(
            (session) => session.diagramId === id,
        )
        if (recentChat) {
            await selectSession(recentChat.id)
            return
        }
        await whileLeaving(async () => {
            const open = async () => {
                const doc = await getWorkspaceDiagram(id)
                if (!doc || isTurnActive()) return
                startNewChat(false)
                sessionManager.setDocumentBase(doc)
                setDocumentInfo({ id: doc.id, title: doc.title })
                if (doc.xml) onDisplayChart(doc.xml, true)
            }
            if (await saveBeforeLeaving(() => void whileLeaving(open)))
                await open()
        })
    }

    const renameDiagram = (title: string) => {
        const name = title.trim().slice(0, 100)
        if (name && canStartTurn()) {
            emptyChatBaseXmlRef.current = null
            setDocumentInfo({ ...documentInfoRef.current, title: name })
        }
    }

    const compactHistory = (submitting = false) => {
        if (!submitting && !canStartTurn()) return
        const last = messagesRef.current.findLast(
            (message) => message.role === "user",
        )
        if (!last) {
            toast.info(dict.workbench.compactEmpty)
            return
        }
        setCompactionPoint(last.id)
        toast.success(dict.workbench.compacted)
    }

    const renameSession = useCallback(
        async (title: string) => {
            const id = sessionManager.currentSessionId
            if (!id) {
                // Not saved yet: use the title when the session is created
                setPendingTitle(title.trim().slice(0, 100) || null)
                return
            }
            await sessionManager.renameSession(id, title)
        },
        [sessionManager],
    )

    const leavePage = async (go: (sessionId: string | null) => void) => {
        if (!canStartTurn()) return
        // Also run later, from the "continue without saving" offer: not
        // while an answer started meanwhile (or is being prepared)
        const proceed = () => {
            if (isTurnActive()) return
            const sessionId = sessionManager.getCurrentSessionId()
            // Publish the saved session before navigation. A later history
            // update from autosave would cancel a pending locale change.
            if (sessionId) replaceSessionInUrl(sessionId)
            go(sessionId)
        }
        await whileLeaving(async () => {
            if (await saveBeforeLeaving(proceed)) proceed()
        })
    }

    const openDiagramFile = async (
        file: File,
        {
            keepComposer = false,
            token,
            handle,
        }: {
            keepComposer?: boolean
            token?: string
            handle?: FileSystemFileHandle
        } = {},
    ) => {
        // It would start a new chat while the answer still goes to this
        // one: a toast asks the user to open it again after the answer
        if (isTurnActive()) {
            toast.info(
                formatMessage(dict.chat.openFileAfterAnswer, {
                    name: file.name,
                }),
            )
            return
        }
        if (!canStartTurn()) return
        await whileLeaving(() => openFile(file, keepComposer, token, handle))
    }

    const openFile = async (
        file: File,
        keepComposer: boolean,
        token?: string,
        handle?: FileSystemFileHandle,
    ) => {
        const xml = await readDiagramFile(file).catch(() => null)
        if (!xml) {
            toast.error(
                formatMessage(dict.errors.notADiagramFile, {
                    name: file.name,
                }),
            )
            return
        }
        // A loaded file starts a fresh conversation named after it
        const open = () => {
            if (isTurnActive()) return
            startNewChat(false, keepComposer)
            // This empty chat is ours: the effect that follows session
            // changes must not clear the file it is about to show
            lastSyncedSessionIdRef.current = null
            const title = file.name.replace(
                /\.(drawio\.svg|chiparch\.json|chiparch|json|drawio|xml|svg)$/i,
                "",
            )
            setDocumentInfo({ id: documentInfoRef.current.id, title })
            setPendingTitle(title)
            useUiStore.getState().setMobileView("canvas")
            onDisplayChart(xml, true)
            if (/\.drawio$/i.test(file.name))
                rememberWorkspaceFile(
                    documentInfoRef.current.id,
                    { name: file.name, token },
                    handle,
                )
            markFileSaved(xml, documentInfoRef.current.id)
            // The file is on screen, also one without shapes yet
            useUiStore.getState().setHeroDismissed(true)
        }
        // Going on without saving (storage full) is a leave of its own
        const proceed = () => whileLeaving(open)
        if (await saveBeforeLeaving(proceed)) open()
    }

    const engine: ChatEngine = {
        messages,
        status,
        error,
        isBusy,
        isLeaving,
        setMessages: setMessages as (messages: ChatUIMessage[]) => void,
        stop: handleStop,
        input,
        setInput,
        files,
        pdfData,
        setFiles: handleFileChange,
        urlData,
        setUrlData,
        isExtractingAttachments,
        submit,
        interruptAndSend: async () => {
            const draft = inputRef.current
            if (
                draft.trim() &&
                (await settleReply()) &&
                draft === inputRef.current
            )
                await submit()
        },
        improveWithSuggestions,
        regenerate,
        retryLastMessage,
        editMessage,
        chatSelection,
        dismissSelection,
        sessions: sessionManager.sessions,
        currentSessionId: sessionManager.currentSessionId,
        currentTitle: sessionManager.currentSession?.title ?? pendingTitle,
        isRestored,
        diagramId: documentInfo.id,
        getDiagramId: () => documentInfoRef.current.id,
        diagramTitle: documentInfo.title || dict.workbench.untitledDiagram,
        diagrams: sessionManager.diagrams,
        targetPageId,
        setTargetPage,
        newChat,
        newDiagram: () => changeDiagram(true),
        closeDiagram: () => changeDiagram(false),
        selectDiagram,
        renameDiagram,
        compactHistory,
        selectSession,
        deleteSession,
        renameSession,
        openDiagramFile,
        leavePage,
        restoreVersion,
        undoVersion,
        langfuseSessionId,
        loadedMessageIdsRef,
        reasoningSecondsRef,
        stoppedRef,
        validationStates,
        modelConfig,
    }

    return (
        <ChatEngineContext.Provider value={engine}>
            {children}
        </ChatEngineContext.Provider>
    )
}
