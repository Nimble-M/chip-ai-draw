import {
    deviceConfig,
    deviceDefinition,
    devicePins,
} from "./circuit-devices.ts"
import { templatePorts } from "./circuit-modules.ts"
import {
    defaultModuleBits,
    deviceTypes,
    fixedModuleBits,
    type ModuleType,
    moduleCatalog,
} from "./circuit-schema.ts"
import { type LibraryModule, usesLibraryBits } from "./library-format.ts"
import { ARRAY_PRESETS } from "./presets.ts"
import { ARCHITECTURE_PRESET_IDS } from "./schema.ts"

type Category = "array" | "architecture" | "device" | "module" | "library"
const deviceNames = [
    "与门",
    "或门",
    "非门 反相器 inverter",
    "与非门",
    "或非门",
    "异或门",
    "同或门",
    "缓冲器 buffer",
    "多路选择器 multiplexer",
    "上升沿 D 触发器 数据寄存器 register flip flop",
    "寄存器 register",
    "可配置功能块",
    "扇出分支 连接点",
]
const moduleNames: Record<ModuleType, string> = {
    "row-decoder-2to4": "row address decode one-hot",
    "column-select-4to1": "column select data multiplexer",
    "masked-write-lane": "masked write byte lane",
    "read-pipeline": "read pipeline register DQ",
    "byte-parity": "byte parity XOR",
    "command-gate": "command chip select enable",
    "half-adder": "half adder carry",
    "full-adder": "full adder carry",
    "enabled-register": "enabled register feedback hold",
}

const archNames = [
    "HBM 堆叠存储架构",
    "DRAM Bank 存储阵列架构",
    "SoC + DRAM 系统架构",
]
type Port = {
    key: string
    direction: string
    bits?: number | string
    role?: string
    name?: string
}
type Entry = {
    category: Category
    id: string
    description: string
    call: { tool: string; arguments: Record<string, unknown> }
    ports?: Port[]
    [key: string]: unknown
}
function circuitCall(op: Record<string, unknown>) {
    return {
        tool: "edit_circuit",
        arguments: { operations: [{ ...op, as: "@part" }] },
    }
}
export function workbenchCatalog(
    modules: LibraryModule[],
    args: {
        category?: Category
        query?: string
        limit: number
        offset: number
    },
) {
    const entries: Entry[] = [
        ...modules.map((m) => ({
            category: "library" as const,
            id: m.id,
            version: m.version,
            name: m.name,
            description: m.description,
            devices: [...new Set(m.devices.map((n) => n.config.type))],
            defaultBits: m.defaultBits,
            parameterized: usesLibraryBits(m),
            ports: m.ports.map((p) => ({
                key: p.key,
                name: p.name ?? p.key,
                direction: p.direction,
                role: p.role ?? "data",
                bits: p.bits ?? 1,
            })),
            call: {
                tool: "place_circuit_module",
                arguments: {
                    source: "library",
                    module_id: m.id,
                    version: m.version,
                },
            },
        })),
        ...Object.entries(moduleCatalog).map(([id, description]) => {
            const t = id as ModuleType
            return {
                category: "module" as const,
                id,
                description: description + " " + moduleNames[t],
                defaultBits: defaultModuleBits(t),
                parameterized: !fixedModuleBits(t),
                ports: templatePorts(t).map(
                    ({ key, direction, role, bits }) => ({
                        key,
                        direction,
                        role,
                        bits,
                    }),
                ),
                call: {
                    tool: "place_circuit_module",
                    arguments: { source: "builtin", module_id: id },
                },
            }
        }),
        ...deviceTypes.map((type, i) => ({
            category: "device" as const,
            id: type,
            description: deviceNames[i],
            constraints: deviceDefinition(type),
            ports: devicePins(deviceConfig({ type })).map(
                ({ key, direction, role, bits }) => ({
                    key,
                    direction,
                    role,
                    bits,
                }),
            ),
            call: circuitCall({ op: "create", config: { type } }),
        })),
        ...ARRAY_PRESETS.map(({ id, name, description, parameters }) => ({
            category: "array" as const,
            id,
            name,
            description,
            defaults: {
                rows: parameters.rows,
                columns: parameters.columns,
                layout: parameters.layout,
                mode: parameters.mode,
                unit: parameters.unit,
            },
            call: { tool: "create_chip_array", arguments: { preset: id } },
        })),
        ...ARCHITECTURE_PRESET_IDS.map((id, i) => ({
            category: "architecture" as const,
            id,
            description: archNames[i],
            call: {
                tool: "place_architecture_preset",
                arguments: { preset: id },
            },
        })),
    ]
    const norm = (s: string) =>
        s
            .toLowerCase()
            .replace(/[-_/]+/g, " ")
            .trim()
    const terms = (s: string) =>
        new Set(s.match(/[a-z0-9]+|[\p{Script=Han}]/gu) ?? [])
    const q = norm(args.query ?? "")
    const visible = entries.filter(
        (e) =>
            !args.category ||
            e.category === args.category ||
            (args.category === "module" && e.category === "library"),
    )
    const candidates = visible
        .map((entry) => {
            const deviceTerms = Array.isArray(entry.devices)
                ? entry.devices
                      .map(
                          (type) =>
                              type +
                              " " +
                              (deviceNames[deviceTypes.indexOf(type)] ?? ""),
                      )
                      .join(" ")
                : ""
            const name = norm(
                entry.id +
                    " " +
                    (entry.name ?? "") +
                    " " +
                    entry.description +
                    " " +
                    deviceTerms +
                    " " +
                    (entry.ports ?? [])
                        .map(
                            (p) =>
                                p.key +
                                " " +
                                (p.name ?? "") +
                                " " +
                                (p.role ?? ""),
                        )
                        .join(" "),
            )
            const tokens = terms(q),
                matched = [...tokens].filter((t) => name.includes(t)).length
            const rank =
                q === norm(entry.id)
                    ? 5
                    : q && name.includes(q)
                      ? 4
                      : q.split(/\s+/).every((t) => name.includes(t))
                        ? 3
                        : matched >= 2 && matched / tokens.size >= 0.5
                          ? matched / tokens.size
                          : 0
            return { entry, rank }
        })
        .filter((x) => x.rank > 0)
        .sort(
            (a, b) =>
                Number(b.entry.category === "library") -
                    Number(a.entry.category === "library") || b.rank - a.rank,
        )
    const end = args.offset + args.limit
    return {
        suggestions: !candidates.length
            ? visible.slice(0, 8).map((e) => ({
                  id: e.id,
                  category: e.category,
                  name: e.name ?? e.description,
                  call: e.call,
                  ports: e.ports,
              }))
            : undefined,
        categories: Object.fromEntries(
            ["library", "module", "device", "array", "architecture"].map(
                (c) => [c, entries.filter((e) => e.category === c).length],
            ),
        ),
        total: candidates.length,
        nextOffset: end < candidates.length ? end : null,
        entries: candidates.slice(args.offset, end).map((x) => x.entry),
        workflow:
            "Use call.tool with call.arguments on the target page. For branched data pipelines or taps use place_circuit_module.data_paths: write each linear path as a list of 1-based instance numbers. The workbench resolves the actual data pins. For a straight cascade use chain. Verify outer wiring and warnings with inspect_circuit({view:'connections'}). Inspect existing IDs and revision. Within one edit_circuit batch connect {device:'@part',pin:'<listed key>'}; after the call use the returned real id. Verify with inspect_circuit({id}) or inspect_chip_diagram.",
    }
}
