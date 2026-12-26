"use client"
import { useEffect, useState } from "react"
import {
    beginPaletteDrag,
    renderCircuitPreview,
} from "@/lib/drawio/editor-bridge"
import { editCircuit } from "@/packages/chip-core/circuit"
import { CircuitGraph } from "@/packages/chip-core/circuit-graph"
import {
    type CircuitOperation,
    type DeviceType,
    deviceTypes,
} from "@/packages/chip-core/circuit-schema"
import type { LibraryModule } from "@/packages/chip-core/library-format"
import { openPage, serialize } from "@/packages/chip-core/xml"

import { useCanvasStore } from "@/stores/canvas-store"

const cache = new Map<string, string>()
export function CircuitPreview({
    operation,
    alt,
    compact = false,
    definition,
}: {
    operation: CircuitOperation
    alt: string
    compact?: boolean | "module"
    definition?: LibraryModule
}) {
    const key = JSON.stringify(operation)
    const hasEditor = useCanvasStore((s) => s.hasEditor)
    const [src, setSrc] = useState("")
    useEffect(() => {
        if (!hasEditor) return
        let alive = true,
            timer: ReturnType<typeof setTimeout> | undefined
        const render = (attempt: number) => {
            let image = definition ? undefined : cache.get(key)
            if (!image) {
                try {
                    const { doc, root } = openPage("")
                    editCircuit(
                        new CircuitGraph(root),
                        [JSON.parse(key)],
                        definition ? [definition] : [],
                    )
                    image = renderCircuitPreview(serialize(doc)) ?? undefined
                } catch {
                    /* Incomplete form values leave the previous preview visible. */
                }
                if (image && !definition) {
                    if (cache.size >= 120) {
                        const oldest = cache.keys().next()
                        if (!oldest.done) cache.delete(oldest.value)
                    }
                    cache.set(key, image)
                }
            }
            if (image && alive) setSrc(image)
            else if (alive && attempt < 3)
                timer = setTimeout(() => render(attempt + 1), 180)
        }
        render(0)
        return () => {
            alive = false
            clearTimeout(timer)
        }
    }, [key, definition, hasEditor])
    return src ? (
        // biome-ignore lint/performance/noImgElement: draw.io generates this local SVG data URL in the browser.
        <img
            src={src}
            alt={alt}
            draggable={false}
            className={
                compact === "module"
                    ? "h-16 w-full object-contain"
                    : compact
                      ? "h-9 w-full object-contain"
                      : "h-28 w-full object-contain"
            }
        />
    ) : (
        <span className="block text-xs text-muted-foreground">{alt}</span>
    )
}
export function DevicePalette({
    selected,
    onPick,
    onInsert,
    onDropType,
}: {
    selected: DeviceType
    onPick: (t: DeviceType) => void
    onInsert: () => void
    onDropType: (t: DeviceType, x: number, y: number) => void
}) {
    return (
        <div
            role="toolbar"
            aria-label="器件图形库"
            className="grid grid-cols-4 gap-1"
        >
            {deviceTypes.map((t) => (
                <button
                    type="button"
                    key={t}
                    aria-label={"选择 " + t + " 图形"}
                    aria-pressed={t === selected}
                    onClick={() => onPick(t)}
                    draggable
                    onDragStart={(e) =>
                        beginPaletteDrag(e.nativeEvent, (x, y) =>
                            onDropType(t, x, y),
                        )
                    }
                    onDoubleClick={onInsert}
                    title={t + " · 双击插入或拖到画布"}
                    className={
                        "min-w-0 rounded-md border p-1 text-center text-[10px] font-semibold " +
                        (t === selected
                            ? "border-teal-600 bg-teal-50 text-teal-900"
                            : "border-border bg-white text-slate-700 hover:border-teal-400")
                    }
                >
                    <CircuitPreview
                        compact
                        operation={{
                            op: "create",
                            config: { type: t },
                            label: "",
                            numbered: false,
                        }}
                        alt={t + " 符号"}
                    />
                    {t}
                </button>
            ))}
        </div>
    )
}
