import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { executeChipTool } from "@/packages/chip-core/engine"
import {
    allModules,
    collectionCounts,
    editCollections,
    favorites,
    migrateCollections,
} from "@/packages/chip-core/library-collections"
import {
    libraryFile,
    parseLibrary,
    resolveLibraryModule,
} from "@/packages/chip-core/library-format"
import { runWorkbenchTool } from "@/packages/chip-core/workbench-tools"
import {
    absoluteGeometry,
    byId,
    cell,
    openPage,
    parentId,
} from "@/packages/chip-core/xml"
import { fixtureValue } from "../fixture-value"

const sample = parseLibrary(
    readFileSync("examples/chip/read-stage.chiplib.json", "utf8"),
).modules[0]
it("migrates old libraries and enforces portable capacity and global immutable versions across memberships", () => {
    const many = Array.from({ length: 257 }, (_, i) => ({
        ...sample,
        id: "m" + i,
    }))
    const state = migrateCollections(many)
    expect(state.map((c) => c.modules.length)).toEqual([256, 1])
    expect(() =>
        editCollections(state, {
            action: "install",
            collection: favorites,
            modules: [{ ...sample, id: "another" }],
        }),
    ).toThrow("256")
    expect(() =>
        editCollections(state, {
            action: "install",
            collection: { id: "shared", name: "共享" },
            modules: [{ ...many[0], name: "different" }],
        }),
    ).toThrow("版本号")
    const shared = editCollections(state, {
        action: "install",
        collection: { id: "shared", name: "共享" },
        modules: [
            many[0],
            { ...many[0], version: "1.10.0" },
            { ...many[0], version: "1.2.0" },
        ],
    }).collections
    expect(collectionCounts(allModules(shared))).toEqual({
        modules: 257,
        versions: 259,
    })
    expect(
        resolveLibraryModule(fixtureValue(shared.at(-1)).modules, "m0").version,
    ).toBe("1.10.0")
    const empty = parseLibrary(
        JSON.stringify(libraryFile([], { id: "empty", name: "空库" })),
    )
    expect(empty.formatVersion).toBe(2)
})
it("exports an ordinary selection including native group children and internal wires, remaps repeated insertions at their requested coordinates", async () => {
    const source =
        '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="nest" parent="1" vertex="1" style="group"><mxGeometry x="100" y="60" width="250" height="80" as="geometry"/></mxCell><mxCell id="a" parent="nest" vertex="1" value="Lane"><mxGeometry x="10" y="20" width="40" height="20" as="geometry"/></mxCell><mxCell id="b" parent="nest" vertex="1" value="PHY"><mxGeometry x="0.5" y="0.25" relative="1" width="50" height="25" as="geometry"><mxPoint as="offset" x="15" y="2"/></mxGeometry></mxCell><mxCell id="w" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell><mxCell id="outside" parent="1" vertex="1"><mxGeometry as="geometry"/></mxCell><mxCell id="outside-wire" parent="1" edge="1" source="b" target="outside"/></root></mxGraphModel>'
    const store = {
        list: async () => [],
        add: async () => {
            throw Error("export must not install")
        },
    }
    const args = {
        action: "export_selection",
        ids: ["a", "b"],
        module_id: "team/phy",
        name: "PHY fragment",
    }
    const lib = JSON.parse(
        (await runWorkbenchTool("circuit_library", args, source, null, store))
            .output,
    ).library
    const defs = parseLibrary(JSON.stringify(lib)).modules
    expect(defs[0].drawing).not.toContain("outside")
    const op = { op: "insert_library", module_id: "team/phy", version: "1.0.0" }
    const r = executeChipTool(
        "edit_circuit",
        {
            operations: [
                { ...op, x: 400, y: 150 },
                { ...op, x: 800, y: 150 },
            ],
        },
        "",
        null,
        defs,
    )
    const map = byId(openPage(r.xml).root),
        edges = [...map.values()].filter(
            (e) => cell(e).getAttribute("edge") === "1",
        )
    expect(edges).toHaveLength(2)
    for (const [i, e] of edges.entries()) {
        const a = fixtureValue(
                map.get(fixtureValue(cell(e).getAttribute("source"))),
            ),
            b = fixtureValue(
                map.get(fixtureValue(cell(e).getAttribute("target"))),
            )
        expect(parentId(a)).toBe(parentId(b))
        expect(absoluteGeometry(b, map)).toMatchObject({
            x: 530 + i * 400,
            y: 152,
        })
        expect(absoluteGeometry(a, map)).toMatchObject({
            x: 400 + i * 400,
            y: 150,
        })
        expect(map.get(parentId(a))?.getAttribute("chipLibraryVersion")).toBe(
            "1.0.0",
        )
    }
})
