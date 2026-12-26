"use client"
import { useEffect, useRef, useState } from "react"
import { getAssetUrl } from "@/lib/base-path"
import {
    browserCircuitLibrary,
    downloadCircuitLibrary,
    initializeLocalLibrary,
    libraryEvent,
    type MigrationIssue,
} from "@/lib/circuit-library-store"
import type { CircuitOperation } from "@/packages/chip-core/circuit-schema.ts"
import {
    allModules,
    collectionCounts,
    favorites,
} from "@/packages/chip-core/library-collections"
import {
    libraryFile,
    libraryKey,
    MAX_LIBRARY_BYTES,
    type ModuleCollection,
    resolveLibraryModule,
    usesLibraryBits,
} from "@/packages/chip-core/library-format.ts"
import { LibraryMerge } from "./library-merge"
import { ModuleGallery } from "./module-gallery"
export type LibraryAction = (
    input: Record<string, unknown>,
) => Promise<string | undefined>
const field =
    "w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
const button =
    "rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-40"
export function CircuitLibraryPanel({
    ids,
    run,
    insert,
    standalone = false,
}: {
    ids: string[]
    standalone?: boolean
    run: LibraryAction
    insert: (
        op: Extract<CircuitOperation, { op: "insert_library" }>,
    ) => Promise<void>
}) {
    const [collections, setCollections] = useState<ModuleCollection[]>([]),
        [collectionId, setCollectionId] = useState(favorites.id),
        [libraryName, setLibraryName] = useState(""),
        [copyTo, setCopyTo] = useState(""),
        [active, setActive] = useState(""),
        [bits, setBits] = useState(1)
    const [name, setName] = useState(""),
        [identifier, setIdentifier] = useState(""),
        [version, setVersion] = useState("1.0.0"),
        [description, setDescription] = useState("")
    const [notice, setNotice] = useState(""),
        [busy, setBusy] = useState(false)
    const [location, setLocation] = useState("")
    const [issues, setIssues] = useState<MigrationIssue[]>([])
    const input = useRef<HTMLInputElement>(null)
    useEffect(() => {
        let mounted = true,
            sequence = 0
        const refresh = async () => {
            const current = ++sequence
            try {
                const values = await browserCircuitLibrary.collections()
                if (mounted && sequence === current) setCollections(values)
                return true
            } catch (e) {
                if (mounted) setNotice(String(e))
                return false
            }
        }
        const local = window.electronAPI?.localLibrary
        let revision: string | undefined
        let timer: ReturnType<typeof setTimeout> | undefined
        async function poll() {
            if (!mounted || !local) return
            try {
                const info = await local.info()
                if (!mounted) return
                setLocation(info.directory ?? "仅当前进程")
                if (revision !== info.revision && (await refresh()))
                    revision = info.revision
            } catch (e) {
                if (mounted) setNotice(String(e))
            }
            if (mounted) timer = setTimeout(poll, 1000)
        }
        if (local) {
            void initializeLocalLibrary()
                .then((result) => {
                    if (mounted) setIssues(result)
                })
                .catch((err) => {
                    if (mounted) setNotice(String(err))
                })
            void poll()
        } else void refresh()
        window.addEventListener(libraryEvent, refresh)
        const channel =
            typeof BroadcastChannel !== "undefined"
                ? new BroadcastChannel(libraryEvent)
                : null
        if (channel) channel.onmessage = refresh
        return () => {
            mounted = false
            clearTimeout(timer)
            channel?.close()
            window.removeEventListener(libraryEvent, refresh)
        }
    }, [])
    const collection =
        collections.find((c) => c.id === collectionId) ?? collections[0]
    const entries = collection?.modules ?? []
    const distinct = [...new Set(entries.map((m) => m.id))].map((id) =>
        resolveLibraryModule(entries, id),
    )
    const selected =
        entries.find((m) => libraryKey(m) === active) ??
        distinct.find((m) => m.id === active) ??
        distinct[0]
    const totals = collectionCounts(allModules(collections))
    const others = collections.filter((c) => c.id !== collection?.id)
    const destination = others.find((c) => c.id === copyTo) ?? others[0]
    const chooseCollection = (id: string) => {
        setCollectionId(id)
        setActive("")
        setLibraryName("")
    }
    const manage = (action: "create" | "rename" | "remove", member = false) =>
        perform(async () => {
            if (
                action === "remove" &&
                !window.confirm(
                    member
                        ? "从此库移除 " + current + "？"
                        : "删除模块库“" +
                              collection?.name +
                              "”？图纸中的实例会保留。",
                )
            )
                return
            const id =
                action === "create"
                    ? "user/" + crypto.randomUUID()
                    : collection?.id
            const res = await run({
                action,
                collection_id: id,
                collection_name: libraryName.trim(),
                ...(member && selected
                    ? { module_id: selected.id, version: selected.version }
                    : {}),
            })
            if (res) {
                setLibraryName("")
                if (action !== "remove" && id) chooseCollection(id)
                setNotice(
                    action === "create"
                        ? "已创建库"
                        : action === "rename"
                          ? "已更新库名称"
                          : "已移除",
                )
            }
        })
    const current = selected && libraryKey(selected)
    useEffect(() => {
        setBits(selected?.defaultBits ?? 1)
    }, [current, selected?.defaultBits])
    const perform = async (fn: () => Promise<void>) => {
        setBusy(true)
        setNotice("")
        try {
            await fn()
        } catch (e) {
            setNotice(e instanceof Error ? e.message : String(e))
        } finally {
            setBusy(false)
        }
    }
    const save = (exportOnly = false) =>
        perform(async () => {
            const id =
                identifier.trim() ||
                "local/" +
                    Array.from(name.trim())
                        .map((ch) => (ch.codePointAt(0) ?? 0).toString(36))
                        .join("-")
                        .slice(0, 80)
            const result = await run({
                action: exportOnly ? "export_selection" : "capture",
                collection_id: collection?.id,
                module_id: id,
                version,
                name: name.trim(),
                description,
                ids,
            })
            if (result) {
                const out = JSON.parse(result)
                if (exportOnly) {
                    downloadCircuitLibrary(
                        out.library,
                        name.trim() + "-" + version,
                    )
                    setNotice("已导出选区")
                    return
                }
                setCollectionId(out.collectionId)
                setActive(id + "@" + version)
                setNotice(out.added ? "已将选区保存到库" : "该版本已在库中")
            }
        })
    const exportFile = (one: boolean) =>
        perform(async () => {
            const result = await run({
                action: "export",
                collection_id: collection?.id,
                ...(one && selected
                    ? { module_id: selected.id, version: selected.version }
                    : {}),
            })
            if (result) {
                const data = JSON.parse(result)
                downloadCircuitLibrary(
                    data.library,
                    one && selected
                        ? libraryKey(selected)
                        : (collection?.name ?? "circuit-library"),
                )
                setNotice("已导出 " + data.modules.length + " 个版本")
            }
        })
    return (
        <details
            className="rounded-md border border-border p-2"
            data-testid="circuit-library"
            open={standalone || undefined}
        >
            <summary className="cursor-pointer text-xs font-semibold">
                我的电路库（{collections.length} 个库 · {totals.modules} 个模块
                · {totals.versions} 个版本）
            </summary>
            <fieldset disabled={busy} className="mt-3 space-y-2">
                <label className="block text-xs">
                    当前模块库
                    <select
                        className={field}
                        value={collection?.id ?? ""}
                        onChange={(e) => chooseCollection(e.target.value)}
                    >
                        {!collections.length && (
                            <option value="">尚无模块库</option>
                        )}
                        {collections.map((c) => (
                            <option key={c.id} value={c.id}>
                                {c.name} · {collectionCounts(c.modules).modules}{" "}
                                个模块 / {c.modules.length} 个版本
                            </option>
                        ))}
                    </select>
                </label>
                {location && (
                    <p className="break-all text-xs text-muted-foreground">
                        本机模块库 · {location}
                    </p>
                )}
                {issues.map((issue) => (
                    <div
                        key={issue.collection.id}
                        className="text-xs"
                        role="alert"
                    >
                        旧库「{issue.collection.name}」迁移失败 · {issue.reason}
                        <button
                            type="button"
                            className={button}
                            onClick={() =>
                                downloadCircuitLibrary(
                                    libraryFile(issue.collection.modules, {
                                        id: issue.collection.id,
                                        name: issue.collection.name,
                                    }),
                                    issue.collection.name,
                                )
                            }
                        >
                            导出原库
                        </button>
                    </div>
                ))}
                <LibraryMerge
                    collections={collections}
                    run={run}
                    complete={(id, added) => {
                        chooseCollection(id)
                        setNotice("合并完成，新增 " + added + " 个版本")
                    }}
                />
                <details>
                    <summary className="cursor-pointer text-xs">管理库</summary>
                    <div className="mt-2 space-y-2">
                        <label className="block text-xs">
                            库名称
                            <input
                                className={field}
                                value={libraryName}
                                maxLength={100}
                                onChange={(e) => setLibraryName(e.target.value)}
                            />
                        </label>
                        <div className="flex flex-wrap gap-1">
                            <button
                                type="button"
                                className={button}
                                disabled={!libraryName.trim()}
                                onClick={() => manage("create")}
                            >
                                新建库
                            </button>
                            <button
                                type="button"
                                className={button}
                                disabled={!collection || !libraryName.trim()}
                                onClick={() => manage("rename")}
                            >
                                重命名当前库
                            </button>
                            <button
                                type="button"
                                className={button}
                                disabled={!collection}
                                onClick={() => manage("remove")}
                            >
                                删除当前库
                            </button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            每库最多 256 个版本，文件最大 4
                            MiB。库的总数取决于可用存储空间。
                        </p>
                    </div>
                </details>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className={button}
                        onClick={() => input.current?.click()}
                    >
                        导入库文件
                    </button>
                    <button
                        type="button"
                        className={button}
                        disabled={!collection}
                        onClick={() => exportFile(false)}
                    >
                        导出整个库
                    </button>
                    <a
                        className={button}
                        href={getAssetUrl(
                            "/examples/chip/read-stage.chiplib.json",
                        )}
                        download
                    >
                        下载示例库
                    </a>
                </div>
                <input
                    ref={input}
                    type="file"
                    multiple
                    aria-label="导入电路库文件"
                    accept=".chiplib.json,.json"
                    className="hidden"
                    onChange={(e) => {
                        const files = Array.from(e.target.files ?? [])
                        e.target.value = ""
                        if (files.length)
                            void perform(async () => {
                                let added = 0
                                const errors: string[] = []
                                for (const file of files) {
                                    try {
                                        if (file.size > MAX_LIBRARY_BYTES)
                                            throw new Error("超过 4 MiB")
                                        const res = await run({
                                            action: "import",
                                            filename: file.name,
                                            library: await file.text(),
                                        })
                                        if (!res) throw new Error("导入未完成")
                                        const out = JSON.parse(res)
                                        setCollectionId(out.collectionId)
                                        setActive(out.modules[0]?.id ?? "")
                                        added += out.added
                                    } catch (err) {
                                        errors.push(
                                            file.name +
                                                " · " +
                                                (err instanceof Error
                                                    ? err.message
                                                    : String(err)),
                                        )
                                    }
                                }
                                setNotice(
                                    "已导入 " +
                                        added +
                                        " 个新版本，成功 " +
                                        (files.length - errors.length) +
                                        "/" +
                                        files.length +
                                        " 个文件。" +
                                        errors.join("；"),
                                )
                            })
                    }}
                />
                {selected && (
                    <>
                        <ModuleGallery
                            label="库模块"
                            active={selected.id}
                            items={distinct.map((latest) => {
                                const m =
                                    latest.id === selected.id
                                        ? selected
                                        : latest
                                return {
                                    id: m.id,
                                    title: m.name,
                                    description: m.description,
                                    definition: m,
                                    operation: {
                                        op: "insert_library",
                                        module_id: m.id,
                                        version: m.version,
                                        bits:
                                            m.id === selected.id &&
                                            usesLibraryBits(m)
                                                ? bits
                                                : undefined,
                                    },
                                }
                            })}
                            select={(id) =>
                                setActive(
                                    libraryKey(
                                        resolveLibraryModule(entries, id),
                                    ),
                                )
                            }
                            drop={async (item, x, y) => {
                                if (item.operation.op === "insert_library")
                                    await insert({ ...item.operation, x, y })
                            }}
                        />
                        <label className="block text-xs">
                            库模块
                            <select
                                className={field}
                                value={current}
                                aria-label="库模块"
                                onChange={(e) => setActive(e.target.value)}
                            >
                                {entries.map((m) => (
                                    <option
                                        key={libraryKey(m)}
                                        value={libraryKey(m)}
                                    >
                                        {m.name} · {libraryKey(m)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <details>
                            <summary className="cursor-pointer text-xs">
                                管理当前模块版本
                            </summary>
                            {destination && (
                                <>
                                    <label className="block text-xs">
                                        添加至其他库
                                        <select
                                            className={field}
                                            value={destination.id}
                                            onChange={(e) =>
                                                setCopyTo(e.target.value)
                                            }
                                        >
                                            {others.map((c) => (
                                                <option key={c.id} value={c.id}>
                                                    {c.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <button
                                        className={button}
                                        type="button"
                                        onClick={() =>
                                            perform(async () => {
                                                const r = await run({
                                                    action: "add_module",
                                                    collection_id:
                                                        destination.id,
                                                    module_id: selected.id,
                                                    version: selected.version,
                                                })
                                                if (r)
                                                    setNotice(
                                                        JSON.parse(r).added
                                                            ? "已添加到 " +
                                                                  destination.name
                                                            : "该版本已在目标库中",
                                                    )
                                            })
                                        }
                                    >
                                        添加此版本到目标库
                                    </button>
                                </>
                            )}
                            <button
                                type="button"
                                className={button}
                                onClick={() => manage("remove", true)}
                            >
                                从当前库移除此版本
                            </button>
                        </details>
                        {selected.description && (
                            <p className="text-xs">{selected.description}</p>
                        )}
                        <p className="break-words text-xs text-muted-foreground">
                            {selected.ports
                                .map(
                                    (p) =>
                                        (p.name ?? p.key) +
                                        " (" +
                                        p.direction +
                                        ", " +
                                        (p.bits === "$bits"
                                            ? bits
                                            : (p.bits ?? 1)) +
                                        " bit)",
                                )
                                .join(" · ")}
                        </p>
                        {usesLibraryBits(selected) && (
                            <label className="block text-xs">
                                库模块位宽
                                <input
                                    className={field}
                                    type="number"
                                    min={1}
                                    max={1024}
                                    value={bits}
                                    onChange={(e) =>
                                        setBits(Number(e.target.value))
                                    }
                                />
                            </label>
                        )}
                        <div className="flex gap-2">
                            <button
                                type="button"
                                className={button}
                                onClick={() =>
                                    perform(() =>
                                        insert({
                                            op: "insert_library",
                                            module_id: selected.id,
                                            version: selected.version,
                                            bits: usesLibraryBits(selected)
                                                ? bits
                                                : undefined,
                                        }),
                                    )
                                }
                            >
                                插入库模块
                            </button>
                            <button
                                type="button"
                                className={button}
                                onClick={() => exportFile(true)}
                            >
                                导出此模块
                            </button>
                        </div>
                    </>
                )}
                <label className="block text-xs">
                    新模块名称
                    <input
                        className={field}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                </label>
                <label className="block text-xs">
                    模块用途
                    <input
                        className={field}
                        value={description}
                        placeholder="供用户和助手查找"
                        onChange={(e) => setDescription(e.target.value)}
                    />
                </label>
                <details>
                    <summary className="cursor-pointer text-xs">
                        模块标识与版本
                    </summary>
                    <label className="block text-xs">
                        模块标识
                        <input
                            className={field}
                            value={identifier}
                            placeholder="team/read-stage"
                            onChange={(e) => setIdentifier(e.target.value)}
                        />
                    </label>
                    <label className="block text-xs">
                        模块版本
                        <input
                            className={field}
                            value={version}
                            onChange={(e) => setVersion(e.target.value)}
                        />
                    </label>
                </details>
                <button
                    className={button}
                    type="button"
                    disabled={!ids.length || !name.trim()}
                    onClick={() => save()}
                >
                    将选区保存为模块
                </button>
                <button
                    className={button}
                    type="button"
                    disabled={!ids.length || !name.trim()}
                    onClick={() => save(true)}
                >
                    直接导出选区为库文件
                </button>
                {notice && (
                    <p role="status" className="text-xs">
                        {notice}
                    </p>
                )}
            </fieldset>
        </details>
    )
}
