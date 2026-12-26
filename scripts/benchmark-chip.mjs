import { writeFile } from "node:fs/promises"
import { performance } from "node:perf_hooks"
import {
    compactChipContext,
    executeChipTool,
    inspectChipDiagram,
} from "../packages/chip-core/engine.ts"
import { installDomPolyfill } from "../packages/mcp-server/src/dom.ts"

installDomPolyfill()
const results = []
for (const side of [16, 32, 64, 100]) {
    const start = performance.now()
    const created = executeChipTool(
        "create_chip_array",
        { parameters: { rows: side, columns: side, element: "ubump" } },
        "",
    )
    const createMs = performance.now() - start
    const updateStart = performance.now()
    const edited = executeChipTool(
        "update_chip_array",
        { array_id: "chip-array-1", parameters: { pitchX: 40 } },
        created.xml,
    )
    const updateMs = performance.now() - updateStart
    const summary = inspectChipDiagram(edited.xml)
    if (
        summary.arrays[0].siteCount !== side * side ||
        summary.issues.some((i) => i.severity === "error")
    )
        throw new Error("Benchmark lost sites or produced invalid geometry")
    results.push({
        sites: side * side,
        createMs: Math.round(createMs),
        updateMs: Math.round(updateMs),
        fileBytes: Buffer.byteLength(edited.xml),
        modelContextBytes: Buffer.byteLength(compactChipContext(edited.xml)),
    })
}
const report = {
    scope: "Shared engine in Node; browser interaction is measured separately by Playwright",
    node: process.version,
    results,
}
console.table(results)
if (process.argv[2])
    await writeFile(process.argv[2], `${JSON.stringify(report, null, 2)}\n`)
