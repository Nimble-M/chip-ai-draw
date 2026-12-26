// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import { z } from "zod"
import { circuitTools } from "./circuit-schema.ts"
import { requiredValue } from "./required.ts"

export const MAX_SITES = 10_000
const finite = z.number().finite()
const positive = finite.positive().max(1e9)
const color = z.string().regex(/^#[\da-f]{6}$/i)
export const roleSchema = z.enum([
    "signal",
    "power",
    "ground",
    "reserved",
    "test",
])
export const siteAssignmentSchema = z.object({
    row: z.number().int().min(1).max(256),
    column: z.number().int().min(1).max(256),
    signal: z.string().max(160).optional(),
    role: roleSchema.optional(),
    fill: color.optional(),
    x: finite.min(-1e9).max(1e9).optional(),
    y: finite.min(-1e9).max(1e9).optional(),
})
export const arrayFields = z.object({
    label: z.string().min(1).max(200).default("TSV array"),
    element: z
        .enum(["tsv", "pad", "ubump", "bump", "ball", "via", "contact"])
        .default("tsv"),
    mode: z.enum(["schematic", "physical"]).default("schematic"),
    unit: z.enum(["relative", "um", "nm", "mm"]).default("relative"),
    layout: z.enum(["grid", "staggered", "ring"]).default("grid"),
    rows: z.number().int().min(1).max(256).default(8),
    columns: z.number().int().min(1).max(256).default(8),
    pitchX: positive.default(32),
    pitchY: positive.default(32),
    width: positive.default(14),
    height: positive.default(14),
    viewScale: finite.positive().max(1e6).default(1),
    originX: finite.min(-1e9).max(1e9).default(0),
    originY: finite.min(-1e9).max(1e9).default(0),
    shape: z.enum(["ellipse", "rectangle", "rounded"]).default("ellipse"),
    numbering: z
        .enum(["row-column", "sequential", "serpentine"])
        .default("row-column"),
    prefix: z.string().max(40).default("TSV"),
    showLabels: z.boolean().default(false),
    showCoordinates: z.boolean().default(true),
    showLegend: z.boolean().default(true),
    rotation: z
        .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
        .default(0),
    mirrorX: z.boolean().default(false),
    mirrorY: z.boolean().default(false),
    omitted: z
        .array(z.string().regex(/^r[1-9]\d*c[1-9]\d*$/))
        .max(MAX_SITES)
        .default([]),
    keepouts: z
        .array(
            z.object({
                row: z.number().int().min(1).max(256),
                column: z.number().int().min(1).max(256),
                rows: z.number().int().min(1).max(256),
                columns: z.number().int().min(1).max(256),
            }),
        )
        .max(256)
        .default([]),
    assignments: z.array(siteAssignmentSchema).max(MAX_SITES).default([]),
})

// Partial updates deliberately have NO defaults: changing pitch must not reset
// the user's omissions, assignments, mode or display options.
// Zod 4 applies defaults even inside optional properties. Unwrap each default
// before making it optional, otherwise a pitch-only patch resets rows/maps.
const patchFields = Object.fromEntries(
    Object.entries(arrayFields.shape).map(([key, field]) => [
        key,
        field.removeDefault().optional(),
    ]),
) as {
    [Key in keyof typeof arrayFields.shape]: z.ZodOptional<
        ReturnType<(typeof arrayFields.shape)[Key]["removeDefault"]>
    >
}
export const arrayPatchSchema = z.object(patchFields).strict()
export const arraySpecSchema = arrayFields.superRefine((spec, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message })
    if (spec.rows * spec.columns > MAX_SITES)
        issue(`At most ${MAX_SITES} sites per array`)
    if (spec.mode === "physical" && spec.unit === "relative")
        issue("Physical mode requires um, nm or mm")
    if (spec.mode === "schematic" && spec.unit !== "relative")
        issue("Schematic mode uses relative units")
    const seen = new Set<string>()
    for (const assignment of spec.assignments) {
        const key = siteKey(assignment.row, assignment.column)
        if (seen.has(key)) issue(`Duplicate assignment: ${key}`)
        seen.add(key)
        if (assignment.row > spec.rows || assignment.column > spec.columns)
            issue(`Assignment outside array: ${key}`)
        if ((assignment.x === undefined) !== (assignment.y === undefined))
            issue(`Supply both x and y: ${key}`)
    }
    for (const area of spec.keepouts) {
        if (
            area.row + area.rows - 1 > spec.rows ||
            area.column + area.columns - 1 > spec.columns
        )
            issue("Keepout outside array")
    }
    for (const key of spec.omitted) {
        const match = requiredValue(
            /^r(\d+)c(\d+)$/.exec(key),
            "array site key",
        )
        if (+match[1] > spec.rows || +match[2] > spec.columns)
            issue(`Omitted site outside array: ${key}`)
    }
})

export type ArraySpec = z.infer<typeof arraySpecSchema>
export type ArrayPatch = z.infer<typeof arrayPatchSchema>
export type SiteAssignment = z.infer<typeof siteAssignmentSchema>
export type SiteRole = z.infer<typeof roleSchema>
export const siteKey = (row: number, column: number) => `r${row}c${column}`

export const ROLE_COLORS: Record<SiteRole, string> = {
    signal: "#DCE8F8",
    power: "#F9D5CD",
    ground: "#D7E9DD",
    reserved: "#E4E5EA",
    test: "#EEE0F7",
}
export const ROLE_LABELS: Record<SiteRole, string> = {
    signal: "Signal",
    power: "Power",
    ground: "Ground",
    reserved: "Reserved",
    test: "Test",
}

export const architectureNodeSchema = z.object({
    key: z.string().min(1).max(100),
    text: z.string().max(500),
    kind: z
        .enum(["block", "container", "bus_h", "bus_v", "legend"])
        .default("block"),
    x: finite.default(0),
    y: finite.default(0),
    width: positive.optional(),
    height: positive.optional(),
    parent: z.string().optional(),
    category: z.string().max(100).optional(),
    fill: color.optional(),
    stroke: color.optional(),
    textColor: color.optional(),
    locked: z.boolean().default(false),
    layout: z.enum(["free", "row", "column", "grid"]).default("free"),
})
export const architectureSpecSchema = z.object({
    title: z.string().max(200).default("HBM / DRAM architecture"),
    nodes: z.array(architectureNodeSchema).min(1).max(1000),
    edges: z
        .array(
            z.object({
                source: z.string(),
                target: z.string(),
                label: z.string().max(300).default(""),
                direction: z
                    .enum(["forward", "backward", "both", "none"])
                    .default("forward"),
                route: z.enum(["orthogonal", "straight"]).default("orthogonal"),
                color: color.optional(),
                width: positive.optional(),
            }),
        )
        .max(4000)
        .default([]),
    categories: z
        .record(
            z.string(),
            z.object({
                fill: color,
                stroke: color.optional(),
                text: color.optional(),
            }),
        )
        .default({}),
})
export type ArchitectureSpec = z.infer<typeof architectureSpecSchema>

export const ARRAY_PRESET_IDS = [
    "hbm-tsv",
    "tsv",
    "pad-ring",
    "ubump",
    "ball",
    "via",
] as const
export const ARCHITECTURE_PRESET_IDS = ["hbm", "dram-bank", "soc"] as const
export type ArrayPresetId = (typeof ARRAY_PRESET_IDS)[number]

export const CHIP_GUIDE = `## Chip drawing workflow (HBM / DRAM)
Use native tools for chip work, including digital logic; they preserve editable topology. Start unfamiliar tasks with get_chip_catalog. Filter category (library/module/device/array/architecture) or search a functional term. Copy a returned call and adapt its parameters. To place or cascade reusable stages, use place_circuit_module with count and chain {output_pin,input_pin}. Existing pages accept native changes directly, including empty pages. Inspect the target page before modifying existing content.
- Portable modules: circuit_library capture uses selected device/module ids, module_id, name, version and description. Import or export .chiplib.json; MCP can pass path. Search installed versions with get_chip_catalog(category="library"). Insert with edit_circuit operations [{op:"insert_library",module_id:"team/read-stage",version:"1.0.0",as:"@stage"}]. Connect pins returned by discovery (e.g. {device:"@stage",pin:"clk"}). Repeated placements get independent IDs. Inspect the placed id to verify pins and wires before claiming completion.
- New TSV, pad, microbump, bump, ball, via or contact array: use create_chip_array. For a named workbench template, pass preset (${ARRAY_PRESET_IDS.join(", ")}) and only the requested parameter overrides. For a custom array, pass parameters. Use mode=schematic and unit=relative for concepts. Use physical mode with supplied dimensions and units. Identify illustrative quantities and keep vendor pinouts tied to supplied data.
- New HBM subsystem, DRAM Bank or SoC + DRAM example: use place_architecture_preset with preset (${ARCHITECTURE_PRESET_IDS.join(", ")}). Use create_chip_architecture with diagram for a custom architecture. The tool adds blocks, containers and connections to the target page.
- Existing array or architecture: inspect_chip_diagram on the target page first. If the selection supplies arrayId and siteKey, use the owning array ID and 1-based row/column key. Ask which object if the target is ambiguous. For dense arrays pass array_id and site_keys to inspect just those members. Array members omitted from the canvas context remain in the real file.
- Use update_chip_array with the inspected array_id and expected_revision. Send only requested parameters, keep preserve_manual_edits enabled, and use assignments for signal, role, color or paired x/y updates by row and column. Nonempty assignments merge by position. The omitted and keepouts lists replace their earlier lists when supplied. Grid, staggered and ring layouts, rotation and mirroring preserve site identity.
- Inspect architecture and routed flowchart edges with inspect_chip_architecture. Its routing.violations includes edge IDs, shared lengths, shape collisions, side and label checks for orthogonal paths. Resolve reported conflicts by rerouting the affected edges or making space between blocks.
- Use edit_chip_architecture with inspected IDs and expected_revision for layout, bus connections, routing, naming, containers and categories. Locked objects and parametric arrays stay fixed during architecture layout. Use edit_diagram only for ordinary cells or explicit hand-style geometry/styling changes and retain the chip object's metadata. Add or patch within the target page to preserve its existing drawing.
- For digital circuits use inspect_circuit (catalog=true for constraints and templates), then edit_circuit with operations and the inspected expected_revision. Use native pin IDs or {device,pin} with stable pin keys. Use a JUNCTION for an explicit branch. Do not infer connectivity from crossings. Preserve manual changes with configure_module. Only disconnect wires the user intends to change.
- Treat the tool result as authoritative. Report an applied change only if changed is true. Read issues and mention relevant warnings, including a hidden layer. If the revision is stale, inspect again before retrying. Structural checks help verify an editable .drawio and are scoped to the drawing geometry.`

export const chipToolDefinitions = {
    ...circuitTools,
    get_chip_catalog: {
        description:
            "Discover executable workbench capabilities before drawing. For 我的电路库 / my library / shared modules, start with category=library. Category module searches installed modules and built-ins. Search an English or Chinese term, template ID, pin function or installed module. Returns real pin keys, allowed widths and ready-to-call tool arguments for arrays, architectures, devices and modules. No session needed in MCP.",
        inputSchema: z.object({
            category: z
                .enum(["device", "module", "library", "array", "architecture"])
                .optional(),
            query: z.string().max(150).optional(),
            offset: z.number().int().min(0).default(0),
            limit: z.number().int().min(1).max(64).default(12),
        }),
    },
    circuit_library: {
        description:
            "Manage named portable libraries. merge atomically copies all versions from source_collection_ids into collection_id (existing, or new with collection_name); sources are preserved and identical versions count once. list reports each collection and exact module versions. create/rename/remove use collection_id, create/rename also need collection_name. add_module copies an installed version into a collection. remove with module_id and version removes only that membership. capture saves a selected circuit or drawing fragment to a collection. export_selection returns the selection as a portable file without installing it. import installs a named or legacy .chiplib.json. export with collection_id exports that library. capture needs ids (or current selection), module_id and name. Version defaults to 1.0.0. import takes a JSON string in library; export returns portable JSON. Use get_chip_catalog to discover installed versions, then edit_circuit insert_library to place one. Changes the library, leaving the drawing intact.",
        inputSchema: z.object({
            action: z.enum([
                "list",
                "create",
                "rename",
                "remove",
                "capture",
                "export_selection",
                "import",
                "export",
                "add_module",
                "merge",
            ]),
            collection_id: z.string().max(96).optional(),
            collection_name: z.string().max(100).optional(),
            source_collection_ids: z
                .array(z.string().max(96))
                .min(1)
                .max(256)
                .optional(),
            filename: z.string().max(255).optional(),
            module_id: z.string().max(96).optional(),
            name: z.string().max(100).optional(),
            version: z.string().max(24).optional(),
            description: z.string().max(1000).optional(),
            ids: z.array(z.string().min(1)).min(1).max(1024).optional(),
            library: z
                .string()
                .max(4 * 1024 * 1024)
                .optional(),
            expected_revision: z.string().optional(),
        }),
    },
    create_chip_array: {
        description:
            "Add a native editable TSV / pad / ubump / bump / ball / via / contact array to the target page. Use the optional chip workbench preset or pass custom parameters. Preserves existing content. Returns array_id, revision and verification.sites with the actual saved signal and role for requested assignments. Use those values when reporting them.",
        inputSchema: z.object({
            preset: z.enum(ARRAY_PRESET_IDS).optional(),
            parameters: arrayPatchSchema
                .optional()
                .describe(
                    "Custom parameters, or overrides to the selected preset.",
                ),
            x: finite.optional(),
            y: finite.optional(),
        }),
    },
    update_chip_array: {
        description:
            "Modify a chip array by id using a parameter PATCH. Keeps manual moves, labels, colors, deletions, annotations and existing connections by default. Get ids/revision with inspect_chip_diagram. preserve_manual_edits=false explicitly resets manual member edits. verification.sites reads back actual native signals and roles for requested assignments, including missing sites.",
        inputSchema: z.object({
            array_id: z.string().min(1),
            parameters: arrayPatchSchema,
            preserve_manual_edits: z.boolean().default(true),
            expected_revision: z.string().optional(),
        }),
    },
    inspect_chip_diagram: {
        description:
            "Read chip arrays, architecture objects, page revision and geometry checks. Inspect before modifying an existing chip object. Supply array_id and site_keys to read particular members of a dense array.",
        inputSchema: z.object({
            array_id: z.string().optional(),
            site_keys: z
                .array(z.string().regex(/^r[1-9]\d*c[1-9]\d*$/))
                .min(1)
                .max(256)
                .optional(),
        }),
    },
    inspect_chip_architecture: {
        description:
            "Inspect architecture blocks, buses, named connections and endpoint labels on the target page. routing reports measured orthogonal architecture/flowchart edges and geometric violations. To report an example, quote verifiedExample.statement or one whole connections[].statement; each is read from the two terminals of the same wire. An empty verifiedExample means there is no complete connection.",
        inputSchema: z.object({}),
    },
    place_architecture_preset: {
        description:
            "Insert a complete, editable architecture template with its original blocks and buses: hbm, dram-bank or soc. Supply the preset name. Inspect the resulting connections with inspect_chip_architecture.",
        inputSchema: z.object({
            preset: z.enum(ARCHITECTURE_PRESET_IDS),
            x: finite.optional(),
            y: finite.optional(),
        }),
    },
    create_chip_architecture: {
        description:
            "Build a custom chip architecture from diagram.nodes and diagram.edges. For a named template use place_architecture_preset. The legacy preset argument is also accepted by itself.",
        inputSchema: z.object({
            preset: z.enum(ARCHITECTURE_PRESET_IDS).optional(),
            diagram: architectureSpecSchema.optional(),
        }),
    },
    edit_chip_architecture: {
        description:
            "Chip-specific native editing: layout (stable, bus-aware), route (obstacle-aware), connect_bus, rename (pattern e.g. BANK_{n:02d}), wrap (container), container_layout (layout=row/column/grid/free), categorize (category and fill), legend (from categories). Select objects by ids. Empty ids means all eligible architecture objects for layout/route/legend; other actions need explicit ids. Arrays and their members are excluded from architecture layout.",
        inputSchema: z.object({
            action: z.enum([
                "layout",
                "route",
                "connect_bus",
                "rename",
                "wrap",
                "legend",
                "container_layout",
                "categorize",
            ]),
            ids: z.array(z.string()).max(2000).default([]),
            label: z.string().max(200).optional(),
            pattern: z.string().max(150).optional(),
            start: z.number().int().min(0).max(1_000_000).default(0),
            expected_revision: z.string().optional(),
            layout: z.enum(["free", "row", "column", "grid"]).optional(),
            category: z.string().min(1).max(100).optional(),
            fill: color.optional(),
        }),
    },
}
export type ChipToolName = keyof typeof chipToolDefinitions
export function isChipTool(name: string): name is ChipToolName {
    return Object.hasOwn(chipToolDefinitions, name)
}
