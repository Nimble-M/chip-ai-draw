import { describe, expect, it } from "vitest"
import { formatSelectionContext } from "@/lib/chat-helpers"
import {
    chipSelectionText,
    parseChipSelection,
    readNativeChipSelection,
} from "@/packages/chip-core/selection.ts"
import {
    describeSelection,
    parseSelectionAnswer,
} from "@/packages/mcp-server/src/selection.ts"
import { fixtureValue } from "../fixture-value"

describe("chip identity in AI selection context", () => {
    const data = {
        arrayId: "opaque-pasted-array",
        siteKey: "r64c64",
        element: "ubump",
        signal: "VDD",
        role: "power",
    }
    it("routes selected chip members to the semantic edit workflow", () => {
        const note = formatSelectionContext([{ id: "native-site", chip: data }])
        expect(note).toContain("inspect_chip_diagram")
        expect(note).toContain('"siteKey":"r64c64"')
        expect(note).not.toContain("Prefer edit_diagram")
        expect(formatSelectionContext([{ id: "ordinary-cell" }])).toContain(
            "Prefer edit_diagram",
        )
    })

    it("finds row/column identity through arbitrary native ids and parent groups", () => {
        const a = document.createElement("object"),
            b = document.createElement("object")
        a.setAttribute("chipKind", "array")
        b.setAttribute("chipKey", data.siteKey)
        b.setAttribute("chipElement", "ubump")
        b.setAttribute("chipSignal", "VDD")
        b.setAttribute("chipRole", "power")
        const parent = { id: data.arrayId, value: a },
            site = { id: "random-native-site", value: b }
        const answer = readNativeChipSelection(site, (node) =>
            node === site ? parent : null,
        )
        expect(answer).toEqual(data)
        expect(
            formatSelectionContext([{ id: site.id, label: "", chip: answer }]),
        ).toContain('"siteKey":"r64c64"')
        expect(
            formatSelectionContext([{ id: site.id, label: "", chip: answer }]),
        ).toContain(data.arrayId)
    })
    it("preserves semantic selection through the MCP wire parser and formatter", () => {
        const answer = parseSelectionAnswer({
            pageId: "p2",
            pageName: "HBM",
            cells: [{ id: "opaque-site", label: "", edge: false, chip: data }],
        })
        expect(answer?.cells[0].chip).toEqual(data)
        expect(describeSelection(fixtureValue(answer), null)).toContain(
            '"arrayId":"opaque-pasted-array"',
        )
    })
    it("ignores malformed fields and limits text sent as selection data", () => {
        expect(parseChipSelection(null)).toBeUndefined()
        expect(chipSelectionText({ role: { invalid: true } })).toBe("")
        expect(
            parseChipSelection({
                arrayId: 'a\n"b',
                signal: "x".repeat(1000),
                unexpected: true,
            }),
        ).toEqual({ arrayId: "a  b", signal: "x".repeat(160) })
    })
})
