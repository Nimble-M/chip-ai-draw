import { mkdir, writeFile } from "node:fs/promises"
import { executeChipTool } from "../packages/chip-core/engine.ts"
import {
    ARRAY_PRESETS,
    architecturePreset,
} from "../packages/chip-core/presets.ts"
import { installDomPolyfill } from "../packages/mcp-server/src/dom.ts"

installDomPolyfill()
const destination = new URL("../examples/chip/", import.meta.url)
await mkdir(destination, { recursive: true })
const circuitsOnly = process.argv.includes("--circuits-only")
if (!circuitsOnly)
    for (const preset of ARRAY_PRESETS) {
        const result = executeChipTool(
            "create_chip_array",
            { parameters: preset.parameters },
            "",
        )
        await writeFile(new URL(`${preset.id}.drawio`, destination), result.xml)
    }
if (!circuitsOnly)
    for (const id of ["hbm", "dram-bank", "soc"]) {
        const result = executeChipTool(
            "create_chip_architecture",
            { diagram: architecturePreset(id) },
            "",
        )
        await writeFile(
            new URL(`${id}-architecture.drawio`, destination),
            result.xml,
        )
    }
const registeredSum = executeChipTool(
    "edit_circuit",
    {
        operations: [
            {
                op: "insert_module",
                template: "half-adder",
                label: "Half adder",
                showPinNames: true,
                as: "@ha",
                x: 60,
                y: 80,
            },
            {
                op: "insert_module",
                template: "enabled-register",
                label: "Sum register",
                showPinNames: true,
                bits: 1,
                as: "@reg",
                x: 630,
                y: 80,
            },
            {
                op: "connect",
                source: { device: "@ha", pin: "sum" },
                target: { device: "@reg", pin: "d" },
                label: "SUM",
            },
        ],
    },
    "",
)
await writeFile(
    new URL("registered-sum.drawio", destination),
    registeredSum.xml + "\n",
)
const readPath = executeChipTool(
    "edit_circuit",
    {
        operations: [
            {
                op: "insert_module",
                as: "@col",
                template: "column-select-4to1",
                bits: 8,
                label: "Column select",
                showPinNames: true,
                x: 55,
                y: 55,
            },
            {
                op: "insert_module",
                as: "@pipe",
                template: "read-pipeline",
                bits: 8,
                label: "Read pipeline",
                showPinNames: true,
                x: 825,
                y: 100,
            },
            {
                op: "connect",
                source: { device: "@col", pin: "dq" },
                target: { device: "@pipe", pin: "dq" },
                label: "DQ [7:0]",
            },
        ],
    },
    "",
)
await writeFile(
    new URL("dram-read-path.drawio", destination),
    readPath.xml + "\n",
)
console.log(
    circuitsOnly
        ? "Generated 2 editable circuits in examples/chip"
        : "Generated 11 editable chip examples in examples/chip",
)
