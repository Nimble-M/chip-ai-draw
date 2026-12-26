import { type DBSchema, openDB } from "idb"

interface Draft {
    id: string
    text: string
    updated: number
}
interface DraftDatabase extends DBSchema {
    drafts: { key: string; value: Draft }
}
const store = "drafts"
const database = () =>
    openDB<DraftDatabase>("chip-ai-draw-drafts", 1, {
        upgrade(db) {
            db.createObjectStore(store, { keyPath: "id" })
        },
    })

// All draft operations use the same queue so an old write cannot land
// after a send, a session change or a deletion. Recover on storage errors.
let queue: Promise<unknown> = Promise.resolve()
function ordered<T>(
    work: (db: Awaited<ReturnType<typeof database>>) => Promise<T>,
): Promise<T> {
    const task = queue.then(async () => {
        const db = await database()
        try {
            return await work(db)
        } finally {
            db.close()
        }
    })
    queue = task.catch(() => {})
    return task
}

export function readDraft(id: string) {
    return ordered(async (db) => (await db.get(store, id))?.text)
}
export function saveDraft(id: string, text: string, previous?: string) {
    return ordered(async (db) => {
        const tx = db.transaction(store, "readwrite")
        const changed = text
            ? tx.store.put({ id, text, updated: Date.now() })
            : tx.store.delete(id)
        await Promise.all([
            changed,
            previous && previous !== id ? tx.store.delete(previous) : undefined,
            tx.done,
        ])
    })
}
export function listLooseDrafts(current: string) {
    return ordered(async (db) => {
        const drafts = []
        let cursor = await db.transaction(store).store.openCursor()
        while (cursor) {
            if (cursor.key.startsWith("new/") && cursor.key !== current) {
                const { id, text, updated } = cursor.value
                drafts.push({ id, updated, preview: text.slice(0, 80) })
            }
            cursor = await cursor.continue()
        }
        return drafts.sort((a, b) => b.updated - a.updated)
    })
}
