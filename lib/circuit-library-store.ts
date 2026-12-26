import { type DBSchema, openDB } from "idb"
import {
    allModules,
    editCollections,
    favorites,
    migrateCollections,
} from "@/packages/chip-core/library-collections.ts"
import {
    type CircuitLibraryStore,
    type CollectionEdit,
    encodeLibrary,
    type LibraryFile,
    type LibraryModule,
    type ModuleCollection,
} from "@/packages/chip-core/library-format.ts"

interface LibraryDB extends DBSchema {
    modules: { key: string; value: LibraryModule }
    migrated: { key: string; value: boolean }
    collections: { key: string; value: ModuleCollection }
}
const db = () =>
    openDB<LibraryDB>("chip-ai-draw-circuit-library", 3, {
        upgrade(conn, old, _, tx) {
            conn.createObjectStore("migrated")
            if (old >= 2) return
            const collections = conn.createObjectStore("collections", {
                keyPath: "id",
            })
            if (old === 0) {
                void collections.put({ ...favorites, modules: [] })
                return
            }
            const legacy = tx.objectStore("modules")
            void legacy
                .getAll()
                .then(async (modules) => {
                    for (const c of migrateCollections(modules))
                        await collections.put(c)
                    await legacy.clear()
                })
                .catch(() => tx.abort())
        },
    })
export const libraryEvent = "chip-circuit-library-change"
async function browserCollections() {
    const conn = await db()
    try {
        return await conn.getAll("collections")
    } finally {
        conn.close()
    }
}
async function browserChange(edit: CollectionEdit) {
    const conn = await db()
    try {
        const tx = conn.transaction("collections", "readwrite")
        const before = await tx.store.getAll()
        const result = editCollections(before, edit)
        if (result.collections === before) return 0
        const id = edit.action === "remove" ? edit.id : edit.collection.id
        const updated = result.collections.find((c) => c.id === id)
        if (updated) await tx.store.put(updated)
        else await tx.store.delete(id)
        await tx.done
        notify()
        return result.added
    } finally {
        conn.close()
    }
}
function notify() {
    window.dispatchEvent(new Event(libraryEvent))
    if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel(libraryEvent)
        ch.postMessage("changed")
        ch.close()
    }
}
const native = () =>
    typeof window === "undefined" ? undefined : window.electronAPI?.localLibrary
export type MigrationIssue = { collection: ModuleCollection; reason: string }
let migration: Promise<MigrationIssue[]> | undefined
export function initializeLocalLibrary() {
    const local = native()
    if (!local) return Promise.resolve<MigrationIssue[]>([])
    const migrate = async () => {
        const issues: MigrationIssue[] = []
        const dbConn = await db()
        try {
            const { directory } = await local.info()
            for (const c of await dbConn.getAll("collections")) {
                const key = JSON.stringify([directory, c.id])
                if (directory && (await dbConn.get("migrated", key))) continue
                try {
                    const renamedFavorites =
                        c.id === favorites.id && c.name !== favorites.name
                    if (
                        c.modules.length ||
                        c.id !== favorites.id ||
                        renamedFavorites
                    )
                        await local.change({
                            action: "install",
                            collection: { id: c.id, name: c.name },
                            modules: c.modules,
                        })
                    if (renamedFavorites)
                        await local.change({
                            action: "rename",
                            collection: { id: c.id, name: c.name },
                            expectedName: favorites.name,
                        })
                    if (directory) await dbConn.put("migrated", true, key)
                } catch (err) {
                    issues.push({
                        collection: c,
                        reason:
                            err instanceof Error ? err.message : String(err),
                    })
                }
            }
        } finally {
            dbConn.close()
        }
        return issues
    }
    migration ??= (async () =>
        await (navigator.locks
            ? navigator.locks.request("chip-local-library-migration", migrate)
            : migrate()))().catch((err) => {
        migration = undefined
        throw err
    })
    return migration
}
async function collections() {
    const local = native()
    if (!local) return browserCollections()
    await initializeLocalLibrary().catch(() => undefined)
    return local.collections()
}
async function change(edit: CollectionEdit) {
    const local = native()
    if (!local) return browserChange(edit)
    await initializeLocalLibrary().catch(() => undefined)
    const count = await local.change(edit)
    notify()
    return count
}
export const browserCircuitLibrary = {
    collections,
    change,
    async list() {
        return allModules(await collections())
    },
    add(modules: LibraryModule[]) {
        return change({ action: "install", collection: favorites, modules })
    },
} satisfies CircuitLibraryStore
export function downloadCircuitLibrary(library: LibraryFile, filename: string) {
    const url = URL.createObjectURL(
        new Blob([encodeLibrary(library, true)], { type: "application/json" }),
    )
    const a = document.createElement("a")
    a.href = url
    a.download = filename.replace(/[\\/:*?"<>|]/g, "-") + ".chiplib.json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}
