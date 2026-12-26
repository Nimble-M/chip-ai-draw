import { randomUUID } from "node:crypto"
import {
    link,
    mkdir,
    readdir,
    readFile,
    stat,
    unlink,
    writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import {
    allModules,
    editCollections,
    favorites,
    migrateCollections,
} from "./library-collections.ts"
import {
    collectionEditSchema,
    encodeLibrary,
    type LibraryModule,
    libraryFile,
    MAX_LIBRARY_BYTES,
    type ModuleCollection,
    parseLibrary,
} from "./library-format.ts"
import { localLibraryDirectory } from "./node-library-path.ts"
import { requiredValue } from "./required.ts"

export async function writeNewFile(path: string, content: string) {
    await mkdir(dirname(path), { recursive: true })
    const temp = join(dirname(path), ".chip-" + randomUUID() + ".tmp")
    try {
        await writeFile(temp, content, { flag: "wx" })
        await link(temp, path)
    } finally {
        await unlink(temp).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "ENOENT") throw e
        })
    }
}
export async function readLibraryFile(path: string) {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_LIBRARY_BYTES)
        throw new Error(
            "Expected a regular .chiplib.json file of at most 4 MiB.",
        )
    return readFile(path, "utf8")
}
export function createLocalLibraryStore(dir = localLibraryDirectory()) {
    let memory = migrateCollections([])
    let seen = 0,
        cached = memory,
        hasNamedRecord = false
    async function records() {
        if (!dir) return []
        try {
            return (await readdir(dir))
                .filter((n) => /^\d{10}\.json$/.test(n))
                .sort()
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ENOENT") return []
            throw e
        }
    }
    async function revision() {
        return (await records()).at(-1) ?? (dir ? "0" : String(seen))
    }
    async function snapshot() {
        if (!dir) return { collections: memory, sequence: 0 }
        const names = await records()
        const sequence = Number(names.at(-1)?.slice(0, 10) ?? 0)
        if (sequence === seen) return { collections: cached, sequence }
        const start = sequence > seen && hasNamedRecord ? seen : 0
        const legacy: LibraryModule[] = []
        let state: ModuleCollection[] | undefined = start ? cached : undefined
        for (const name of names.filter(
            (n) => Number(n.slice(0, 10)) > start,
        )) {
            const raw = await readLibraryFile(join(dir, name))
            const json = JSON.parse(raw)
            if (json.formatVersion === 1 && !state) {
                legacy.push(...parseLibrary(raw).modules)
                continue
            }
            state ??= migrateCollections(legacy)
            if (json.transaction)
                state = editCollections(state, json.transaction).collections
            else {
                const file = parseLibrary(raw)
                state = editCollections(state, {
                    action: "install",
                    collection:
                        file.formatVersion === 2 ? file.collection : favorites,
                    modules: file.modules,
                }).collections
            }
        }
        const collections = state ?? migrateCollections(legacy)
        if (seen <= sequence) {
            hasNamedRecord = state !== undefined
            cached = collections
            seen = sequence
        }
        return { collections, sequence }
    }
    async function change(input: unknown) {
        const edit = collectionEditSchema.parse(input)

        if (!dir) {
            const result = editCollections(memory, edit)
            if (result.collections !== memory) seen++
            memory = result.collections
            return result.added
        }
        for (;;) {
            const { collections, sequence } = await snapshot()
            const result = editCollections(collections, edit)
            if (result.collections === collections) return 0
            let content: string
            if (edit.action === "install" || edit.action === "merge") {
                const collection = requiredValue(
                    result.collections.find((c) => c.id === edit.collection.id),
                    "matching item",
                )
                const added = collection.modules.slice(
                    collection.modules.length - result.added,
                )
                content = encodeLibrary(
                    libraryFile(added, {
                        id: collection.id,
                        name: collection.name,
                    }),
                )
            } else content = JSON.stringify({ transaction: edit })
            try {
                await writeNewFile(
                    join(dir, String(sequence + 1).padStart(10, "0") + ".json"),
                    content,
                )
                return result.added
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
            }
        }
    }
    return {
        revision,
        directory: dir,
        async list() {
            return allModules((await snapshot()).collections)
        },
        async collections() {
            return (await snapshot()).collections
        },
        change,
        add(modules: LibraryModule[]) {
            return change({ action: "install", collection: favorites, modules })
        },
    }
}
