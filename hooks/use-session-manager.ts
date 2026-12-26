// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useDictionary } from "@/hooks/use-dictionary"
import {
    type ChatSession,
    createEmptySession,
    type DiagramListItem,
    deleteSession as deleteSessionFromDB,
    enforceSessionLimit,
    extractTitle,
    getAllSessionMetadata,
    getDiagramList,
    getSession,
    isIndexedDBAvailable,
    readSessionCount,
    renameSession as renameSessionInDB,
    type SessionMetadata,
    type StoredMessage,
    sameWorkspaceXml,
    saveSession,
    saveWorkspaceSession,
    type WorkspaceDiagram,
} from "@/lib/session-storage"
import { STORAGE_KEYS } from "@/lib/storage"
import type { DiagramVersion } from "@/stores/versions-store"

export interface SessionData {
    messages: StoredMessage[]
    xmlSnapshots: [number, string][]
    diagramXml: string
    thumbnailDataUrl?: string
    versions?: DiagramVersion[]
    /** Title for a session created by this save (default: first message) */
    title?: string
    diagramId?: string
    diagramTitle?: string
    showCanvas?: boolean
    targetPageId?: string
    compactThrough?: string
}

// Taken right before a save's data is read: the chat on screen then, and
// the order of the reads
export interface SaveTicket {
    generation: number
    seq: number
}

export interface UseSessionManagerReturn {
    // State
    sessions: SessionMetadata[]
    diagrams: DiagramListItem[]
    setDocumentBase: (document: WorkspaceDiagram | undefined) => void
    currentSessionId: string | null
    currentSession: ChatSession | null
    isLoading: boolean
    isAvailable: boolean

    // Actions
    switchSession: (id: string) => Promise<SessionData | null>
    deleteSession: (
        id: string,
        onCurrentDeleted?: () => void,
    ) => Promise<{ wasCurrentSession: boolean }>
    // ticket: getSaveTicket() before the data was read (by default, now).
    // The save is dropped if another chat is on screen when its turn comes,
    // or if a copy of this chat read later was saved already.
    // Resolves to false when the save failed (the user was told)
    saveCurrentSession: (
        data: SessionData,
        ticket?: SaveTicket,
    ) => Promise<boolean>
    refreshSessions: () => Promise<void>
    clearCurrentSession: () => void
    getChatGeneration: () => number
    /** The chat on screen now, also right after a save created it */
    getCurrentSessionId: () => string | null
    getSaveTicket: () => SaveTicket
    renameSession: (id: string, title: string) => Promise<void>
    /**
     * Run before the URL (browser back or forward) puts another chat on
     * screen: the chat on screen is saved first, which the app's own ways
     * of leaving it do themselves
     */
    setBeforeUrlSwitch: (handler: (() => Promise<void>) | null) => void
    /**
     * Runs fn while the chat with this id is about to be put on screen: a
     * save meanwhile that creates a session (over the chat limit) does not
     * delete it as the oldest one
     */
    whileOpening: <T>(id: string, fn: () => Promise<T>) => Promise<T>
}

// Reading the session list loads every stored session in full, and window
// focus also fires each time the user clicks back from the draw.io iframe
const FOCUS_REFRESH_INTERVAL_MS = 30_000

interface UseSessionManagerOptions {
    /** Session ID from URL param - if provided, load this session; if null, start blank */
    initialSessionId?: string | null
}

export function useSessionManager(
    options: UseSessionManagerOptions = {},
): UseSessionManagerReturn {
    const { initialSessionId } = options
    const dict = useDictionary()
    const [sessions, setSessions] = useState<SessionMetadata[]>([])
    const [diagrams, setDiagrams] = useState<DiagramListItem[]>([])
    const [currentSessionId, setCurrentSessionId] = useState<string | null>(
        null,
    )
    const [currentSession, setCurrentSession] = useState<ChatSession | null>(
        null,
    )
    const [isLoading, setIsLoading] = useState(true)
    const [isAvailable, setIsAvailable] = useState(false)

    const lastSaveFailure = useRef("")
    const notifySaveFailed = useCallback((message: string) => {
        if (lastSaveFailure.current === message) return
        lastSaveFailure.current = message
        toast.error(message, { id: "session-save-failed", duration: 8000 })
    }, [])
    const isInitializedRef = useRef(false)
    // Sequence guard for URL changes - prevents out-of-order async resolution
    const urlChangeSequenceRef = useRef(0)
    // The chat on screen, read by saves that run after a render or a wait
    const currentSessionRef = useRef<ChatSession | null>(null)
    const reviveRenamedChatRef = useRef<string | null>(null)
    // Goes up each time another chat is put on screen (creating the
    // session of the chat on screen does not count)
    const chatGenerationRef = useRef(0)
    const documentBaseRef = useRef<WorkspaceDiagram | undefined>(undefined)
    const setDocumentBase = useCallback(
        (document: WorkspaceDiagram | undefined) => {
            documentBaseRef.current = document
        },
        [],
    )

    // Saves run one at a time, so two saves of a new chat create it once
    const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve())
    // The last ticket number, and that of the newest data saved
    const saveSeqRef = useRef(0)
    const savedSeqRef = useRef(0)

    const beforeUrlSwitchRef = useRef<(() => Promise<void>) | null>(null)
    // The chat about to be put on screen, while the one on screen is saved
    const openingSessionRef = useRef<{ id: string } | null>(null)
    const whileOpening = useCallback(
        async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
            // Its own: another one opened meanwhile sets another
            const opening = { id }
            openingSessionRef.current = opening
            try {
                return await fn()
            } finally {
                if (openingSessionRef.current === opening) {
                    openingSessionRef.current = null
                }
            }
        },
        [],
    )
    const setBeforeUrlSwitch = useCallback(
        (handler: (() => Promise<void>) | null) => {
            beforeUrlSwitchRef.current = handler
        },
        [],
    )

    const changeChat = useCallback(
        (session: ChatSession | null) => {
            chatGenerationRef.current++
            currentSessionRef.current = session
            reviveRenamedChatRef.current = null
            if (session) setDocumentBase(session.document)
            setCurrentSession(session)
            setCurrentSessionId(session?.id ?? null)
        },
        [setDocumentBase],
    )

    // Load sessions list
    const refreshSessions = useCallback(async () => {
        const metadata = await getAllSessionMetadata()
        setSessions(metadata)
        setDiagrams(await getDiagramList(metadata))
    }, [])

    // Initialize on mount
    useEffect(() => {
        if (isInitializedRef.current) return
        isInitializedRef.current = true

        async function init() {
            setIsLoading(true)

            if (!isIndexedDBAvailable()) {
                setIsAvailable(false)
                setIsLoading(false)
                return
            }

            setIsAvailable(true)

            try {
                // Load sessions list
                const metadata = await getAllSessionMetadata()
                setSessions(metadata)
                setDiagrams(await getDiagramList(metadata))
                // The desktop app may try its other port next launch, where
                // an older version may have saved the chats: only when this
                // origin surely has none (a failed read is not "none") and
                // keeps no model settings or keys either
                if (window.electronAPI?.chatsLoaded) {
                    const count = await readSessionCount()
                    // The app saves an empty config on its first load; the
                    // providers are what holds the keys, besides an access
                    // code
                    let hasSettings = true
                    try {
                        const config = JSON.parse(
                            localStorage.getItem(STORAGE_KEYS.modelConfigs) ??
                                "{}",
                        )
                        hasSettings =
                            (config.providers?.length ?? 0) > 0 ||
                            !!localStorage.getItem(STORAGE_KEYS.accessCode)
                    } catch {
                        // Unreadable: treat as settings, and stay
                    }
                    if (count !== null && !hasSettings) {
                        window.electronAPI.chatsLoaded(count).catch(() => {})
                    }
                }

                // Only load a session if initialSessionId is provided (from URL param)
                if (initialSessionId) {
                    const session = await getSession(initialSessionId)
                    if (session) changeChat(session)
                    // If session not found, stay in blank state (URL has invalid session ID)
                }
                // If no initialSessionId, start with blank state (no auto-restore)
            } finally {
                setIsLoading(false)
            }
        }

        init()
    }, [initialSessionId, changeChat])

    // Handle URL session ID changes after initialization
    // Note: intentionally NOT including currentSessionId in deps to avoid race conditions
    // when clearCurrentSession() is called before URL updates
    useEffect(() => {
        if (!isAvailable) return

        // Increment sequence to invalidate any pending async operations
        urlChangeSequenceRef.current++
        const currentSequence = urlChangeSequenceRef.current

        async function handleSessionIdChange() {
            if (initialSessionId) {
                const generation = chatGenerationRef.current
                // URL has session ID - load it
                const session = await getSession(initialSessionId)

                // Check if this request is still the latest (sequence guard)
                // If not, a newer URL change happened while we were loading
                if (currentSequence !== urlChangeSequenceRef.current) {
                    return
                }
                // Another chat was put on screen meanwhile (New Chat right
                // after this one got its session id in the URL): keep it
                if (generation !== chatGenerationRef.current) return

                // Only update if the session is different from current
                if (session && currentSessionRef.current?.id !== session.id) {
                    // The chat on screen is saved first. Meanwhile the URL
                    // may change again, or another chat come on screen.
                    await whileOpening(session.id, async () => {
                        try {
                            await beforeUrlSwitchRef.current?.()
                        } catch (error) {
                            console.warn("Failed to save the chat left:", error)
                        }
                    })
                    if (currentSequence !== urlChangeSequenceRef.current) {
                        return
                    }
                    if (generation !== chatGenerationRef.current) return
                    changeChat(session)
                }
            }
            // Removed: else clause that clears session
            // Clearing is now handled explicitly by clearCurrentSession()
            // This prevents race conditions when URL update is async
        }

        handleSessionIdChange()
    }, [initialSessionId, isAvailable, changeChat])

    // Refresh sessions on window focus (multi-tab sync), at most once per interval
    const lastFocusRefreshRef = useRef(0)
    useEffect(() => {
        const handleFocus = () => {
            const now = Date.now()
            if (now - lastFocusRefreshRef.current < FOCUS_REFRESH_INTERVAL_MS) {
                return
            }
            lastFocusRefreshRef.current = now
            refreshSessions()
        }
        window.addEventListener("focus", handleFocus)
        return () => window.removeEventListener("focus", handleFocus)
    }, [refreshSessions])

    // Switch to a different session
    const switchSession = useCallback(
        async (id: string): Promise<SessionData | null> => {
            if (id === currentSessionId) return null

            // Load the target session
            const session = await getSession(id)
            if (!session) {
                console.error("Session not found:", id)
                return null
            }

            changeChat(session)

            return {
                ...session,
                diagramId: session.diagramId ?? session.id,
                diagramTitle: session.document?.title ?? session.title,
            }
        },
        [currentSessionId, changeChat],
    )

    // Removing a conversation leaves its shared drawing in Recent diagrams.
    const deleteSession = useCallback(
        async (
            id: string,
            onCurrentDeleted?: () => void,
        ): Promise<{ wasCurrentSession: boolean }> => {
            await deleteSessionFromDB(id)
            const wasCurrentSession = id === currentSessionRef.current?.id
            if (wasCurrentSession) {
                changeChat(null)
                onCurrentDeleted?.()
            }
            await refreshSessions()
            return { wasCurrentSession }
        },
        [refreshSessions, changeChat],
    )

    // Save current session data (debounced externally by caller)
    const saveCurrentSession = useCallback(
        (data: SessionData, ticket?: SaveTicket): Promise<boolean> => {
            // The data is of the chat on screen when it was read
            const { generation, seq } = ticket ?? {
                generation: chatGenerationRef.current,
                seq: ++saveSeqRef.current,
            }
            const run = async (): Promise<boolean> => {
                // That chat is no longer on screen (leaving it saved it)
                if (generation !== chatGenerationRef.current) return true
                // A copy read later was saved already (one that waited for
                // its thumbnail must not undo it)
                if (seq < savedSeqRef.current) return true
                // The user may put another chat on screen while this one is
                // written; the stored copy is still right, the state is not
                const stillOnScreen = () =>
                    chatGenerationRef.current === generation
                const currentSession = currentSessionRef.current

                const previous = currentSession ?? createEmptySession()
                let next: ChatSession = {
                    ...previous,
                    messages: data.messages,
                    xmlSnapshots: data.xmlSnapshots,
                    diagramXml: data.diagramXml,
                    thumbnailDataUrl:
                        data.thumbnailDataUrl ?? previous.thumbnailDataUrl,
                    versions: data.versions ?? previous.versions,
                    diagramId: data.diagramId,
                    targetPageId: data.targetPageId,
                    compactThrough: data.compactThrough,
                    updatedAt: Date.now(),
                    title:
                        currentSession && previous.title !== "New Chat"
                            ? previous.title
                            : data.title || extractTitle(data.messages),
                }

                if (data.diagramId) {
                    const base = documentBaseRef.current
                    const result = await saveWorkspaceSession(
                        next,
                        data.diagramId,
                        data.diagramTitle || next.title,
                        base?.id === data.diagramId ? base : undefined,
                        currentSession,
                        {
                            reviveRenamedChat:
                                reviveRenamedChatRef.current === next.id,
                            showCanvas: data.showCanvas,
                        },
                    )
                    if (result.status !== "saved") {
                        notifySaveFailed(
                            result.status === "conflict"
                                ? dict.workbench.saveConflict
                                : result.reason === "quota"
                                  ? dict.errors.sessionSaveQuota
                                  : result.reason === "unavailable"
                                    ? dict.errors.sessionStorageUnavailable
                                    : dict.errors.sessionSaveFailed,
                        )
                        return false
                    }
                    next = { ...next, saveRevision: result.saveRevision }
                    if (reviveRenamedChatRef.current === next.id)
                        reviveRenamedChatRef.current = null
                    const { id, title, updatedAt } = result.document
                    setDiagrams((prev) =>
                        [
                            { id, title, updatedAt },
                            ...prev.filter((doc) => doc.id !== id),
                        ].sort((a, b) => b.updatedAt - a.updatedAt),
                    )
                    // Advance the local revision only when its XML/title matches
                    // the data this window actually saved.
                    if (
                        stillOnScreen() &&
                        sameWorkspaceXml(result.document.xml, next.diagramXml)
                    ) {
                        setDocumentBase(result.document)
                    }
                } else if (!(await saveSession(next))) {
                    notifySaveFailed(dict.errors.sessionSaveFailed)
                    return false
                }

                if (lastSaveFailure.current) {
                    lastSaveFailure.current = ""
                    toast.dismiss?.("session-save-failed")
                }
                savedSeqRef.current = seq
                if (!currentSession && !data.diagramId) {
                    await enforceSessionLimit(
                        () => openingSessionRef.current?.id,
                    )
                }
                if (stillOnScreen()) {
                    currentSessionRef.current = next
                    setCurrentSession(next)
                    setCurrentSessionId(next.id)
                }
                const metadata = {
                    id: next.id,
                    title: next.title,
                    createdAt: next.createdAt,
                    updatedAt: next.updatedAt,
                    messageCount: next.messages.length,
                    hasDiagram: !!next.diagramXml,
                    diagramId: data.diagramId ?? next.id,
                    diagramTitle: data.diagramTitle ?? next.title,
                    thumbnailDataUrl: next.thumbnailDataUrl,
                }
                setSessions((prev) => [
                    metadata,
                    ...prev.filter((session) => session.id !== next.id),
                ])
                if (!data.diagramId) await refreshSessions()
                return true
            }
            const result = saveQueueRef.current.then(run)
            saveQueueRef.current = result.catch(() => {})
            return result
        },
        [refreshSessions, dict, setDocumentBase],
    )

    // Clear current session state (for starting fresh without loading another session)
    const clearCurrentSession = useCallback(() => {
        changeChat(null)
    }, [changeChat])

    const getChatGeneration = useCallback(() => chatGenerationRef.current, [])
    const getCurrentSessionId = useCallback(
        () => currentSessionRef.current?.id ?? null,
        [],
    )

    const getSaveTicket = useCallback(
        (): SaveTicket => ({
            generation: chatGenerationRef.current,
            seq: ++saveSeqRef.current,
        }),
        [],
    )

    const renameSession = useCallback(
        (id: string, title: string): Promise<void> => {
            const trimmed = title.trim().slice(0, 100)
            if (!trimmed) return Promise.resolve()
            // In the save queue, so a save running now cannot put the old
            // title back
            const run = async () => {
                const updated = await renameSessionInDB(id, trimmed)
                // Also when it could not be stored (another tab deleted the
                // chat): the next save of the chat on screen writes it
                const current = currentSessionRef.current
                if (current?.id === id) {
                    currentSessionRef.current = { ...current, title: trimmed }
                    setCurrentSession(currentSessionRef.current)
                }
                if (!updated) {
                    if (current?.id === id) reviveRenamedChatRef.current = id
                    notifySaveFailed(dict.errors.sessionSaveFailed)
                    return
                }
                setSessions((prev) =>
                    prev.map((s) =>
                        s.id === id ? { ...s, title: trimmed } : s,
                    ),
                )
            }
            const result = saveQueueRef.current.then(run)
            saveQueueRef.current = result.catch(() => {})
            return result
        },
        [dict],
    )

    return {
        sessions,
        diagrams,
        setDocumentBase,
        currentSessionId,
        currentSession,
        isLoading,
        isAvailable,
        switchSession,
        deleteSession,
        saveCurrentSession,
        refreshSessions,
        clearCurrentSession,
        getChatGeneration,
        getCurrentSessionId,
        getSaveTicket,
        renameSession,
        setBeforeUrlSwitch,
        whileOpening,
    }
}
