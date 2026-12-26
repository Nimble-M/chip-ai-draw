import { deflateRaw } from "pako"
import { describe, expect, it } from "vitest"
import {
    architecturePreset,
    arraySpecSchema,
    compactChipContext,
    executeChipTool,
    generateArray,
    importChiparch,
    inspectChipDiagram,
    mergeArraySpec,
    newArraySpec,
    parseSiteCsv,
} from "@/packages/chip-core/index.ts"
import {
    byId,
    cell,
    elements,
    geometry,
    label,
    openPage,
    serialize,
    setGeometry,
    setLabel,
} from "@/packages/chip-core/xml.ts"
import { editDiagram } from "@/packages/mcp-server/src/edit-diagram.ts"
import { validateAndFixXml } from "@/packages/mcp-server/src/xml-validation.ts"
import { fixtureValue } from "../fixture-value"

const create = (parameters: object = {}, xml = "", pageId?: string) =>
    executeChipTool("create_chip_array", { parameters }, xml, pageId)
const update = (xml: string, parameters: object, extra: object = {}) =>
    executeChipTool(
        "update_chip_array",
        { array_id: "chip-array-1", parameters, ...extra },
        xml,
    )
const groupOf = (xml: string) =>
    fixtureValue(byId(openPage(xml).root).get("chip-array-1"))
const siteOf = (xml: string, key = "r1c1") =>
    fixtureValue(byId(openPage(xml).root).get(`chip-array-1-${key}`))

describe("chip arrays: data-free concepts and exact parameter geometry", () => {
    it("creates a workbench preset and resolves exact site keys beyond the inspection preview", () => {
        const result = executeChipTool(
            "create_chip_array",
            {
                preset: "tsv",
                parameters: { rows: 20, columns: 20, omitted: ["r20c19"] },
            },
            "",
        )
        const array = inspectChipDiagram(result.xml).arrays[0]
        expect(array.siteCount).toBe(399)
        const filtered = executeChipTool(
            "inspect_chip_diagram",
            { array_id: array.id, site_keys: ["r20c20", "r20c19"] },
            result.xml,
        )
        const detail = JSON.parse(filtered.output).arrays[0]
        expect(filtered.changed).toBe(false)
        expect(
            detail.members.map((member: { key: string }) => member.key),
        ).toEqual(["r20c20"])
        expect(detail.missingSiteKeys).toEqual(["r20c19"])
    })

    it("reads assigned signals from native sites and reports preserved omissions", () => {
        const assignments = [
            { row: 2, column: 3, signal: "VDD", role: "power" },
        ]
        const made = create({ rows: 3, columns: 4, assignments })
        const saved = JSON.parse(made.output).verification
        expect(saved).toMatchObject({
            ok: true,
            checkedCount: 1,
            sites: [{ key: "r2c3", signal: "VDD", role: "power" }],
        })
        expect(saved.sites[0].id).toBe(
            siteOf(made.xml, "r2c3").getAttribute("id"),
        )
        const again = update(made.xml, { assignments })
        expect(JSON.parse(again.output).verification.sites).toEqual(saved.sites)
        const { doc, root } = openPage(again.xml)
        fixtureValue(byId(root).get(saved.sites[0].id)).remove()
        const missing = update(serialize(doc), { assignments })
        expect(JSON.parse(missing.output).verification).toMatchObject({
            ok: false,
            sites: [],
            missingSiteKeys: ["r2c3"],
        })
    })

    it("bounds assignment receipts and returns an exact targeted check for remaining sites", () => {
        const assignments = Array.from({ length: 34 }, (_, i) => ({
            row: 1,
            column: i + 1,
            signal: "s" + i,
        }))
        const made = create({ rows: 1, columns: 34, assignments })
        const { verification } = JSON.parse(made.output)
        expect(verification).toMatchObject({
            complete: false,
            ok: false,
            checkedCount: 32,
            totalRequested: 34,
        })
        expect(verification.next.arguments.site_keys).toEqual([
            "r1c33",
            "r1c34",
        ])
        const remaining = executeChipTool(
            verification.next.tool,
            verification.next.arguments,
            made.xml,
        )
        expect(
            JSON.parse(remaining.output).verifiedSites.map(
                (s: { signal: string }) => s.signal,
            ),
        ).toEqual(["s32", "s33"])
    })

    it("creates a conceptual, fully native drawing without any dimensions or data", () => {
        const result = create()
        const summary = inspectChipDiagram(result.xml)
        expect(summary.arrays[0].parameters.mode).toBe("schematic")
        expect(summary.arrays[0].siteCount).toBe(64)
        expect(result.xml).toContain("示意图")
        expect(result.xml).not.toContain("data:image")
        expect(validateAndFixXml(result.xml, { strict: true }).valid).toBe(true)
    })
    it("supports analogous sites, staggered layouts, perimeter rings and keepouts", () => {
        for (const element of [
            "tsv",
            "pad",
            "ubump",
            "bump",
            "ball",
            "via",
            "contact",
        ] as const) {
            expect(
                generateArray(
                    newArraySpec({
                        element,
                        rows: 4,
                        columns: 6,
                        layout: "ring",
                    }),
                ).sites,
            ).toHaveLength(16)
        }
        const spec = newArraySpec({
            rows: 4,
            columns: 6,
            layout: "staggered",
            omitted: ["r4c6"],
            keepouts: [{ row: 1, column: 1, rows: 2, columns: 2 }],
        })
        const output = generateArray(spec)
        expect(output.sites).toHaveLength(19)
        expect(
            fixtureValue(output.sites.find((s) => s.key === "r2c3"))
                .coordinateX,
        ).toBe(80)
    })
    it("uses physical units and changes their representation without moving sites", () => {
        const spec = newArraySpec({
            mode: "physical",
            unit: "um",
            pitchX: 40,
            pitchY: 40,
            width: 20,
            height: 20,
            assignments: [{ row: 1, column: 1, x: 10, y: 15 }],
        })
        const nm = mergeArraySpec(spec, { unit: "nm" })
        expect(nm.pitchX).toBe(40_000)
        expect(nm.assignments[0].x).toBe(10_000)
        const first = generateArray(spec),
            second = generateArray(nm)
        expect(first.sites.map((s) => [s.x, s.y, s.width, s.height])).toEqual(
            second.sites.map((s) => [s.x, s.y, s.width, s.height]),
        )
        expect(
            arraySpecSchema.safeParse({ mode: "physical", unit: "relative" })
                .success,
        ).toBe(false)
    })
    it("mirrors/rotates the view while preserving row/column identity and design coordinates", () => {
        const spec = newArraySpec({
            mode: "physical",
            unit: "um",
            rows: 2,
            columns: 3,
        })
        const first = generateArray(spec),
            second = generateArray({ ...spec, rotation: 90, mirrorX: true })
        expect(
            first.sites.map((s) => [s.key, s.coordinateX, s.coordinateY]),
        ).toEqual(
            second.sites.map((s) => [s.key, s.coordinateX, s.coordinateY]),
        )
        expect(first.sites.map((s) => [s.x, s.y])).not.toEqual(
            second.sites.map((s) => [s.x, s.y]),
        )
    })
    it("merges individual signal patches without dropping other mappings or omitted sites", () => {
        const first = create({
            omitted: ["r8c8"],
            assignments: [
                { row: 1, column: 1, signal: "VDD", role: "power" },
                { row: 2, column: 2, signal: "VSS", role: "ground" },
            ],
        })
        const next = update(first.xml, {
            assignments: [{ row: 1, column: 1, signal: "VDDQ" }],
        })
        const spec = inspectChipDiagram(next.xml).arrays[0].parameters
        expect(spec.assignments).toEqual([
            { row: 1, column: 1, signal: "VDDQ", role: "power" },
            { row: 2, column: 2, signal: "VSS", role: "ground" },
        ])
        expect(spec.omitted).toEqual(["r8c8"])
        expect(
            inspectChipDiagram(update(next.xml, { assignments: [] }).xml)
                .arrays[0].parameters.assignments,
        ).toEqual([])
    })
    it("validates limits, duplicate assignments, omitted indices and cyclic parents", () => {
        expect(() => create({ rows: 256, columns: 256 })).toThrow(/10000/)
        expect(() => create({ rows: 2, omitted: ["r3c1"] })).toThrow(/outside/)
        expect(() =>
            create({
                assignments: [
                    { row: 1, column: 1 },
                    { row: 1, column: 1 },
                ],
            }),
        ).toThrow(/Duplicate/)
        expect(() =>
            executeChipTool(
                "create_chip_architecture",
                {
                    diagram: {
                        nodes: [
                            {
                                key: "a",
                                text: "a",
                                kind: "container",
                                parent: "b",
                            },
                            {
                                key: "b",
                                text: "b",
                                kind: "container",
                                parent: "a",
                            },
                        ],
                    },
                },
                "",
            ),
        ).toThrow(/Cyclic/)
    })
})

describe("native hand editing → dialogue patch → file round trip", () => {
    it("retains parameters and membership when a model uses a generic XML edit", () => {
        const first = create({ rows: 2, columns: 2, showLabels: true })
        const generic = editDiagram(
            first.xml,
            [
                {
                    operation: "update",
                    cell_id: "chip-array-1-r1c1",
                    new_xml:
                        '<mxCell id="chip-array-1-r1c1" value="Corrected by AI" style="ellipse;fillColor=#AABBCC;" x="45" y="80" w="14" h="14"/>',
                },
            ],
            {},
        )
        expect(generic.ok).toBe(true)
        if (!generic.ok) return
        const native = siteOf(generic.xml)
        expect(native.getAttribute("chipKey")).toBe("r1c1")
        expect(cell(native).getAttribute("parent")).toBe("chip-array-1")
        const changed = update(generic.xml, { pitchX: 45 })
        expect(inspectChipDiagram(changed.xml).arrays[0].siteCount).toBe(4)
        expect(label(siteOf(changed.xml))).toBe("Corrected by AI")
        expect(cell(siteOf(changed.xml)).getAttribute("style")).toContain(
            "#AABBCC",
        )
        const groupEdit = editDiagram(
            changed.xml,
            [
                {
                    operation: "update",
                    cell_id: "chip-array-1",
                    new_xml:
                        '<mxCell id="chip-array-1" value="New title" style="swimlane;" x="60" y="60" w="300" h="200"/>',
                },
            ],
            {},
        )
        expect(groupEdit.ok).toBe(true)
        if (groupEdit.ok)
            expect(inspectChipDiagram(groupEdit.xml).arrays[0].siteCount).toBe(
                4,
            )
    })
    it("allows a requested signal/color correction while retaining unrelated hand edits", () => {
        const created = create({ rows: 2, columns: 2, showLabels: true })
        const { doc, root } = openPage(created.xml),
            site = fixtureValue(byId(root).get("chip-array-1-r1c1"))
        setLabel(site, "Hand label")
        cell(site).setAttribute(
            "style",
            fixtureValue(cell(site).getAttribute("style")).replace(
                /fillColor=[^;]+/,
                "fillColor=#AABBCC",
            ) + "fontStyle=1;",
        )
        setGeometry(site, { ...geometry(site), x: 49 })
        const changed = update(serialize(doc), {
            assignments: [{ row: 1, column: 1, signal: "VDD", role: "power" }],
        })
        const result = siteOf(changed.xml)
        expect(label(result)).toBe("VDD")
        expect(cell(result).getAttribute("style")).toContain(
            "fillColor=#F9D5CD",
        )
        expect(cell(result).getAttribute("style")).toContain("fontStyle=1")
        expect(geometry(result).x).toBe(49)
    })
    it("preserves moves, sizes, colors, labels, links, annotations and manual deletions", () => {
        const original = create({ rows: 3, columns: 3 })
        const { doc, root } = openPage(original.xml),
            map = byId(root)
        const first = fixtureValue(map.get("chip-array-1-r1c1")),
            before = geometry(first)
        setGeometry(first, {
            ...before,
            x: before.x + 7,
            y: before.y + 11,
            width: 19,
        })
        setLabel(first, "Manually named")
        cell(first).setAttribute(
            "style",
            fixtureValue(cell(first).getAttribute("style")).replace(
                /fillColor=[^;]+/,
                "fillColor=#AABBCC",
            ),
        )
        first.setAttribute("link", "https://example.com/spec")
        fixtureValue(map.get("chip-array-1-r2c2")).remove()
        const annotation = doc.createElement("mxCell")
        for (const [k, v] of Object.entries({
            id: "note",
            value: "Keep this",
            vertex: "1",
            parent: "chip-array-1",
        }))
            annotation.setAttribute(k, v)
        root.appendChild(annotation)
        const edge = doc.createElement("mxCell")
        for (const [k, v] of Object.entries({
            id: "external-arrow",
            edge: "1",
            parent: "1",
            source: "chip-array-1-r1c1",
            target: "note",
        }))
            edge.setAttribute(k, v)
        root.appendChild(edge)
        const changed = update(serialize(doc), { pitchX: 45, pitchY: 45 })
        const updated = siteOf(changed.xml),
            expected = generateArray(
                newArraySpec({ rows: 3, columns: 3, pitchX: 45, pitchY: 45 }),
            ).sites[0]
        expect(geometry(updated).x).toBe(expected.x + 7)
        expect(geometry(updated).y).toBe(expected.y + 11)
        expect(geometry(updated).width).toBe(19)
        expect(cell(updated).getAttribute("style")).toContain("#AABBCC")
        expect(label(updated)).toBe("Manually named")
        expect(updated.getAttribute("link")).toBe("https://example.com/spec")
        expect(changed.xml).toContain('id="external-arrow"')
        expect(changed.xml).toContain('id="note"')
        expect(changed.xml).not.toContain('id="chip-array-1-r2c2"')
        const reopened = update(serialize(openPage(changed.xml).doc), {
            pitchX: 50,
        })
        expect(geometry(siteOf(reopened.xml)).x).toBe(expected.x + 7)
        expect(inspectChipDiagram(reopened.xml).arrays[0].siteCount).toBe(8)
    })
    it("can explicitly regenerate member edits while preserving group position and file metadata", () => {
        const created = create()
        const { doc, root } = openPage(created.xml),
            map = byId(root)
        const group = fixtureValue(map.get("chip-array-1")),
            site = fixtureValue(map.get("chip-array-1-r1c1"))
        setGeometry(group, { ...geometry(group), x: 420, y: 270 })
        setGeometry(site, { ...geometry(site), x: 100 })
        doc.documentElement.setAttribute("customProject", "HBM lab")
        const changed = update(
            serialize(doc),
            {},
            { preserve_manual_edits: false },
        )
        expect(geometry(siteOf(changed.xml)).x).toBe(38)
        expect(geometry(groupOf(changed.xml)).x).toBe(420)
        expect(geometry(groupOf(changed.xml)).y).toBe(270)
        expect(changed.xml).toContain('customProject="HBM lab"')
    })
    it("preserves other pages, including compressed ones, and edits the requested page", () => {
        const model =
            '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="keep" value="KEEP" vertex="1" parent="1"/></root></mxGraphModel>'
        const compressed = btoa(
            String.fromCharCode(...deflateRaw(encodeURIComponent(model))),
        )
        const xml = `<mxfile vars="{}"><diagram id="other" name="Other">${compressed}</diagram><diagram id="target" name="Target"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>`
        const result = create({ element: "pad" }, xml, "target")
        expect(
            openPage(result.xml, "other")
                .root.querySelector('[id="keep"]')
                ?.getAttribute("value"),
        ).toBe("KEEP")
        expect(inspectChipDiagram(result.xml, "target").arrays).toHaveLength(1)
        expect(() => create({}, result.xml, "deleted-page")).toThrow(
            /no longer exists/,
        )
        expect(parseFileCount(result.xml)).toBe(2)
    })
    it("rejects stale revision patches atomically", () => {
        const created = create(),
            seen = inspectChipDiagram(created.xml).revision
        const manual = update(created.xml, { pitchX: 60 })
        expect(() =>
            update(manual.xml, { rows: 16 }, { expected_revision: seen }),
        ).toThrow(/changed since/)
        expect(inspectChipDiagram(manual.xml).arrays[0].parameters.rows).toBe(8)
    })
    it("limits model context size while preserving the full editable file", () => {
        const result = create({ rows: 32, columns: 32 })
        const compact = compactChipContext(result.xml)
        expect(compact.length).toBeLessThan(5000)
        expect(compact).toContain(
            "1024 native sites omitted ONLY from this context",
        )
        expect(result.xml).toContain("chipBase=")
        expect(inspectChipDiagram(result.xml).arrays[0].siteCount).toBe(1024)
    }, 20000)
    it("reports geometry problems introduced by native editing", () => {
        const created = create({ rows: 2, columns: 2 }),
            { doc, root } = openPage(created.xml),
            map = byId(root)
        const first = fixtureValue(map.get("chip-array-1-r1c1")),
            other = fixtureValue(map.get("chip-array-1-r2c2"))
        setGeometry(other, geometry(first))
        expect(
            inspectChipDiagram(serialize(doc)).issues.some(
                (i) => i.code === "overlap",
            ),
        ).toBe(true)
    })
})

function parseFileCount(xml: string) {
    return openPage(xml).doc.querySelectorAll("diagram").length
}

describe("legacy architecture migration and CSV mappings", () => {
    it("adds the shared DRAM Bank preset without replacing an existing array", () => {
        const first = create({ rows: 2, columns: 2 })
        const added = executeChipTool(
            "create_chip_architecture",
            { preset: "dram-bank" },
            first.xml,
        )
        const result = inspectChipDiagram(added.xml)
        expect(result.arrays[0].siteCount).toBe(4)
        expect(result.nodes).toHaveLength(
            architecturePreset("dram-bank").nodes.length,
        )
        expect(
            result.nodes.some((node) => node.label?.includes("Row decoder")),
        ).toBe(true)
    })

    it("adds another architecture without reusing existing module or edge ids", () => {
        const first = executeChipTool(
            "create_chip_architecture",
            { diagram: architecturePreset("hbm") },
            "",
        )
        const second = executeChipTool(
            "create_chip_architecture",
            { diagram: architecturePreset("dram-bank") },
            first.xml,
        )
        const ids = elements(openPage(second.xml).root).map((e) =>
            e.getAttribute("id"),
        )
        expect(new Set(ids).size).toBe(ids.length)
        expect(second.xml).toContain("HBM Controller")
        expect(second.xml).toContain("Memory cell array")
    })
    it("arranges container members, names categories and creates an editable legend", () => {
        const created = executeChipTool(
            "create_chip_architecture",
            {
                diagram: {
                    nodes: [
                        {
                            key: "c",
                            text: "DRAM",
                            kind: "container",
                            x: 0,
                            y: 0,
                        },
                        { key: "a", text: "BANK_0", parent: "c", x: 30, y: 80 },
                        {
                            key: "b",
                            text: "BANK_1",
                            parent: "c",
                            x: 220,
                            y: 80,
                        },
                    ],
                },
            },
            "",
        )
        const objects = elements(openPage(created.xml).root),
            container = fixtureValue(
                objects.find((e) => e.getAttribute("chipNodeKey") === "c"),
            )
        const members = objects
            .filter((e) =>
                ["a", "b"].includes(e.getAttribute("chipNodeKey") || ""),
            )
            .map((e) => fixtureValue(e.getAttribute("id")))
        const column = executeChipTool(
            "edit_chip_architecture",
            {
                action: "container_layout",
                ids: [container.getAttribute("id")],
                layout: "column",
            },
            created.xml,
        )
        const map = byId(openPage(column.xml).root)
        expect(geometry(fixtureValue(map.get(members[0]))).x).toBe(
            geometry(fixtureValue(map.get(members[1]))).x,
        )
        expect(geometry(fixtureValue(map.get(members[0]))).y).toBeLessThan(
            geometry(fixtureValue(map.get(members[1]))).y,
        )
        const colored = executeChipTool(
            "edit_chip_architecture",
            {
                action: "categorize",
                ids: members,
                category: "Memory",
                fill: "#DDEEDD",
            },
            column.xml,
        )
        const legend = executeChipTool(
            "edit_chip_architecture",
            { action: "legend" },
            colored.xml,
        )
        expect(legend.xml).toContain('chipCategory="Memory"')
        expect(legend.xml).toContain('chipNodeKind="legend"')
        expect(validateAndFixXml(legend.xml, { strict: true }).valid).toBe(true)
    })
    it("imports actual legacy field names, opaque ids, categories, locks and connections", () => {
        const spec = importChiparch({
            title: "Legacy",
            nodes: [
                {
                    id: "opaque-a",
                    kind: "container",
                    text: "DRAM",
                    x: 100,
                    y: 100,
                    width: 400,
                    height: 300,
                },
                {
                    id: "opaque-b",
                    kind: "block",
                    text: "BANK_00",
                    parent_id: "opaque-a",
                    x: 150,
                    y: 180,
                    category: "Memory",
                    locked: true,
                    text_color: "#112233",
                },
                { id: "opaque-c", kind: "bus_v", text: "Bus", x: 600, y: 100 },
            ],
            edges: [
                { source: "opaque-b", target: "opaque-c", direction: "both" },
            ],
            categories: {
                Memory: { fill: "#DDEEDD", stroke: "#556677", text: "#112233" },
            },
        })
        const result = executeChipTool(
            "create_chip_architecture",
            { diagram: spec },
            "",
        )
        expect(result.xml).toContain('chipCategory="Memory"')
        expect(result.xml).toContain("movable=0")
        expect(result.xml).toContain('chipRoute="orthogonal"')
        expect(validateAndFixXml(result.xml, { strict: true }).valid).toBe(true)
        const root = openPage(result.xml).root
        const child = fixtureValue(
            elements(root).find(
                (e) => e.getAttribute("chipNodeKey") === "opaque-b",
            ),
        )
        expect(geometry(child).x).toBe(50)
    })
    it("creates HBM/DRAM templates as editable nodes and correctly anchored native edges", () => {
        for (const id of ["hbm", "dram-bank", "soc"]) {
            const result = executeChipTool(
                "create_chip_architecture",
                { diagram: architecturePreset(id) },
                "",
            )
            expect(validateAndFixXml(result.xml, { strict: true }).valid).toBe(
                true,
            )
            expect(result.xml).not.toMatch(/NaN|Infinity/)
        }
    })
    it("parses BOM, quoting, CRLF and signal/role/coordinate mappings", () => {
        const parsed = parseSiteCsv(
            '\uFEFFrow,column,signal,role,x,y\r\n1,1,"VDD,IO",power,0,0\r\n2,2,VSS,ground,40,40\r\n',
            { rows: 2, columns: 2 },
        )
        expect(parsed[0]).toMatchObject({
            signal: "VDD,IO",
            role: "power",
            x: 0,
            y: 0,
        })
        expect(parsed[1]).toMatchObject({ row: 2, column: 2, signal: "VSS" })
        expect(() =>
            parseSiteCsv("row,column\n1,1\n1,1", { rows: 2, columns: 2 }),
        ).toThrow(/Duplicate/)
        expect(() =>
            parseSiteCsv("row,column,role\n1,1,INVALID", {
                rows: 2,
                columns: 2,
            }),
        ).toThrow(/Invalid/)
    })
    it("lays out only eligible architecture objects, leaving arrays and locked modules fixed", () => {
        const first = create({ rows: 2, columns: 2 })
        const combined = executeChipTool(
            "create_chip_architecture",
            {
                diagram: {
                    nodes: [
                        { key: "a", text: "A", x: 0, y: 0, locked: true },
                        { key: "b", text: "B", x: 0, y: 30 },
                        {
                            key: "bus",
                            text: "Bus",
                            kind: "bus_v",
                            x: 300,
                            y: 0,
                        },
                    ],
                    edges: [
                        { source: "a", target: "bus" },
                        { source: "b", target: "bus" },
                    ],
                },
            },
            first.xml,
        )
        const before = openPage(combined.xml),
            frozen = fixtureValue(
                elements(before.root).find(
                    (e) => e.getAttribute("chipNodeKey") === "a",
                ),
            )
        const arranged = executeChipTool(
            "edit_chip_architecture",
            { action: "layout" },
            combined.xml,
        )
        expect(JSON.parse(arranged.output).moved).toBeGreaterThan(0)
        expect(geometry(groupOf(arranged.xml))).toEqual(
            geometry(groupOf(combined.xml)),
        )
        expect(
            geometry(
                fixtureValue(
                    byId(openPage(arranged.xml).root).get(
                        fixtureValue(frozen.getAttribute("id")),
                    ),
                ),
            ),
        ).toEqual(geometry(frozen))
    })
})

it("quotes two terminals of the same actual architecture wire after native hand edits", () => {
    const created = executeChipTool(
        "place_architecture_preset",
        { preset: "dram-bank" },
        "",
    )
    const receipt = JSON.parse(created.output),
        edge = receipt.connections[0]
    expect(receipt.verifiedExample).toEqual({
        wireId: edge.id,
        statement: edge.statement,
    })
    expect(edge.statement).toContain(
        edge.sourceLabel + " [" + edge.source + "]",
    )
    expect(edge.statement).toContain(
        edge.targetLabel + " [" + edge.target + "]",
    )
    const { root, doc } = openPage(created.xml),
        ids = byId(root)
    const wire = cell(fixtureValue(ids.get(edge.id))),
        target = receipt.connections.find(
            (e: { target: string }) => e.target !== edge.target,
        ).target
    setLabel(fixtureValue(ids.get(target)), "Hand target")
    wire.setAttribute("target", target)
    wire.setAttribute("style", "startArrow=block;endArrow=none;")
    const updated = JSON.parse(
        executeChipTool("inspect_chip_architecture", {}, serialize(doc)).output,
    )
    expect(updated.verifiedExample.statement).toContain(
        "← Hand target [" + target + "]",
    )
    expect(updated.verifiedExample.statement).not.toContain(
        "[" + edge.target + "]",
    )
    expect(
        JSON.parse(executeChipTool("inspect_chip_architecture", {}, "").output)
            .verifiedExample,
    ).toBeNull()
})
