// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
"use client"

import { MessageSquare, Shapes } from "lucide-react"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { CanvasStage } from "@/components/canvas/canvas-stage"
import { CompareDialog } from "@/components/canvas/compare-dialog"
import { SelectionAsk } from "@/components/canvas/selection-ask"
import {
    ChatEngineProvider,
    useChatEngine,
} from "@/components/chat/chat-engine"
import { ChatPanel } from "@/components/chat/chat-panel"
import { ChatVersionsProvider } from "@/components/chat/chat-versions"
import { LobbyHero } from "@/components/chat/lobby-hero"
import { ChipPanel } from "@/components/chip/chip-panel"
import { type ExportFormat, SaveDialog } from "@/components/save-dialog"
import { SettingsDialog } from "@/components/settings-dialog"
import { WorkspaceMenu } from "@/components/workspace/workspace-menu"
import { useDiagram } from "@/contexts/diagram-context"
import { useDictionary } from "@/hooks/use-dictionary"
import { usePanelWidth } from "@/hooks/use-panel-width"
import { initializeLocalLibrary } from "@/lib/circuit-library-store"
import {
    finishCanvasTextEdit,
    fitOpenedDiagram,
    openPdfExport,
    readDiagramDocument,
    setAppShortcutHandler,
    setFileTitle,
} from "@/lib/drawio/editor-bridge"
import { i18n, type Locale } from "@/lib/i18n/config"
import { STORAGE_KEYS } from "@/lib/storage"
import { cn } from "@/lib/utils"
import type { WorkspaceCommand } from "@/lib/workspace-commands"
import { hasUnsavedFile } from "@/lib/workspace-file-state"
import { currentWorkspaceFile, filePickers } from "@/lib/workspace-files"
import { hasCells } from "@/packages/mcp-server/src/pages.ts"
import { useSettingsStore } from "@/stores/settings-store"
import { useUiStore } from "@/stores/ui-store"
import { useVersionsStore } from "@/stores/versions-store"

/** File types the "Open .drawio file" picker accepts */
const DIAGRAM_FILE_ACCEPT =
    ".drawio,.xml,.svg,.chiparch,.json,application/xml,image/svg+xml"

const MOBILE_BREAKPOINT = 768
// Gap between the floating panel and the window edge
const PANEL_GAP = 12

function useIsMobile() {
    const [isMobile, setIsMobile] = useState(false)
    useEffect(() => {
        const query = window.matchMedia(
            `(max-width: ${MOBILE_BREAKPOINT - 1}px)`,
        )
        const update = () => setIsMobile(query.matches)
        update()
        query.addEventListener("change", update)
        return () => query.removeEventListener("change", update)
    }, [])
    return isMobile
}

/** Restore the language picked last time (the URL may say otherwise) */
function useSavedLocale() {
    const router = useRouter()
    const pathname = usePathname()
    useEffect(() => {
        const saved = localStorage.getItem(STORAGE_KEYS.locale)
        if (!saved || !i18n.locales.includes(saved as Locale)) return
        const parts = pathname.split("/").filter(Boolean)
        if (parts[0] === saved) return
        parts[0] = saved
        const { search, hash } = window.location
        router.replace(`/${parts.join("/")}${search}${hash}`)
    }, [])
}

/** The diagram's title as a file name, or diagram-YYYY-MM-DD without one */
export function exportFilename(title: string | null): string {
    const name = (title && title !== "New Chat" ? title : "")
        .replace(/[\\/:*?"<>|]+/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80)
    // Local date (toISOString would give UTC)
    return name || `diagram-${new Date().toLocaleDateString("sv-SE")}`
}

/** The whole editor: canvas, chat panel, dialogs */
export function Workspace() {
    useEffect(() => {
        if (window.electronAPI?.localLibrary)
            void initializeLocalLibrary()
                .then((issues) => {
                    if (issues.length)
                        toast.warning(
                            "部分旧库需要处理，请打开芯片工作台的模块库。",
                        )
                })
                .catch((err) => toast.error(String(err)))
    }, [])
    const hydrate = useSettingsStore((s) => s.hydrate)
    useEffect(() => {
        hydrate()
    }, [hydrate])
    useSavedLocale()

    return (
        <ChatEngineProvider>
            <ChatVersionsProvider>
                <WorkspaceLayout />
            </ChatVersionsProvider>
        </ChatEngineProvider>
    )
}

function WorkspaceLayout() {
    const dict = useDictionary()
    const engine = useChatEngine()
    const {
        chartXML,
        chartXMLRef,
        fetchDiagramDocument,
        hasPendingLoad,
        saveDiagramToFile,
        isDrawioReady,
    } = useDiagram()
    const isMobile = useIsMobile()
    const panelWidth = usePanelWidth()
    const {
        panelOpen,
        togglePanel,
        setPanelOpen,
        mobileView,
        setMobileView,
        focusComposer,
        saveDialogOpen,
        setSaveDialogOpen,
    } = useUiStore()
    const heroDismissed = useUiStore((s) => s.heroDismissed)
    const setHeroDismissed = useUiStore((s) => s.setHeroDismissed)
    const fileInputRef = useRef<HTMLInputElement>(null)
    const [chipPanelOpen, setChipPanelOpen] = useState(false)
    useEffect(() => {
        if (!chipPanelOpen) return
        // Opening the chip panel narrows the native editor. Keep an existing
        // drawing visible instead of leaving its left side outside the view.
        // The iframe processes its own resize after the outer React layout.
        const timer = setTimeout(() => fitOpenedDiagram(), 120)
        return () => clearTimeout(timer)
    }, [chipPanelOpen])

    // Start screen: nothing said and nothing drawn yet. A new chat brings
    // it back, an opened file or saved chat puts it away (the chat engine).
    const showHero =
        engine.isRestored &&
        engine.messages.length === 0 &&
        !hasCells(chartXML) &&
        !heroDismissed

    // Phones: show the canvas while the AI draws and when a new version
    // lands, so the result is visible; the chat tab gets a dot meanwhile
    const isBusy = engine.isBusy
    const versionCount = useVersionsStore((s) => s.versions.length)
    const [chatUnread, setChatUnread] = useState(false)
    const lastVersionCountRef = useRef(versionCount)
    useEffect(() => {
        if (isMobile && isBusy) setMobileView("canvas")
    }, [isMobile, isBusy, setMobileView])
    useEffect(() => {
        const grew = versionCount > lastVersionCountRef.current
        lastVersionCountRef.current = versionCount
        if (isMobile && grew && engine.isRestored) {
            setMobileView("canvas")
            setChatUnread(true)
        }
    }, [versionCount, isMobile, engine.isRestored, setMobileView])
    useEffect(() => {
        if (mobileView === "chat") setChatUnread(false)
    }, [mobileView])

    const openFile = () => {
        const pick = window.electronAPI?.openWorkspaceFile
        if (!pick) {
            const picker = filePickers()
            if (picker.showOpenFilePicker) {
                void picker
                    .showOpenFilePicker({
                        types: [
                            {
                                description: "Chip AI Draw",
                                accept: {
                                    "application/xml": [
                                        ".drawio",
                                        ".xml",
                                        ".svg",
                                        ".chiparch",
                                        ".json",
                                    ],
                                },
                            },
                        ],
                    })
                    .then(async ([handle]) => {
                        if (handle)
                            await engine.openDiagramFile(
                                await handle.getFile(),
                                { handle },
                            )
                    })
                    .catch((error) => {
                        if (error?.name !== "AbortError")
                            toast.error(
                                dict.errors.fileReadFailed.replace(
                                    "{name}",
                                    "",
                                ),
                            )
                    })
            } else fileInputRef.current?.click()
            return
        }
        void pick()
            .then((file) => {
                if (file)
                    return engine.openDiagramFile(
                        new File([file.contents], file.name),
                        { token: file.token },
                    )
            })
            .catch(() =>
                toast.error(dict.errors.fileReadFailed.replace("{name}", "")),
            )
    }
    const filename =
        currentWorkspaceFile(engine.diagramId)?.name.replace(
            /\.drawio$/i,
            "",
        ) ||
        exportFilename(
            engine.diagramTitle === dict.workbench.untitledDiagram
                ? null
                : engine.diagramTitle,
        )
    const save = async (
        format: ExportFormat = "drawio",
        name = filename,
        saveAs = false,
    ) => {
        try {
            const saved = await saveDiagramToFile(
                name,
                format,
                engine.langfuseSessionId,
                window.electronAPI ? undefined : dict.save.savedSuccessfully,
                saveAs,
            )
            if (!saved && format !== "drawio")
                toast.error(dict.workbench.exportFailed)
        } catch {
            toast.error(dict.workbench.exportFailed)
        }
    }
    useEffect(() => {
        const dirtyNow = () =>
            hasUnsavedFile(
                (!hasPendingLoad() && readDiagramDocument()) ||
                    chartXMLRef.current,
            )
        window.chipWorkspaceClose = {
            busy: () => !keyboardActionsRef.current.enabled,
            async dirty() {
                finishCanvasTextEdit()
                if (!isDrawioReady || hasPendingLoad())
                    return hasUnsavedFile(chartXMLRef.current)
                return hasUnsavedFile(await fetchDiagramDocument())
            },
            save: () =>
                saveDiagramToFile(filename, "drawio", engine.langfuseSessionId),
        }
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (!window.electronAPI) {
                finishCanvasTextEdit()
                if (dirtyNow()) {
                    event.preventDefault()
                    event.returnValue = ""
                }
            }
        }
        window.addEventListener("beforeunload", beforeUnload)
        return () => {
            delete window.chipWorkspaceClose
            window.removeEventListener("beforeunload", beforeUnload)
        }
    }, [
        chartXMLRef,
        hasPendingLoad,
        filename,
        saveDiagramToFile,
        fetchDiagramDocument,
        isDrawioReady,
        engine.langfuseSessionId,
    ])
    const newWindow = () => {
        if (window.electronAPI?.newWorkspaceWindow) {
            void window.electronAPI.newWorkspaceWindow()
        } else {
            window.open(window.location.pathname, "_blank", "noopener")
        }
    }
    const actions: Record<WorkspaceCommand, () => void> = {
        "new-diagram": engine.newDiagram,
        "new-chat": engine.newChat,
        open: openFile,
        save: () => {
            if (isDrawioReady) void save()
        },
        export: () => {
            if (isDrawioReady) setSaveDialogOpen(true)
        },
    }
    const keyboardActionsRef = useRef({ actions, newWindow, enabled: false })
    keyboardActionsRef.current = {
        actions,
        newWindow,
        enabled: engine.isRestored && !engine.isBusy && !engine.isLeaving,
    }

    useEffect(() => {
        const handle = (event: KeyboardEvent) => {
            if (
                !(event.metaKey || event.ctrlKey) ||
                event.altKey ||
                event.isComposing
            )
                return false
            const key = event.key.toLowerCase()
            const commands = keyboardActionsRef.current
            if (key === "n" && event.shiftKey) {
                commands.newWindow()
                return true
            }
            const command =
                key === "s"
                    ? event.shiftKey
                        ? "export"
                        : "save"
                    : key === "o" && !event.shiftKey
                      ? "open"
                      : key === "n" && !event.shiftKey
                        ? "new-diagram"
                        : null
            if (command) {
                if (commands.enabled && !event.repeat)
                    commands.actions[command]()
                return true
            }
            // ⌘⇧B stays with the browser (Chrome's bookmarks bar)
            if (!event.shiftKey && (event.key === "b" || event.key === "B")) {
                if (isMobile) return false
                togglePanel()
                return true
            }
            if (event.key === "/") {
                setHeroDismissed(true)
                if (isMobile) setMobileView("chat")
                focusComposer()
                return true
            }
            return false
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (handle(event)) event.preventDefault()
        }
        // draw.io takes focus when it (re)loads, e.g. after a language
        // switch; Escape typed there must still close our dialogs.
        // ⌘B stays with draw.io in the canvas (bold, and ⇧ for to back).
        const handleInFrame = (event: KeyboardEvent) => {
            if (event.key === "b" || event.key === "B") return false
            if (event.key === "Escape") {
                const ui = useUiStore.getState()
                if (
                    ui.settingsOpen ||
                    ui.compareVersionId ||
                    ui.saveDialogOpen
                ) {
                    ui.setSettingsOpen(false)
                    ui.closeCompare()
                    ui.setSaveDialogOpen(false)
                    return true
                }
            }
            return handle(event)
        }
        window.addEventListener("keydown", onKeyDown)
        setAppShortcutHandler(handleInFrame)
        const unsubscribe = window.electronAPI?.onWorkspaceCommand?.(
            (command) => {
                const { actions, enabled } = keyboardActionsRef.current
                if (enabled) actions[command]?.()
            },
        )
        return () => {
            unsubscribe?.()
            window.removeEventListener("keydown", onKeyDown)
            setAppShortcutHandler(null)
        }
    }, [isMobile, togglePanel, focusComposer, setMobileView, setHeroDismissed])

    // draw.io's own export dialogs propose the diagram's title as the file name
    useEffect(() => {
        setFileTitle(filename)
        document.title =
            engine.diagramTitle === dict.workbench.untitledDiagram
                ? "Chip AI Draw"
                : engine.diagramTitle + " · Chip AI Draw"
    }, [filename, engine.diagramTitle, dict.workbench.untitledDiagram])

    const dismissHero = () => {
        setHeroDismissed(true)
        setPanelOpen(true)
    }

    const panelVisible = !isMobile && !showHero && panelOpen
    // The canvas edge slides with the panel as it opens or closes; a window
    // resize or a dragged panel edge moves it at once. Set in the render
    // that changes the edge, so the transition applies to that change.
    const [sliding, setSliding] = useState(false)
    const [lastPanelVisible, setLastPanelVisible] = useState(panelVisible)
    if (lastPanelVisible !== panelVisible) {
        setLastPanelVisible(panelVisible)
        setSliding(true)
    }
    useEffect(() => {
        if (!sliding) return
        const timer = setTimeout(() => setSliding(false), 400)
        return () => clearTimeout(timer)
    }, [sliding])
    // The panel floats on the right; the canvas ends where it begins
    const canvasRight = panelVisible ? panelWidth + PANEL_GAP * 2 : 0

    return (
        <div
            className="fixed inset-0 overflow-hidden bg-canvas"
            data-testid="workspace"
        >
            {/* One canvas for both layouts: a new one would reload draw.io
                and lose its undo history */}
            <div className="absolute inset-0 flex flex-col">
                <WorkspaceMenu
                    fileActions={{
                        newWindow,
                        open: openFile,
                        save: actions.save,
                        export: actions.export,
                        pdf: () => {
                            if (!openPdfExport())
                                toast.error(dict.workbench.exportFailed)
                        },
                        fit: fitOpenedDiagram,
                    }}
                    chipPanelOpen={chipPanelOpen}
                    toggleChipPanel={() => {
                        setChipPanelOpen((value) => !value)
                        setHeroDismissed(true)
                        if (isMobile) setMobileView("canvas")
                    }}
                    showPanel={
                        !isMobile && !showHero && !panelOpen
                            ? () => setPanelOpen(true)
                            : undefined
                    }
                />
                <div
                    className={cn(
                        "flex min-h-0 flex-1",
                        isMobile && "flex-col",
                    )}
                >
                    {chipPanelOpen &&
                        !showHero &&
                        (!isMobile || mobileView === "canvas") && (
                            <ChipPanel
                                key={engine.diagramId}
                                onClose={() => setChipPanelOpen(false)}
                                mobile={isMobile}
                            />
                        )}
                    <div className="relative min-h-0 min-w-0 flex-1">
                        <CanvasStage
                            className={
                                isMobile
                                    ? cn(
                                          "inset-0",
                                          mobileView !== "canvas" &&
                                              "invisible",
                                      )
                                    : cn(
                                          "inset-y-0 left-0",
                                          sliding &&
                                              "transition-[right] duration-300 ease-[var(--ease-out)]",
                                      )
                            }
                            style={
                                isMobile
                                    ? undefined
                                    : {
                                          right: canvasRight,
                                      }
                            }
                            hideOverlays={!isMobile && showHero}
                            overlay={(size) => (
                                <SelectionAsk
                                    width={size.width}
                                    height={size.height}
                                />
                            )}
                            waitForSavedLocale
                        />
                        {isMobile ? (
                            mobileView === "chat" &&
                            (showHero ? (
                                <div className="absolute inset-0 overflow-y-auto bg-canvas">
                                    <LobbyHero
                                        compact
                                        onOpenFile={openFile}
                                        onDrawYourself={() => {
                                            setHeroDismissed(true)
                                            setMobileView("canvas")
                                        }}
                                    />
                                </div>
                            ) : (
                                <ChatPanel mobile />
                            ))
                        ) : (
                            <>
                                {panelVisible && <ChatPanel />}

                                {showHero && (
                                    <>
                                        <div className="absolute inset-0 z-10 overflow-y-auto bg-canvas">
                                            <div className="flex min-h-full items-center">
                                                <LobbyHero
                                                    onOpenFile={openFile}
                                                    onDrawYourself={dismissHero}
                                                />
                                            </div>
                                        </div>
                                    </>
                                )}
                            </>
                        )}
                    </div>
                </div>
                {isMobile && (
                    <nav className="flex shrink-0 items-center justify-center gap-1 border-t border-border bg-card px-3 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))]">
                        {(
                            [
                                {
                                    view: "canvas",
                                    label: dict.workspace.mobileCanvas,
                                    icon: <Shapes />,
                                },
                                {
                                    view: "chat",
                                    label: dict.workspace.mobileChat,
                                    icon: <MessageSquare />,
                                },
                            ] as const
                        ).map((item) => (
                            <button
                                key={item.view}
                                type="button"
                                onClick={() => setMobileView(item.view)}
                                aria-pressed={mobileView === item.view}
                                className={cn(
                                    "flex h-10 flex-1 items-center justify-center gap-2 rounded-xl text-[13px] text-muted-foreground [&_svg]:size-4",
                                    mobileView === item.view &&
                                        "bg-accent font-medium text-foreground",
                                )}
                            >
                                {item.icon}
                                {item.label}
                                {item.view === "chat" &&
                                    (isBusy || chatUnread) &&
                                    mobileView !== "chat" && (
                                        <span className="size-1.5 rounded-full bg-marker" />
                                    )}
                            </button>
                        ))}
                    </nav>
                )}
            </div>

            <input
                ref={fileInputRef}
                type="file"
                accept={DIAGRAM_FILE_ACCEPT}
                className="hidden"
                onChange={(event) => {
                    // The opened diagram hides the start screen; a file
                    // that is not one leaves it
                    const file = event.target.files?.[0]
                    if (file) engine.openDiagramFile(file)
                    event.target.value = ""
                }}
            />

            <SettingsDialog />
            <CompareDialog />
            <SaveDialog
                open={saveDialogOpen}
                onOpenChange={setSaveDialogOpen}
                onSave={(name, format) => void save(format, name, true)}
                defaultFilename={filename}
                nativeFilename={
                    typeof window !== "undefined" && !!window.electronAPI
                }
            />
        </div>
    )
}
