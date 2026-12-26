import { documentCheckpoint, isSameDocument } from "@/lib/diagram-diff"
import { BLANK_MXFILE } from "@/packages/mcp-server/src/pages.ts"

let activeId = ""
let last: { id: string; xml: string } | undefined
const saved = new Map<string, string>()
export function setFileDocumentId(id: string) {
    activeId = id
}
export function fileDocumentId() {
    return activeId
}
export function markFileSaved(xml: string, id = activeId) {
    if (!id) return
    last = { id, xml }
    const stamp = documentCheckpoint(xml)
    saved.set(id, stamp)
    try {
        localStorage.setItem("chip-file-saved:" + id, stamp)
    } catch {}
}
export function hasUnsavedFile(xml: string) {
    if (!xml) return false
    if (last?.id === activeId)
        return last.xml !== xml && !isSameDocument(last.xml, xml)
    let base = saved.get(activeId)
    if (!base) {
        try {
            base =
                localStorage.getItem("chip-file-saved:" + activeId) ?? undefined
        } catch {}
    }
    return base
        ? base !== documentCheckpoint(xml)
        : !isSameDocument(BLANK_MXFILE, xml)
}
