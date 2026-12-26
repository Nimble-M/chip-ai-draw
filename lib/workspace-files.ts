import { openDB } from "idb"

export type WorkspaceFile = { name: string; token?: string; handleKey?: string }

type WritableHandle = FileSystemFileHandle & {
    requestPermission?(options: { mode: "readwrite" }): Promise<PermissionState>
}
type PickerWindow = Window & {
    showSaveFilePicker?(options: {
        suggestedName: string
        startIn?: FileSystemHandle
        types: { description: string; accept: Record<string, string[]> }[]
    }): Promise<WritableHandle>
    showOpenFilePicker?(options: {
        types: { description: string; accept: Record<string, string[]> }[]
    }): Promise<WritableHandle[]>
}
export const filePickers = () => window as PickerWindow

const files = new Map<string, WorkspaceFile>()
const handles = new Map<string, WritableHandle>()
const handleDB = async () =>
    openDB("chip-workspace-files", 1, {
        upgrade(db) {
            db.createObjectStore("handles")
        },
    })

export function currentWorkspaceFile(id: string): WorkspaceFile | undefined {
    try {
        const stored = localStorage.getItem("chip-workspace-file:" + id)
        const file = stored && JSON.parse(stored)
        if (typeof file?.name === "string") return file
    } catch {}
    return files.get(id)
}
export function rememberWorkspaceFile(
    id: string,
    file: WorkspaceFile,
    handle?: WritableHandle,
) {
    if (!id) return
    const previous = currentWorkspaceFile(id)
    if (
        handle &&
        previous?.handleKey &&
        handles.get(previous.handleKey) === handle
    )
        return
    if (handle) file = { ...file, handleKey: crypto.randomUUID() }
    files.set(id, file)
    try {
        localStorage.setItem("chip-workspace-file:" + id, JSON.stringify(file))
    } catch {}
    if (handle && file.handleKey) {
        handles.set(file.handleKey, handle)
        const key = file.handleKey
        return handleDB()
            .then(async (db) => {
                try {
                    await db.put("handles", handle, key)
                    if (previous?.handleKey) {
                        handles.delete(previous.handleKey)
                        await db.delete("handles", previous.handleKey)
                    }
                } finally {
                    db.close()
                }
            })
            .catch(() => {})
    }
}

async function browserSaveTarget(id: string, name: string, saveAs: boolean) {
    const picker = filePickers()
    if (!picker.showSaveFilePicker) return
    const key = currentWorkspaceFile(id)?.handleKey
    let handle = key ? handles.get(key) : undefined
    if (!handle && key) {
        const db = await handleDB().catch(() => null)
        if (db) {
            try {
                handle = await db.get("handles", key)
                if (handle) handles.set(key, handle)
            } finally {
                db.close()
            }
        }
    }
    if (
        handle &&
        !saveAs &&
        (!handle.requestPermission ||
            (await handle.requestPermission({ mode: "readwrite" })) ===
                "granted")
    )
        return handle
    return picker.showSaveFilePicker({
        suggestedName: name,
        ...(handle && { startIn: handle }),
        types: [
            {
                description: "draw.io",
                accept: { "application/xml": [".drawio"] },
            },
        ],
    })
}

const pendingWrites = new Map<string, Promise<WorkspaceFile | null>>()

export function writeWorkspaceDocument(
    id: string,
    name: string,
    xml: Promise<string>,
    saveAs: boolean,
) {
    const write = async () => {
        if (window.electronAPI?.saveWorkspaceFile) {
            const file = await window.electronAPI.saveWorkspaceFile(
                name,
                await xml,
                currentWorkspaceFile(id)?.token,
                saveAs,
            )
            if (file) rememberWorkspaceFile(id, file)
            return file
        }
        try {
            const [handle, contents] = await Promise.all([
                browserSaveTarget(id, name, saveAs),
                xml,
            ])
            if (!handle) throw new Error("File picker unavailable")
            const stream = await handle.createWritable()
            try {
                await stream.write(contents)
                await stream.close()
            } catch (error) {
                await stream.abort().catch(() => {})
                throw error
            }
            const file = { name: handle.name }
            await rememberWorkspaceFile(id, file, handle)
            return file
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError")
                return null
            throw error
        }
    }
    const previous = pendingWrites.get(id)
    const result = previous ? previous.catch(() => null).then(write) : write()
    // The snapshot may reject while an earlier save dialog is still open.
    void xml.catch(() => {})
    pendingWrites.set(id, result)
    return result.finally(() => {
        if (pendingWrites.get(id) === result) pendingWrites.delete(id)
    })
}
