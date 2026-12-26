"use client"

import { ChevronDown, Cpu, PanelRightOpen, Settings } from "lucide-react"
import { useState } from "react"
import { useChatEngine } from "@/components/chat/chat-engine"
import { SessionMenu } from "@/components/chat/session-menu"
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover"
import { BrandMark } from "@/components/workspace/brand-mark"
import { DocsButton } from "@/components/workspace/docs-button"
import { IconButton } from "@/components/workspace/icon-button"
import { useDictionary } from "@/hooks/use-dictionary"
import { modKey } from "@/lib/platform"
import { useUiStore } from "@/stores/ui-store"

const menuTrigger =
    "flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-accent"
const menuItem =
    "flex min-h-8 w-full items-center justify-between gap-3 rounded px-2 text-left text-[13px] hover:bg-accent disabled:opacity-40"

export function WorkspaceMenu({
    fileActions,
    chipPanelOpen,
    toggleChipPanel,
    showPanel,
}: {
    fileActions: {
        newWindow: () => void
        open: () => void
        save: () => void
        export: () => void
        pdf: () => void
        fit: () => void
    }
    chipPanelOpen: boolean
    toggleChipPanel: () => void
    showPanel?: () => void
}) {
    const { workbench: t, nav } = useDictionary()
    const engine = useChatEngine()
    const openSettings = useUiStore((s) => s.openSettings)
    const [fileOpen, setFileOpen] = useState(false)
    const [aiOpen, setAiOpen] = useState(false)
    const [renaming, setRenaming] = useState(false)
    const disabled = !engine.isRestored || engine.isBusy || engine.isLeaving
    const fileItems = [
        {
            label: t.newDiagram,
            action: engine.newDiagram,
            key: modKey + "N",
            testId: "new-diagram",
        },
        {
            label: t.newWindow,
            action: fileActions.newWindow,
            key: modKey + "⇧N",
            independent: true,
        },
        { label: t.open, action: fileActions.open, key: modKey + "O" },
        { label: t.save, action: fileActions.save, key: modKey + "S" },
        {
            label: t.export,
            action: fileActions.export,
            key: modKey + "⇧S",
            testId: "export-button",
        },
        { label: "PDF…", action: fileActions.pdf },
        { label: t.fit, action: fileActions.fit, independent: true },
        { label: t.rename, action: () => setRenaming(true) },
        {
            label: t.closeDiagram,
            action: engine.closeDiagram,
            testId: "close-diagram",
        },
    ]

    return (
        <header
            className="relative z-30 flex min-h-10 shrink-0 items-center gap-1 border-b border-border bg-card px-2 sm:px-3"
            data-testid="workspace-menu"
        >
            <BrandMark className="mr-1 size-6 shrink-0" />
            <Popover open={fileOpen} onOpenChange={setFileOpen}>
                <PopoverTrigger className={menuTrigger} data-testid="file-menu">
                    {t.file}
                    <ChevronDown className="size-3" />
                </PopoverTrigger>
                <PopoverContent
                    align="start"
                    className="max-h-[var(--radix-popover-content-available-height)] overflow-auto p-1.5"
                >
                    {fileItems.map(
                        ({ label, action, key, independent, testId }) => (
                            <button
                                key={label}
                                type="button"
                                className={menuItem}
                                disabled={disabled && !independent}
                                data-testid={testId}
                                onClick={() => {
                                    setFileOpen(false)
                                    void action()
                                }}
                            >
                                {label}
                                {key && (
                                    <kbd className="text-[10px] text-muted-foreground">
                                        {key}
                                    </kbd>
                                )}
                            </button>
                        ),
                    )}
                    <div className="mt-1 border-t border-border px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                        {t.recent}
                    </div>
                    {engine.diagrams.length === 0 && (
                        <p className="px-2 py-1 text-xs text-muted-foreground">
                            {t.noRecent}
                        </p>
                    )}
                    {engine.diagrams.map((diagram) => (
                        <button
                            key={diagram.id}
                            type="button"
                            className={menuItem}
                            disabled={
                                disabled || diagram.id === engine.diagramId
                            }
                            onClick={() => {
                                setFileOpen(false)
                                void engine.selectDiagram(diagram.id)
                            }}
                        >
                            <span className="truncate">{diagram.title}</span>
                        </button>
                    ))}
                </PopoverContent>
            </Popover>
            <Popover open={aiOpen} onOpenChange={setAiOpen}>
                <PopoverTrigger className={menuTrigger} data-testid="ai-menu">
                    {t.ai}
                    <ChevronDown className="size-3" />
                </PopoverTrigger>
                <PopoverContent align="start" className="p-1.5">
                    <button
                        type="button"
                        className={menuItem}
                        disabled={!engine.isRestored || engine.isLeaving}
                        data-testid="new-chat-on-diagram"
                        onClick={() => {
                            setAiOpen(false)
                            void engine.newChat()
                        }}
                    >
                        {engine.isBusy ? t.parallelChat : t.newChat}
                    </button>
                    <button
                        type="button"
                        className={menuItem}
                        disabled={disabled}
                        onClick={() => {
                            setAiOpen(false)
                            engine.compactHistory()
                        }}
                    >
                        {t.compact}
                        <kbd className="text-[10px] text-muted-foreground">
                            /compact
                        </kbd>
                    </button>
                    <label className="mt-1 flex flex-col gap-1 border-t border-border px-2 py-2 text-xs text-muted-foreground">
                        {t.targetDiagram}
                        <select
                            className="h-8 rounded border border-input bg-background px-1 text-foreground"
                            disabled={disabled}
                            value={engine.diagramId}
                            onChange={(event) => {
                                setAiOpen(false)
                                void engine.selectDiagram(event.target.value)
                            }}
                        >
                            <option value={engine.diagramId}>
                                {engine.diagramTitle}
                            </option>
                            {engine.diagrams
                                .filter(
                                    (diagram) =>
                                        diagram.id !== engine.diagramId,
                                )
                                .map((diagram) => (
                                    <option key={diagram.id} value={diagram.id}>
                                        {diagram.title}
                                    </option>
                                ))}
                        </select>
                    </label>
                </PopoverContent>
            </Popover>
            <SessionMenu>
                <button
                    type="button"
                    className={menuTrigger}
                    aria-label={t.history}
                >
                    <span className="hidden sm:inline">{t.history}</span>
                    <ChevronDown className="size-3" />
                </button>
            </SessionMenu>
            <button
                type="button"
                data-testid="chip-workbench-toggle"
                aria-expanded={chipPanelOpen}
                aria-label={t.chip}
                onClick={toggleChipPanel}
                className={menuTrigger}
            >
                <Cpu className="size-4 text-blue-600" />
                <span className="hidden sm:inline">{t.chip}</span>
            </button>
            {renaming ? (
                <form
                    className="min-w-0 flex-1"
                    onSubmit={(event) => {
                        event.preventDefault()
                        engine.renameDiagram(
                            String(
                                new FormData(event.currentTarget).get(
                                    "title",
                                ) ?? "",
                            ),
                        )
                        setRenaming(false)
                    }}
                >
                    <input
                        autoFocus
                        name="title"
                        defaultValue={engine.diagramTitle}
                        maxLength={100}
                        aria-label={t.rename}
                        onFocus={(event) => event.target.select()}
                        onBlur={() => setRenaming(false)}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") setRenaming(false)
                        }}
                        className="h-8 w-full rounded border border-input bg-background px-2 text-xs"
                    />
                </form>
            ) : (
                <span
                    className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground"
                    data-testid="diagram-title"
                    title={engine.diagramTitle}
                >
                    {engine.diagramTitle}
                </span>
            )}
            <DocsButton />
            <IconButton
                label={nav.settings}
                onClick={() => openSettings()}
                data-testid="settings-button"
            >
                <Settings />
            </IconButton>
            {showPanel && (
                <IconButton
                    label={nav.showPanel}
                    shortcut={modKey + "B"}
                    onClick={showPanel}
                    data-testid="show-panel"
                >
                    <PanelRightOpen />
                </IconButton>
            )}
        </header>
    )
}
