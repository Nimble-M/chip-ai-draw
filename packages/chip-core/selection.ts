/** Semantic selection data survives hidden labels and draw.io copy/paste ids. */
export interface ChipSelectionData {
    arrayId?: string
    siteKey?: string
    element?: string
    signal?: string
    role?: string
    deviceId?: string
    moduleId?: string
    libraryId?: string
    libraryVersion?: string
    pinKey?: string
    nodeKind?: string
}
interface NativeChipCell {
    id?: string
    value?: { getAttribute?: (key: string) => string | null } | string
}
const fields = [
    "arrayId",
    "siteKey",
    "element",
    "signal",
    "role",
    "nodeKind",
    "deviceId",
    "moduleId",
    "pinKey",
    "libraryId",
    "libraryVersion",
] as const
export function parseChipSelection(
    value: unknown,
): ChipSelectionData | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return undefined
    const output: ChipSelectionData = {}
    for (const key of fields) {
        const given = (value as Record<string, unknown>)[key]
        if (typeof given === "string" && given)
            output[key] = given.replace(/[\r\n"]/g, " ").slice(0, 160)
    }
    return Object.keys(output).length ? output : undefined
}
export function readNativeChipSelection(
    native: NativeChipCell,
    parentOf: (cell: NativeChipCell) => NativeChipCell | null,
): ChipSelectionData | undefined {
    const attr = (cell: NativeChipCell, name: string) =>
        typeof cell.value === "object"
            ? (cell.value?.getAttribute?.(name) ?? undefined)
            : undefined
    const output: ChipSelectionData = {
        siteKey: attr(native, "chipKey"),
        element: attr(native, "chipElement"),
        signal: attr(native, "chipSignal"),
        role: attr(native, "chipRole"),
        nodeKind: attr(native, "chipNodeKind"),
        pinKey: attr(native, "chipPin"),
    }
    const seen = new Set<NativeChipCell>()
    let current: NativeChipCell | null = native
    while (current && !seen.has(current)) {
        if (attr(current, "chipKind") === "device") output.deviceId = current.id
        if (attr(current, "chipKind") === "module") {
            output.moduleId ??= current.id
            if (!output.libraryId) {
                output.libraryId = attr(current, "chipLibraryId")
                output.libraryVersion = attr(current, "chipLibraryVersion")
            }
        }
        if (attr(current, "chipKind") === "array") {
            output.arrayId = current.id
            break
        }
        seen.add(current)
        current = parentOf(current)
    }
    return parseChipSelection(output)
}
export function chipSelectionText(value: unknown) {
    const data = parseChipSelection(value)
    return data ? ` [chip ${JSON.stringify(data)}]` : ""
}
