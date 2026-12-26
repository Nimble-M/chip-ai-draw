"use client"
import { useState } from "react"
import type { ModuleCollection } from "@/packages/chip-core/library-format"
import type { LibraryAction } from "./circuit-library-panel"

export function LibraryMerge({
    collections,
    run,
    complete,
}: {
    collections: ModuleCollection[]
    run: LibraryAction
    complete: (id: string, added: number) => void
}) {
    const [destination, setDestination] = useState("")
    const [name, setName] = useState("")
    const [sources, setSources] = useState<string[]>([])
    const [working, setWorking] = useState(false)
    const [error, setError] = useState("")
    const available = collections.filter((c) => c.id !== destination)
    const names = new Map<string, number>()
    for (const c of collections) names.set(c.name, (names.get(c.name) ?? 0) + 1)
    const label = (c: ModuleCollection) =>
        names.get(c.name) === 1 ? c.name : c.name + " · " + c.id
    const selected = available.filter((c) => sources.includes(c.id))
    async function merge() {
        setWorking(true)
        setError("")
        try {
            const id = destination || "user/" + crypto.randomUUID()
            const raw = await run({
                action: "merge",
                collection_id: id,
                collection_name: name.trim() || undefined,
                source_collection_ids: selected.map((c) => c.id),
            })
            if (raw) {
                complete(id, JSON.parse(raw).added)
                setName("")
                setSources([])
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setWorking(false)
        }
    }
    return (
        <details className="rounded-md border border-border p-2 text-xs">
            <summary className="cursor-pointer font-medium">合并多个库</summary>
            <fieldset disabled={working} className="mt-2 space-y-2">
                <label className="block">
                    合并目标
                    <select
                        className="w-full rounded border bg-background p-1"
                        value={destination}
                        onChange={(e) => setDestination(e.target.value)}
                    >
                        <option value="">新建合并库</option>
                        {collections.map((c) => (
                            <option key={c.id} value={c.id}>
                                {label(c)}
                            </option>
                        ))}
                    </select>
                </label>
                {!destination && (
                    <label className="block">
                        合并后的库名称
                        <input
                            className="w-full rounded border bg-background p-1"
                            maxLength={100}
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </label>
                )}
                <fieldset>
                    <legend>选择来源库</legend>
                    {available.map((c) => (
                        <label
                            className="flex items-center gap-2 py-1"
                            key={c.id}
                        >
                            <input
                                type="checkbox"
                                checked={sources.includes(c.id)}
                                onChange={(e) =>
                                    setSources(
                                        e.target.checked
                                            ? [...sources, c.id]
                                            : sources.filter(
                                                  (id) => id !== c.id,
                                              ),
                                    )
                                }
                            />
                            {label(c)} · {c.modules.length} 个版本
                        </label>
                    ))}
                </fieldset>
                <p className="text-muted-foreground">
                    保留来源库。相同模块版本只复制一次。
                </p>
                <button
                    type="button"
                    className="rounded-md border px-2 py-1 disabled:opacity-40"
                    disabled={
                        !selected.length ||
                        selected.length > 256 ||
                        (!destination && !name.trim()) ||
                        (!!destination &&
                            !collections.some((c) => c.id === destination))
                    }
                    onClick={merge}
                >
                    合并所选库
                </button>
                {selected.length > 256 && <p>每次最多选择 256 个来源库。</p>}
                {error && <p role="alert">{error}</p>}
            </fieldset>
        </details>
    )
}
