"use client"
import { useEffect, useState } from "react"
import { beginPaletteDrag } from "@/lib/drawio/editor-bridge"
import type { CircuitOperation } from "@/packages/chip-core/circuit-schema"
import type { LibraryModule } from "@/packages/chip-core/library-format"
import { CircuitPreview } from "./circuit-preview"

export interface GalleryItem {
    id: string
    title: string
    description: string
    operation: CircuitOperation
    definition?: LibraryModule
}
export function ModuleGallery({
    items,
    active,
    select,
    drop,
    label,
}: {
    items: GalleryItem[]
    active: string
    select: (id: string) => void
    drop: (item: GalleryItem, x: number, y: number) => void
    label: string
}) {
    const [query, setQuery] = useState(""),
        [start, setStart] = useState(0)
    const term = query.trim().toLocaleLowerCase()
    const matches = items.filter((i) =>
        [i.title, i.id, i.description]
            .join(" ")
            .toLocaleLowerCase()
            .includes(term),
    )
    const activeIndex = matches.findIndex((item) => item.id === active)
    useEffect(() => {
        if (!term && activeIndex >= 0) setStart(Math.floor(activeIndex / 6) * 6)
    }, [activeIndex, term])
    const first = Math.min(
        start,
        Math.max(0, Math.floor((matches.length - 1) / 6) * 6),
    )
    return (
        <div className="space-y-2">
            <input
                type="search"
                aria-label={"搜索" + label}
                placeholder={"搜索" + label}
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value)
                    setStart(0)
                }}
                className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
            />
            <fieldset
                aria-label={label + "图形库"}
                className="grid grid-cols-2 gap-1.5"
            >
                {matches.slice(first, first + 6).map((item) => (
                    <button
                        type="button"
                        draggable
                        key={item.id}
                        aria-pressed={item.id === active}
                        title={item.description + " · 拖到画布插入"}
                        aria-label={item.title + " · " + item.id}
                        onClick={() => select(item.id)}
                        onDragStart={(e) =>
                            beginPaletteDrag(e.nativeEvent, (x, y) =>
                                drop(item, x, y),
                            )
                        }
                        className={
                            "min-w-0 cursor-grab rounded-md border bg-white p-1.5 text-left text-[11px] text-slate-800 hover:border-teal-500 active:cursor-grabbing " +
                            (item.id === active
                                ? "border-teal-600 ring-1 ring-teal-600"
                                : "border-border")
                        }
                    >
                        <CircuitPreview
                            compact="module"
                            alt={item.title + " 预览"}
                            operation={item.operation}
                            definition={item.definition}
                        />
                        <span className="mt-1 block truncate">
                            {item.title}
                        </span>
                    </button>
                ))}
            </fieldset>
            {!matches.length && (
                <p className="text-xs text-muted-foreground">没有匹配的模块</p>
            )}
            {matches.length > 6 && (
                <div className="flex justify-between text-xs">
                    <button
                        type="button"
                        disabled={!first}
                        onClick={() => setStart(first - 6)}
                    >
                        上一页
                    </button>
                    <span>
                        {first + 1}–{Math.min(first + 6, matches.length)} /{" "}
                        {matches.length}
                    </span>
                    <button
                        type="button"
                        disabled={first + 6 >= matches.length}
                        onClick={() => setStart(first + 6)}
                    >
                        下一页
                    </button>
                </div>
            )}
        </div>
    )
}
