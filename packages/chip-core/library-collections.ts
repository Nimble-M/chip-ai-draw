import {
    type CollectionEdit,
    type CollectionInfo,
    collectionSchema,
    encodeLibrary,
    type LibraryModule,
    libraryFile,
    libraryKey,
    libraryModuleSchema,
    MAX_LIBRARY_VERSIONS,
    type ModuleCollection,
    newLibraryModules,
} from "./library-format.ts"

export const favorites: CollectionInfo = {
    id: "local/favorites",
    name: "我的收藏",
}

export function allModules(collections: ModuleCollection[]) {
    return [
        ...new Map(
            collections.flatMap((c) =>
                c.modules.map((m) => [libraryKey(m), m] as const),
            ),
        ).values(),
    ]
}

export function collectionCounts(modules: LibraryModule[]) {
    return {
        modules: new Set(modules.map((m) => m.id)).size,
        versions: modules.length,
    }
}

export function legacyCollection(filename: string): CollectionInfo {
    const name =
        filename
            .split(/[\\/]/)
            .at(-1)
            ?.replace(/(?:\.chiplib)?\.json$/i, "")
            .trim()
            .slice(0, 100) || "导入的库"
    let hash = 2166136261
    for (const ch of name)
        hash = Math.imul(hash ^ (ch.codePointAt(0) ?? 0), 16777619)
    return { id: "import/" + (hash >>> 0).toString(36), name }
}

// The old store had no capacity limit. Partition it into portable collections on upgrade.
export function migrateCollections(
    modules: LibraryModule[],
): ModuleCollection[] {
    const collections: ModuleCollection[] = []
    let batch: LibraryModule[] = [],
        bytes = 256
    const flush = () => {
        const n = collections.length + 1
        collections.push({
            ...(n === 1
                ? favorites
                : {
                      id: favorites.id + "-" + n,
                      name: favorites.name + " " + n,
                  }),
            modules: batch,
        })
        batch = []
        bytes = 256
    }
    for (const record of modules) {
        const m = libraryModuleSchema.parse(record)
        const size = new TextEncoder().encode(JSON.stringify(m)).length + 1
        if (
            batch.length &&
            (batch.length === MAX_LIBRARY_VERSIONS ||
                bytes + size > 4 * 1024 * 1024)
        )
            flush()
        batch.push(m)
        bytes += size
    }
    if (batch.length || !collections.length) flush()
    return collections
}

export function editCollections(
    state: ModuleCollection[],
    edit: CollectionEdit,
): { collections: ModuleCollection[]; added: number } {
    const id =
        edit.action === "remove"
            ? edit.id
            : collectionSchema.parse(edit.collection).id
    const current = state.find((c) => c.id === id)
    let next: ModuleCollection | undefined
    let added = 0
    if (edit.action === "merge") {
        const modules: LibraryModule[] = []
        for (const source of new Set(edit.sources)) {
            const found = state.find((c) => c.id === source)
            if (!found) throw new Error("源库已删除 · " + source)
            modules.push(...found.modules)
        }
        return editCollections(state, {
            action: "install",
            collection: edit.collection,
            modules,
            requireExisting: edit.requireExisting,
        })
    }
    if (edit.action === "install") {
        if (edit.requireExisting && !current)
            throw new Error("目标库已删除，请重新选择库")
        newLibraryModules(allModules(state), edit.modules)
        const incoming = newLibraryModules(current?.modules ?? [], edit.modules)
        if (current && !incoming.length) return { collections: state, added }
        next = {
            ...(current ?? edit.collection),
            modules: [...(current?.modules ?? []), ...incoming],
        }
        added = incoming.length
    } else if (edit.action === "create") {
        if (current) throw new Error("库标识已存在 · " + id)
        next = { ...edit.collection, modules: [] }
    } else {
        if (!current) throw new Error("找不到库 · " + id)
        if (edit.action === "rename") {
            if (
                edit.expectedName !== undefined &&
                current.name !== edit.expectedName
            )
                return { collections: state, added: 0 }
            next = { ...current, name: edit.collection.name }
        }
        if (edit.action === "remove" && edit.key) {
            next = {
                ...current,
                modules: current.modules.filter(
                    (m) => libraryKey(m) !== edit.key,
                ),
            }
            if (next.modules.length === current.modules.length)
                throw new Error("此库中没有该版本")
        }
    }
    if (next) {
        if (next.modules.length > MAX_LIBRARY_VERSIONS)
            throw new Error("每个库最多容纳 256 个版本，请新建一个库。")
        encodeLibrary(libraryFile(next.modules, { id, name: next.name }))
    }
    const collections = state.flatMap((c) =>
        c.id !== id ? [c] : next ? [next] : [],
    )
    if (!current && next) collections.push(next)
    return { collections, added }
}
