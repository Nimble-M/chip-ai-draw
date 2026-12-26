import { z } from "zod"

export const deviceTypes = [
    "AND",
    "OR",
    "NOT",
    "NAND",
    "NOR",
    "XOR",
    "XNOR",
    "BUF",
    "MUX",
    "DFF",
    "REGISTER",
    "BLOCK",
    "JUNCTION",
] as const
export type DeviceType = (typeof deviceTypes)[number]
export const moduleCatalog = {
    "row-decoder-2to4": "行地址预译码 · 两位地址产生四路独热行选，固定单比特。",
    "column-select-4to1": "列数据选择 · 两级 2:1 MUX 选择四路数据总线之一。",
    "masked-write-lane": "掩码写入位片 · MASK 为高时保持，WE 和时钟控制写入。",
    "read-pipeline": "读数据流水线 · 两级 DFF 依次寄存一次读出数据。",
    "byte-parity": "字节奇偶校验 · 八路单比特输入经平衡 XOR 树产生偶校验位。",
    "command-gate":
        "命令片选门控 · 低有效片选配合 VALID 对 ACT、READ、WRITE 门控。",
    "half-adder":
        "半加器 · XOR、AND，输入 A/B，输出 SUM/CARRY；多位时各位独立。",
    "full-adder":
        "全加器 · 两级 XOR、两级 AND 和 OR，含 CIN/COUT；多位时各位独立。",
    "enabled-register":
        "带使能寄存器 · MUX 与 DFF，Q 反馈到 MUX，EN 选择保持或装入 D，CLK 为上升沿。",
} as const
export type ModuleType = keyof typeof moduleCatalog
const moduleType = z.enum(
    Object.keys(moduleCatalog) as [ModuleType, ...ModuleType[]],
)
export function fixedModuleBits(type: ModuleType) {
    return ["row-decoder-2to4", "byte-parity", "command-gate"].includes(type)
}
export function defaultModuleBits(type: ModuleType) {
    return [
        "enabled-register",
        "column-select-4to1",
        "masked-write-lane",
        "read-pipeline",
    ].includes(type)
        ? 8
        : 1
}
const id = z.string().min(1).max(250)
const name = z.string().max(100)
const coord = z.number().finite().min(-1e7).max(1e7)
const bits = z.number().int().min(1).max(1024)
export const configFields = z.strictObject({
    type: z.enum(deviceTypes).optional(),
    inputs: z.number().int().min(0).max(32).optional(),
    outputs: z.number().int().min(0).max(32).optional(),
    bits: bits.optional(),
    reset: z.boolean().optional(),
    set: z.boolean().optional(),
    enable: z.boolean().optional(),
    invertedOutput: z.boolean().optional(),
})
export type DevicePatch = z.infer<typeof configFields>
export const sideSchema = z.enum(["left", "right", "top", "bottom"])
export type Side = z.infer<typeof sideSchema>
const pinEdit = z.strictObject({
    key: id.describe(
        "Stable pin key on this instance from inspect_circuit, e.g. in1, d, clk.",
    ),
    name: name.optional(),
    bits: bits
        .optional()
        .describe("Individual width on BLOCK and module boundary pins."),
    side: sideSchema.optional(),
    position: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Fraction along the chosen BLOCK or module side."),
})
export type PinEdit = z.infer<typeof pinEdit>
const placement = { x: coord.optional(), y: coord.optional() }
const instance = {
    showPinNames: z
        .boolean()
        .optional()
        .describe(
            "Show port labels on the drawing. New symbols default to hidden. Pin identities and names are always retained.",
        ),
    name: name.optional().describe("Functional device name"),
    label: name.optional().describe("Visible instance label"),
    ...placement,
    width: z.number().min(12).max(10000).optional(),
    height: z.number().min(12).max(10000).optional(),
    rotation: z.number().min(-360).max(360).optional(),
    mirrorX: z.boolean().optional(),
    mirrorY: z.boolean().optional(),
    pins: z.array(pinEdit).max(64).optional(),
}
const alias = z
    .string()
    .regex(/^@[a-zA-Z][\w-]{0,39}$/)
    .optional()
const ref = z.union([id, z.strictObject({ device: id, pin: id })])
const wireFields = {
    label: name.optional(),
    points: z
        .array(z.strictObject({ x: coord, y: coord }))
        .max(128)
        .optional()
        .describe(
            "Manual bends in the edge parent's coordinates; [] restores autorouting.",
        ),
}
const operation = z.discriminatedUnion("op", [
    z.strictObject({
        op: z.literal("create"),
        config: configFields.required({ type: true }),
        numbered: z
            .boolean()
            .optional()
            .describe(
                "Append the next free numeric suffix to the label. Implicit labels default to numbered.",
            ),
        ...instance,
        parent: id.optional(),
        as: alias,
    }),
    z.strictObject({
        op: z.literal("configure"),
        id,
        config: configFields.optional(),
        ...instance,
    }),
    z.strictObject({
        op: z.literal("connect"),
        source: ref,
        target: ref,
        ...wireFields,
        as: alias,
    }),
    z.strictObject({
        op: z.literal("wire"),
        id,
        source: ref.optional(),
        target: ref.optional(),
        ...wireFields,
    }),
    z.strictObject({ op: z.literal("delete_wire"), id }),
    z.strictObject({
        op: z.literal("insert_module"),
        template: moduleType,
        frame: z
            .boolean()
            .optional()
            .describe("Paint a module boundary. Off by default."),
        showPinNames: z.boolean().optional(),
        numbered: z.boolean().optional(),
        bits: bits.optional(),
        label: name.optional(),
        ...placement,
        as: alias,
    }),
    z.strictObject({
        op: z.literal("insert_library"),
        module_id: id.describe("Installed module id from get_chip_catalog."),
        version: name.optional(),
        bits: bits.optional(),
        label: name.optional(),
        numbered: z.boolean().optional(),
        frame: z.boolean().optional(),
        showPinNames: z.boolean().optional(),
        ...placement,
        as: alias,
    }),
    z.strictObject({
        op: z.literal("configure_module"),
        frame: z.boolean().optional(),
        showPinNames: z
            .boolean()
            .optional()
            .describe(
                "Set visibility on the boundary and current internal devices.",
            ),
        id,
        bits: bits.optional(),
        label: name.optional(),
        pins: z.array(pinEdit).max(64).optional(),
    }),
    z.strictObject({
        op: z.literal("layout"),
        mode: z.enum([
            "flow",
            "align-x",
            "align-y",
            "distribute-x",
            "distribute-y",
        ]),
        ids: z.array(id).min(1).max(1000).optional(),
        module: id.optional(),
    }),
    z.strictObject({
        op: z.literal("duplicate"),
        ids: z.array(id).min(1).max(1000),
        dx: coord.optional(),
        dy: coord.optional(),
    }),
])
export type CircuitOperation = z.infer<typeof operation>
const placementLink = z.strictObject({
    from: z.number().int().min(1).max(64),
    output_pin: id,
    to: z.number().int().min(1).max(64),
    input_pin: id,
})
export type PlacementLink = z.infer<typeof placementLink>
export const circuitTools = {
    place_circuit_module: {
        description:
            "Place an existing library or built-in circuit module directly on the current page. Use get_chip_catalog for module_id, version and port keys. count places independent copies. Use chain only for a pure linear cascade. For data fanout, taps or branches (旁路、扇出) use data_paths, a list of paths of instance numbers; it resolves the unique data input/output and ignores clock and enable. Explicit links are for named ports when several data ports exist. All links are committed atomically. Returns actual instances, pins, connections and revision. Works on a blank canvas without creating a page.",
        inputSchema: z.object({
            module_id: id,
            source: z.enum(["library", "builtin"]).optional(),
            version: name.optional(),
            bits: bits.optional(),
            count: z.number().int().min(1).max(64).default(1),
            chain: z
                .strictObject({ output_pin: id, input_pin: id })
                .optional()
                .describe(
                    "Pure linear cascade only. Omit when links is supplied.",
                ),
            data_paths: z
                .array(z.array(z.number().int().min(1).max(64)).min(2).max(64))
                .min(1)
                .max(64)
                .optional()
                .describe(
                    "Data wiring in one call: each path lists 1-based instance numbers in signal direction, e.g. [[1,2],[1,3]] is a fork. Paths may share a trunk. Use only this wiring field for a data branch.",
                ),
            links: z
                .array(placementLink)
                .min(1)
                .max(128)
                .optional()
                .describe(
                    "For branches, fanout or non-linear wiring: all links between new instances, by 1-based index. One source may feed several different inputs.",
                ),
            label: name.optional(),
            frame: z.boolean().optional(),
            showPinNames: z.boolean().optional(),
            expected_revision: z
                .string()
                .optional()
                .describe(
                    "Optional. Omit for fresh placement. For guarded edits copy the exact revision from inspection.",
                ),
        }),
    },
    inspect_circuit: {
        description:
            "Read native devices, pin IDs/keys/roles/widths, modules, wire endpoints, connected nets (ports/wires/drivers), warnings and page revision. Optional id filters an instance and its incident wires. catalog=true includes allowed device parameters and editable module templates.",
        inputSchema: z.object({
            id: id.optional(),
            catalog: z.boolean().optional(),
            view: z
                .enum(["full", "summary", "connections"])
                .optional()
                .describe(
                    "Use connections to check actual module-to-module wiring and warnings after composition. Use summary for a paged list of objects or id for detailed pins and incident wires.",
                ),
            offset: z.number().int().min(0).optional(),
        }),
    },
    edit_circuit: {
        description:
            'Apply an ordered atomic batch in one undo step. Inspect existing IDs and pass expected_revision. Example operations: [{"op":"create","as":"@a","config":{"type":"AND"}},{"op":"create","as":"@b","config":{"type":"NOT"}},{"op":"connect","source":{"device":"@a","pin":"out1"},"target":{"device":"@b","pin":"in1"}}]. Rewire/delete wires explicitly before removing a connected pin. configure_module patches inherited widths in place. Layout needs ids OR module.',
        inputSchema: z.object({
            operations: z
                .array(operation)
                .min(1)
                .max(256)
                .describe(
                    "One to 256 ordered atomic operations. Use aliases for new instances within this batch.",
                ),
            expected_revision: z.string().optional(),
        }),
    },
}
