// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import { Paintbrush, Sparkles } from "lucide-react"
import { ButtonTooltip } from "@/components/workspace/icon-button"
import { useDictionary } from "@/hooks/use-dictionary"
import {
    getGraphViewport,
    openFormatPanel,
    useFadedOutline,
} from "@/lib/drawio/editor-bridge"
import { isMac, modKey } from "@/lib/platform"
import { useCanvasStore } from "@/stores/canvas-store"
import { useUiStore } from "@/stores/ui-store"

const BUTTON_HEIGHT = 32
const BUTTON_WIDTH = 32
const GAP = 10

const iconButton =
    "flex h-full w-8 items-center justify-center rounded-xl transition-colors hover:bg-interactive-hover"

/**
 * Buttons next to the selected shapes. "Edit style" opens draw.io's format
 * panel, for changing colors by hand; it hides while the panel is open.
 * "Ask AI to change this" shows only while the chat panel is hidden (with
 * the panel open, the selection already shows as a chip in its input): it
 * opens the panel and moves focus to the input. Hidden while an answer is
 * changing the canvas.
 */
export function SelectionAsk({
    width,
    height,
}: {
    /** Size of the canvas area, for keeping the buttons inside it */
    width: number
    height: number
}) {
    const dict = useDictionary()
    const rect = useCanvasStore((s) => s.selectionRect)
    const selection = useCanvasStore((s) => s.selection)
    const isFreehand = useCanvasStore((s) => s.isFreehand)
    const isFormatOpen = useCanvasStore((s) => s.isFormatOpen)
    const popupOpen = useCanvasStore((s) => s.isDrawioPopupOpen)
    const isBusy = useCanvasStore((s) => s.isBusy)
    const focusComposer = useUiStore((s) => s.focusComposer)
    const panelOpen = useUiStore((s) => s.panelOpen)

    const outlineVisible = useFadedOutline((s) => !!s.ids)
    const showAsk = !panelOpen
    const showStyle = !isFormatOpen
    if (isBusy || popupOpen || !rect || selection.length === 0 || isFreehand) {
        return null
    }
    if (!showAsk && !showStyle) return null
    const viewport = getGraphViewport()
    if (!viewport) return null
    // Reserve the native toolbars and the optional change notification.
    const minX = Math.max(0, viewport.left) + 8
    const minY = Math.max(0, viewport.top) + (outlineVisible ? 56 : 8)
    const maxX = Math.min(width, viewport.right) - 8
    const maxY = Math.min(height, viewport.bottom) - 8
    const barWidth = (showAsk && showStyle ? 2 : 1) * BUTTON_WIDTH + 4
    if (
        maxX - minX < barWidth ||
        maxY - minY < BUTTON_HEIGHT ||
        rect.x + rect.width < minX ||
        rect.y + rect.height < viewport.top ||
        rect.x > maxX ||
        rect.y > maxY
    )
        return null

    const left = Math.min(
        Math.max(minX, rect.x + rect.width + GAP),
        maxX - barWidth,
    )
    const above = rect.y - BUTTON_HEIGHT - GAP
    const top =
        above >= minY
            ? above
            : Math.min(
                  Math.max(minY, rect.y + rect.height + GAP),
                  maxY - BUTTON_HEIGHT,
              )

    return (
        <div
            className="pointer-events-auto absolute z-10 flex h-8 items-center rounded-xl bg-card text-foreground shadow-pop animate-fade-in"
            style={{ left, top }}
        >
            {showAsk && (
                <ButtonTooltip
                    label={dict.workspace.askAi}
                    shortcut={`${modKey}/`}
                    side="top"
                >
                    <button
                        type="button"
                        onClick={focusComposer}
                        className={iconButton}
                        aria-label={dict.workspace.askAi}
                        data-testid="selection-ask"
                    >
                        <Sparkles className="size-4 text-marker-ink" />
                    </button>
                </ButtonTooltip>
            )}
            {showAsk && showStyle && (
                <span className="h-4 w-px bg-border" aria-hidden />
            )}
            {showStyle && (
                <ButtonTooltip
                    label={dict.workspace.editStyle}
                    shortcut={isMac ? "⌘⇧P" : "Ctrl+Shift+P"}
                    side="top"
                >
                    <button
                        type="button"
                        onClick={openFormatPanel}
                        className={iconButton}
                        aria-label={dict.workspace.editStyle}
                        data-testid="selection-style"
                    >
                        <Paintbrush className="size-4 text-muted-foreground" />
                    </button>
                </ButtonTooltip>
            )}
        </div>
    )
}
