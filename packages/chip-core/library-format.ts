import { z } from "zod"
import { configFields, sideSchema } from "./circuit-schema.ts"

export const LIBRARY_FORMAT = "chip-ai-draw/circuit-library"
export const MAX_LIBRARY_BYTES = 4 * 1024 * 1024
export const moduleIdSchema = z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,95}$/)
export const versionSchema = z
    .string()
    .regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/)
const key = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,79}$/)
const pinKey = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,95}$/)
const text = z.string().max(128)
const coord = z.number().finite().min(-1e7).max(1e7)
const extent = z.number().positive().max(1e6)
const bits = z.number().int().min(1).max(1024)
const width = z.union([bits, z.literal("$bits")])
const point = z.strictObject({ x: coord, y: coord })
const port = z.strictObject({
    key: pinKey,
    name: text.optional(),
    direction: z.enum(["in", "out", "inout"]),
    role: z
        .enum(["data", "clock", "reset", "set", "enable", "select", "junction"])
        .optional(),
    bits: width.optional(),
    side: sideSchema.optional(),
    position: z.number().min(0).max(1).optional(),
})
const color = z.string().regex(/^(?:#[\da-fA-F]{3,8}|none|[a-zA-Z]{1,24})$/)
const appearance = z.strictObject({
    fillColor: color.optional(),
    strokeColor: color.optional(),
    fontColor: color.optional(),
    strokeWidth: z
        .string()
        .regex(/^\d{1,2}(\.\d{1,2})?$/)
        .optional(),
    dashed: z.enum(["0", "1"]).optional(),
})
const shape = {
    key,
    parent: key.optional(),
    label: text.optional(),
    x: coord.optional(),
    y: coord.optional(),
    width: extent.optional(),
    height: extent.optional(),
    showPinNames: z.boolean().optional(),
    appearance: appearance.optional(),
}
const device = z.strictObject({
    ...shape,
    name: text.optional(),
    config: configFields
        .required({ type: true })
        .extend({ bits: width.optional() })
        .strict(),
    rotation: z.number().min(-360).max(360).optional(),
    mirrorX: z.boolean().optional(),
    mirrorY: z.boolean().optional(),
    pins: z
        .array(
            port.pick({
                key: true,
                name: true,
                bits: true,
                side: true,
                position: true,
            }),
        )
        .max(64)
        .optional(),
})
const group = z.strictObject({
    ...shape,
    bits: width.optional(),
    ports: z.array(port).max(128),
    template: text.optional(),
    frame: z.boolean().optional(),
    libraryId: moduleIdSchema.optional(),
    libraryVersion: versionSchema.optional(),
    parameterized: z.boolean().optional(),
})
const endpoint = z
    .string()
    .max(186)
    .regex(/^(?:self|[A-Za-z_][A-Za-z0-9_-]*)\.[A-Za-z0-9_][A-Za-z0-9_-]*$/)
const wire = z.strictObject({
    from: endpoint,
    to: endpoint,
    label: text.optional(),
    points: z.array(point).max(128).optional(),
    appearance: appearance.optional(),
})
export const libraryModuleSchema = z.strictObject({
    id: moduleIdSchema,
    version: versionSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().max(1000).default(""),
    defaultBits: bits.default(1),
    width: extent.optional(),
    height: extent.optional(),
    drawing: z.string().min(1).max(MAX_LIBRARY_BYTES).optional(),
    ports: z.array(port).max(128),
    groups: z.array(group).max(256).default([]),
    devices: z.array(device).max(1024),
    wires: z.array(wire).max(4096),
})
export const collectionSchema = z.strictObject({
    id: moduleIdSchema,
    name: z.string().trim().min(1).max(100),
})
export type CollectionInfo = z.infer<typeof collectionSchema>
export const MAX_LIBRARY_VERSIONS = 256
const legacyFileSchema = z.strictObject({
    $schema: z.string().max(512).optional(),
    format: z.literal(LIBRARY_FORMAT),
    formatVersion: z.literal(1),
    modules: z.array(libraryModuleSchema).min(1).max(256),
})
const namedFileSchema = legacyFileSchema.extend({
    formatVersion: z.literal(2),
    collection: collectionSchema,
    modules: z.array(libraryModuleSchema).max(MAX_LIBRARY_VERSIONS),
})
export const libraryFileSchema = z.discriminatedUnion("formatVersion", [
    legacyFileSchema,
    namedFileSchema,
])
export type LibraryModule = z.infer<typeof libraryModuleSchema>
export type LibraryFile = z.infer<typeof libraryFileSchema>
export type LibraryPort = LibraryModule["ports"][number]
export const libraryKey = (m: Pick<LibraryModule, "id" | "version">) =>
    m.id + "@" + m.version
export function libraryFile(
    modules: LibraryModule[],
    collection?: CollectionInfo,
): LibraryFile {
    if (!collection && modules.some((m) => m.drawing))
        collection = { id: modules[0].id, name: modules[0].name }
    if (collection)
        return { format: LIBRARY_FORMAT, formatVersion: 2, collection, modules }
    return { format: LIBRARY_FORMAT, formatVersion: 1, modules }
}
export function encodeLibrary(file: LibraryFile, pretty = false) {
    const content = JSON.stringify(file, null, pretty ? 2 : undefined)
    if (new TextEncoder().encode(content).byteLength <= MAX_LIBRARY_BYTES)
        return content
    if (pretty) return encodeLibrary(file)
    throw new Error("电路库文件超过 4 MiB，请按模块分别导出。")
}
export function parseLibrary(text: string) {
    if (new TextEncoder().encode(text).byteLength > MAX_LIBRARY_BYTES)
        throw new Error("电路库文件超过 4 MiB，请分库导出。")
    const file = libraryFileSchema.parse(JSON.parse(text))
    const ids = new Set<string>()
    for (const m of file.modules) {
        const id = libraryKey(m)
        if (ids.has(id)) throw new Error("库文件中模块版本重复 · " + id)
        ids.add(id)
    }
    return file
}
export function resolveLibraryModule(
    modules: LibraryModule[],
    id: string,
    version?: string,
) {
    const matches = modules
        .filter((m) => m.id === id && (!version || m.version === version))
        .sort((a, b) => {
            const x = a.version.split(".").map(Number),
                y = b.version.split(".").map(Number)
            return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]
        })
    if (!matches[0])
        throw new Error(
            "未安装模块 · " +
                id +
                (version ? "@" + version : "") +
                "。请先用 get_chip_catalog 查找，或导入 .chiplib.json。",
        )
    return matches[0]
}
export interface CircuitLibraryStore {
    list(): Promise<LibraryModule[]>
    add(modules: LibraryModule[]): Promise<number>
    collections?(): Promise<ModuleCollection[]>
    change?(edit: CollectionEdit): Promise<number>
}
export type ModuleCollection = CollectionInfo & { modules: LibraryModule[] }
export const collectionEditSchema = z.discriminatedUnion("action", [
    z.strictObject({
        action: z.literal("install"),
        collection: collectionSchema,
        modules: z.array(libraryModuleSchema).max(MAX_LIBRARY_VERSIONS),
        requireExisting: z.boolean().optional(),
    }),
    z.strictObject({
        action: z.literal("merge"),
        collection: collectionSchema,
        sources: z.array(moduleIdSchema).min(1).max(256),
        requireExisting: z.boolean().optional(),
    }),
    z.strictObject({
        action: z.literal("create"),
        collection: collectionSchema,
    }),
    z.strictObject({
        action: z.literal("rename"),
        expectedName: collectionSchema.shape.name.optional(),
        collection: collectionSchema,
    }),
    z.strictObject({
        action: z.literal("remove"),
        id: moduleIdSchema,
        key: z.string().max(125).optional(),
    }),
])
export type CollectionEdit = z.infer<typeof collectionEditSchema>
export function newLibraryModules(
    existing: LibraryModule[],
    incoming: LibraryModule[],
) {
    const known = new Map(existing.map((m) => [libraryKey(m), m]))
    return incoming.filter((m) => {
        const other = known.get(libraryKey(m))
        if (!other) {
            known.set(libraryKey(m), m)
            return true
        }
        if (
            JSON.stringify(libraryModuleSchema.parse(other)) !==
            JSON.stringify(libraryModuleSchema.parse(m))
        )
            throw new Error(
                "该模块已有不同内容，请提高版本号 · " + libraryKey(m),
            )
        return false
    })
}
export function usesLibraryBits(m: LibraryModule) {
    return [
        ...m.ports,
        ...m.groups,
        ...m.groups.flatMap((g) => g.ports),
        ...m.devices.map((d) => d.config),
        ...m.devices.flatMap((d) => d.pins ?? []),
    ].some((p) => p.bits === "$bits")
}
