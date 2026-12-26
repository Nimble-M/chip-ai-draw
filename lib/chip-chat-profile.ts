import type { ChipToolName } from "@/packages/chip-core/schema.ts"

// Narrow only explicit, native workbench tasks. Ordinary or mixed draw.io
// requests retain the complete tool set and the general drawing instructions.
export function chipChatProfile(
    text: string,
    last?: {
        role: string
        parts: readonly { type: string; state?: unknown; output?: unknown }[]
    },
) {
    if (
        /流程图|思维导图|时序图|flowchart|mind\s?map|sequence diagram|raw xml|原始\s*XML/i.test(
            text,
        )
    )
        return undefined
    const tools = new Set<ChipToolName>(["get_chip_catalog"])
    const widths = [
        ...new Set(
            [
                ...text.matchAll(
                    /(?:^|[^\d.])(\d{1,4})\s*[-‐]?\s*(?:位|bits?\b)/gi,
                ),
            ]
                .map((m) => Number(m[1]))
                .filter((n) => n >= 1 && n <= 1024),
        ),
    ]
    const straightCascade =
        /串联|级联|接(?:到)?下一级|接(?:到)?第二级|linear (?:pipeline|cascade)|each stage.{0,30}next stage|in series/i.test(
            text,
        ) &&
        !/旁路|分支|分叉|扇出|支路|抽头|并联|同时驱动|共享|修订|revision|fan.?out|branch|tap(?:ped)?\b|parallel|shared/i.test(
            text,
        )
    const instructions = [
        "You are the native chip workbench copilot. Execute requested drawing changes on the active page. Use only IDs, pin keys and revisions returned by tools. Omit optional fields you do not need. Inspect the result, then answer in the user\u0027s language, reporting the actual change and relevant warnings.",
    ]
    if (
        /电路|逻辑门|器件|寄存器|寄存级|触发器|库模块|模块库|电路库|扇出|门控|译码器|\.chiplib|circuit|flip.flop|register|logic gate|netlist|\b(?:NAND|DFF|MUX|XOR)\b/i.test(
            text,
        )
    ) {
        tools.add("place_circuit_module")
        tools.add("inspect_circuit")
        tools.add("edit_circuit")
        tools.add("circuit_library")
        instructions.push(
            "For 我的电路库 / a personal or shared library, first call get_chip_catalog with category library. Select an installed definition by its description, then copy call.arguments exactly. Use place_circuit_module for placement or a cascade: set bits, count and chain using the listed output and input keys. Inspect the resulting modules or wire before answering. Use edit_circuit for other circuit edits; aliases exist only within that batch. Use circuit_library list to see named collections and exact versions. Use capture to save a selection into collection_id, export_selection to share only the current selection, and add_module to add an installed version to another collection.",
        )
        if (straightCascade)
            instructions.push(
                "The user requested a straight cascade. Set count and chain using the returned data output and data input so each stage feeds only the next stage.",
            )
        else
            instructions.push(
                "For a data branch, tap or fanout set data_paths with the main path and each side path by 1-based instance numbers in one placement. Use links to name explicit ports when needed.",
            )
    }
    if (
        /阵列|焊盘|焊球|微凸点|硅通孔|\b(?:TSV|BGA|pad|array|microbump|ubump|via)\b/i.test(
            text,
        )
    ) {
        tools.add("inspect_chip_diagram")
        tools.add("create_chip_array")
        tools.add("update_chip_array")
        instructions.push(
            "For arrays select a workbench preset with get_chip_catalog. create_chip_array accepts rows, columns and signal assignments under parameters. Report actual saved signals and roles from verification.sites. Inspect missing evidence with the returned array_id and site_keys. Patch an existing array with update_chip_array after reading it.",
        )
    }
    if (/架构|系统框图|总线|architecture|chip blocks|\bSoC\b/i.test(text)) {
        tools.add("inspect_chip_diagram")
        tools.add("create_chip_architecture")
        tools.add("place_architecture_preset")
        tools.add("inspect_chip_architecture")
        tools.add("edit_chip_architecture")
        instructions.push(
            "For an HBM, DRAM Bank or SoC architecture template, call place_architecture_preset. inspect_chip_architecture returns verifiedExample.statement and one quotable statement per actual wire. Check routing.violations for shared tracks, wrong sides, bends in shapes or misplaced labels. Report a complete statement for a bus example. Use create_chip_architecture with diagram for custom blocks; edit_chip_architecture changes existing objects.",
        )
    }
    if (tools.size === 1) return undefined
    const width =
        tools.has("place_circuit_module") && widths.length === 1
            ? widths[0]
            : undefined
    if (width)
        instructions.push(
            "The user explicitly mentions " +
                width +
                " bits. Set bits on each relevant placement, and compare the actual instance widths with the request.",
        )
    let verify: ChipToolName | undefined
    if (
        last?.role === "assistant" &&
        /核对|验证|检查|确认|verify|check|confirm/i.test(text)
    ) {
        const part = last.parts.at(-1)
        if (
            part?.state === "output-available" &&
            typeof part.output === "string"
        ) {
            const pairs: Record<string, ChipToolName> = {
                "tool-place_circuit_module": "inspect_circuit",
                "tool-edit_circuit": "inspect_circuit",
                "tool-create_chip_array": "inspect_chip_diagram",
                "tool-update_chip_array": "inspect_chip_diagram",
                "tool-place_architecture_preset": "inspect_chip_architecture",
                "tool-create_chip_architecture": "inspect_chip_architecture",
                "tool-edit_chip_architecture": "inspect_chip_architecture",
            }
            try {
                if (
                    JSON.parse(part.output).changed === true &&
                    pairs[part.type] &&
                    tools.has(pairs[part.type])
                )
                    verify = pairs[part.type]
            } catch {
                /* A non-native receipt has no verification contract. */
            }
        }
    }
    if (verify)
        instructions.push(
            "The previous change is committed. When verification.ok is true, the returned native instances and connections or array site signals can be compared to the request; compare them with the request and report the confirmed result. For missing evidence read the actual drawing with " +
                verify +
                " now. Then compare against all user requirements, repair any mismatch on the existing instances, and report the verified result.",
        )
    return {
        tools: [...tools],
        width,
        straightCascade: straightCascade && tools.has("place_circuit_module"),
        verify,
        prompt: instructions.join("\n\n"),
    }
}
