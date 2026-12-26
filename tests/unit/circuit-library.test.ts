import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
    compactChipContext,
    executeChipTool,
    pageRevision,
} from "@/packages/chip-core/engine.ts"
import {
    type CircuitLibraryStore,
    type LibraryModule,
    libraryFile,
    libraryKey,
    newLibraryModules,
    parseLibrary,
} from "@/packages/chip-core/library-format.ts"
import {
    runWorkbenchTool,
    verifyPlacedModules,
} from "@/packages/chip-core/workbench-tools.ts"
import { openPage, serialize } from "@/packages/chip-core/xml.ts"
import { fixtureValue } from "../fixture-value"

const example = readFileSync("examples/chip/read-stage.chiplib.json", "utf8")
function memory() {
    let all: LibraryModule[] = []
    return {
        async list() {
            return all
        },
        async add(items) {
            const add = newLibraryModules(all, items)
            all = [...all, ...add]
            return add.length
        },
    } satisfies CircuitLibraryStore
}
const inspect = (xml: string, id?: string) =>
    JSON.parse(executeChipTool("inspect_circuit", { id }, xml).output)
const read = (x: { output: string }) => JSON.parse(x.output)
const edit = (ops: object[], xml = "", modules: LibraryModule[] = []) =>
    executeChipTool("edit_circuit", { operations: ops }, xml, null, modules)
describe("portable programmable circuit library", () => {
    it("draws a masked write pipeline with an actual feedback path and a data tap", async () => {
        const lib = parseLibrary(
            readFileSync("examples/chip/masked-write.chiplib.json", "utf8"),
        ).modules
        const place = (wiring: object) =>
            executeChipTool(
                "place_circuit_module",
                {
                    source: "library",
                    module_id: lib[0].id,
                    bits: 32,
                    count: 4,
                    ...wiring,
                },
                "",
                null,
                lib,
            )
        const result = place({
            data_paths: [
                [1, 2, 3],
                [1, 4],
                [1, 2],
            ],
        })
        const receipt = read(result),
            verified = verifyPlacedModules(result.xml, null, receipt)
        expect(verified.ok).toBe(true)
        const connections = read(
            executeChipTool(
                "inspect_circuit",
                { view: "connections" },
                result.xml,
            ),
        )
        expect(connections.warnings).toEqual([])
        expect(connections.total).toBe(3)
        expect(
            connections.connections.map((w: any) => [
                w.from.module,
                w.from.pin,
                w.to.module,
                w.to.pin,
                w.from.bits,
            ]),
        ).toEqual(
            [
                [1, 2],
                [2, 3],
                [1, 4],
            ].map(([a, b]) => [
                receipt.instances[a - 1].id,
                "rd_data",
                receipt.instances[b - 1].id,
                "wr_data",
                32,
            ]),
        )
        expect(inspect(result.xml).devices).toHaveLength(16)
        expect(inspect(result.xml).wires).toHaveLength(39)
        expect(() =>
            place({
                data_paths: [
                    [1, 2, 3],
                    [4, 3],
                ],
            }),
        ).toThrow(/one driver/)
        expect(() => place({ data_paths: [[1, 5]] })).toThrow(/indices/)
        expect(() =>
            place({
                data_paths: [[1, 2]],
                chain: { output_pin: "rd_data", input_pin: "wr_data" },
            }),
        ).toThrow(/one wiring/)
    })
    it("requires explicit links for ambiguous data ports and rejects invalid named endpoints", () => {
        const place = (options: object) =>
            executeChipTool(
                "place_circuit_module",
                { module_id: "half-adder", count: 3, ...options },
                "",
            )
        expect(() =>
            place({
                data_paths: [
                    [1, 2],
                    [1, 3],
                ],
            }),
        ).toThrow(/explicit links/)
        const args = read(
            executeChipTool(
                "get_chip_catalog",
                { category: "module", query: "half-adder" },
                "",
            ),
        ).entries[0]
        const out = args.ports.find((p: any) => p.direction === "out").key
        const input = args.ports.find((p: any) => p.direction === "in").key
        const links = [2, 3].map((to) => ({
            from: 1,
            to,
            output_pin: out,
            input_pin: input,
        }))
        const good = place({ links })
        expect(verifyPlacedModules(good.xml, null, read(good)).ok).toBe(true)
        expect(() =>
            place({ links: [{ ...links[0], input_pin: out }] }),
        ).toThrow(/Actual ports/)
    })

    it("lets callers pin an older version or resolve the numerically newest installed definition", async () => {
        const [first] = parseLibrary(example).modules,
            store = memory()
        const versions = [
            { ...first, version: "2.9.0" },
            { ...first, version: "2.10.0" },
            { ...first, version: "2.1.0" },
        ]
        await runWorkbenchTool(
            "circuit_library",
            {
                action: "import",
                library: JSON.stringify(libraryFile(versions)),
            },
            "",
            null,
            store,
        )
        const place = (version?: string) =>
            runWorkbenchTool(
                "place_circuit_module",
                { source: "library", module_id: first.id, version },
                "",
                null,
                store,
            )
        expect(read(await place()).instances[0].version).toBe("2.10.0")
        expect(read(await place("2.1.0")).instances[0].version).toBe("2.1.0")
    })
    it("installs repeatably, discovers a callable interface, wires two independent instances and preserves their version", async () => {
        const store = memory()
        const install = () =>
            runWorkbenchTool(
                "circuit_library",
                { action: "import", library: example },
                "",
                null,
                store,
            )
        expect(read(await install()).added).toBe(1)
        expect(read(await install()).added).toBe(0)
        const catalog = read(
            await runWorkbenchTool(
                "get_chip_catalog",
                { query: "memory/read-stage" },
                "",
                null,
                store,
            ),
        )
        const entry = catalog.entries[0]
        expect(entry.ports.map((p: any) => [p.key, p.bits])).toEqual([
            ["dq", "$bits"],
            ["clk", 1],
            ["q", "$bits"],
        ])
        expect(entry.call.tool).toBe("place_circuit_module")
        const op = {
            op: "insert_library",
            module_id: entry.call.arguments.module_id,
            version: entry.call.arguments.version,
        }
        const r = edit(
            [
                { ...op, bits: 16, as: "@a" },
                { ...op, bits: 16, as: "@b" },
                {
                    op: "connect",
                    source: { device: "@a", pin: "q" },
                    target: { device: "@b", pin: "dq" },
                },
            ],
            "",
            await store.list(),
        )
        const s = inspect(r.xml),
            ids = read(r).results.map((x: any) => x.id)
        expect(s.warnings).toEqual([])
        expect(s.wires).toHaveLength(7)
        expect(s.devices.map((d: any) => d.config.bits)).toEqual([16, 16])
        expect(
            new Set(s.modules.flatMap((m: any) => m.pins.map((p: any) => p.id)))
                .size,
        ).toBe(6)
        expect(s.modules[0]).toMatchObject({
            libraryId: "memory/read-stage",
            libraryVersion: "1.0.0",
        })
        expect(s.modules[1].label).toBe("读数据寄存级2")
        const tweaked = edit(
            [{ op: "configure_module", id: ids[0], bits: 32 }],
            r.xml,
        )
        expect(
            inspect(tweaked.xml, ids[0]).modules[0].pins.map(
                (p: any) => p.bits,
            ),
        ).toEqual([32, 1, 32])
        expect(inspect(tweaked.xml, ids[1]).devices[0].config.bits).toBe(16)
        const { library } = read(
            await runWorkbenchTool(
                "circuit_library",
                { action: "export" },
                "",
                null,
                store,
            ),
        )
        expect(parseLibrary(JSON.stringify(library)).modules).toEqual(
            await store.list(),
        )
    })
    it("captures arbitrary selections, publishes cut or unused pins, preserves hand placement and excludes external devices", async () => {
        const r = edit([
            {
                op: "create",
                as: "@a",
                config: { type: "NOT", bits: 8 },
                x: 510,
                y: 230,
                label: "Gate",
                rotation: 90,
            },
            {
                op: "create",
                as: "@b",
                config: { type: "BUF", bits: 8 },
                x: 760,
                y: 262,
                label: "Buffer",
            },
            {
                op: "create",
                as: "@c",
                config: { type: "BUF", bits: 8 },
                x: 1050,
                y: 280,
                label: "Other",
            },
            {
                op: "connect",
                source: { device: "@a", pin: "out1" },
                target: { device: "@b", pin: "in1" },
                label: "internal",
                points: [{ x: 690, y: 320 }],
            },
            {
                op: "connect",
                source: { device: "@b", pin: "out1" },
                target: { device: "@c", pin: "in1" },
            },
        ])
        const ids = read(r)
                .results.slice(0, 2)
                .map((x: any) => x.id),
            store = memory()
        const cap = await runWorkbenchTool(
            "circuit_library",
            {
                action: "capture",
                module_id: "lab/buffer",
                name: "我的缓冲",
                ids,
            },
            r.xml,
            null,
            store,
        )
        expect(cap.changed).toBe(false)
        expect(cap.xml).toBe(r.xml)
        const m = (await store.list())[0]
        expect(m.ports.map((p) => [p.key, p.direction])).toEqual([
            ["in1", "in"],
            ["out1", "out"],
        ])
        expect(m.devices).toHaveLength(2)
        expect(m.wires).toHaveLength(3)
        expect(m.wires.find((w) => w.label === "internal")?.points).toEqual([
            { x: 250, y: 135 },
        ])
        const rr = edit(
            [{ op: "insert_library", module_id: m.id, bits: 4 }],
            "",
            [m],
        )
        const ss = inspect(rr.xml)
        expect(
            ss.devices.map((dev: any) => [
                dev.label,
                dev.config.bits,
                dev.rotation,
            ]),
        ).toEqual([
            ["Gate", 4, 90],
            ["Buffer", 4, 0],
        ])
        expect(ss.devices[1].x - ss.devices[0].x).toBe(250)
        expect(
            ss.wires.find((line: any) => line.label === "internal").points,
        ).toEqual([{ x: 250, y: 135 }])
    })
    it("round-trips a hand-edited nested template, with no dependencies on the original user's installed library", async () => {
        const a = edit([
            { op: "insert_module", template: "enabled-register", bits: 8 },
        ])
        const before = inspect(a.xml),
            owner = before.modules[0].id
        const b = edit(
            [{ op: "configure", id: before.devices[0].id, label: "CUSTOM" }],
            a.xml,
        )
        const store = memory()
        await runWorkbenchTool(
            "circuit_library",
            {
                action: "capture",
                module_id: "lab/reg",
                name: "选通",
                ids: [owner, before.devices[0].id],
            },
            b.xml,
            null,
            store,
        )
        const def = (await store.list())[0],
            copy = edit(
                [{ op: "insert_library", module_id: def.id, bits: 12 }],
                "",
                [def],
            )
        expect(
            inspect(copy.xml).devices.map((x: any) => [x.label, x.config.bits]),
        ).toEqual([
            ["CUSTOM", 12],
            ["FF", 12],
        ])
        expect(inspect(copy.xml).warnings).toEqual([])
        const clone = edit(
            [{ op: "create", config: { type: "BUF", bits: 12 } }],
            copy.xml,
        )
        const roots = [
            inspect(clone.xml).modules[0].id,
            inspect(clone.xml).devices.at(-1).id,
        ]
        await runWorkbenchTool(
            "circuit_library",
            {
                action: "capture",
                module_id: "lab/nested",
                name: "组合",
                ids: roots,
            },
            clone.xml,
            null,
            store,
        )
        const nested = fixtureValue((await store.list()).at(-1))
        expect(nested.groups).toHaveLength(1)
        const after = edit(
            [{ op: "insert_library", module_id: nested.id, bits: 16 }],
            "",
            [nested],
        )
        const snap = inspect(after.xml)
        expect(snap.modules).toHaveLength(2)
        expect(snap.devices.map((d: any) => d.config.bits)).toEqual([
            16, 16, 16,
        ])
        expect(snap.warnings).toEqual([])
    })
    it("cascades installed modules with real typed ports, rolls back invalid chains, and checks revisions", async () => {
        const store = memory()
        await runWorkbenchTool(
            "circuit_library",
            { action: "import", library: example },
            "",
            null,
            store,
        )
        const search = read(
            await runWorkbenchTool(
                "get_chip_catalog",
                { category: "module", query: "register" },
                "",
                null,
                store,
            ),
        )
        const args = {
            ...search.entries[0].call.arguments,
            bits: 16,
            count: 3,
            chain: { output_pin: "q", input_pin: "dq" },
        }
        const result = await runWorkbenchTool(
            "place_circuit_module",
            args,
            "",
            null,
            store,
        )
        const data = read(result),
            snap = inspect(result.xml)
        expect(data.instances).toHaveLength(3)
        expect(data.connections).toHaveLength(2)
        expect(
            verifyPlacedModules(result.xml, null, data, args.chain),
        ).toMatchObject({
            ok: true,
            connections: [
                { from: { pin: "q", bits: 16 }, to: { pin: "dq", bits: 16 } },
                { from: { pin: "q" }, to: { pin: "dq" } },
            ],
        })
        const handEdit = edit(
            [{ op: "delete_wire", id: data.connections[0] }],
            result.xml,
        )
        expect(
            verifyPlacedModules(handEdit.xml, null, data, args.chain).ok,
        ).toBe(false)
        expect(data.warnings).toEqual([])
        for (let i = 0; i < 2; i++) {
            const source = data.instances[i].ports.find(
                (p: any) => p.key === "q",
            ).id
            const target = data.instances[i + 1].ports.find(
                (p: any) => p.key === "dq",
            ).id
            expect(snap.wires).toContainEqual(
                expect.objectContaining({
                    id: data.connections[i],
                    source,
                    target,
                }),
            )
        }
        for (const [from, to] of [
            ["absent", "dq"],
            ["q", "clk"],
            ["dq", "q"],
        ]) {
            await expect(
                runWorkbenchTool(
                    "place_circuit_module",
                    { ...args, chain: { output_pin: from, input_pin: to } },
                    result.xml,
                    null,
                    store,
                ),
            ).rejects.toThrow()
        }
        await expect(
            runWorkbenchTool(
                "place_circuit_module",
                { ...args, expected_revision: "old" },
                result.xml,
                null,
                store,
            ),
        ).rejects.toThrow(/changed/)
        expect(inspect(result.xml).modules).toHaveLength(3)
    })
    it("captures a shared external fanout as a single input and keeps both internal loads connected", async () => {
        const r = edit([
            { op: "create", config: { type: "BUF" }, as: "@driver" },
            { op: "create", config: { type: "BUF" }, as: "@a" },
            { op: "create", config: { type: "BUF" }, as: "@b" },
            ...["@a", "@b"].map((device) => ({
                op: "connect",
                source: { device: "@driver", pin: "out1" },
                target: { device, pin: "in1" },
            })),
        ])
        const store = memory(),
            ids = read(r)
                .results.slice(1, 3)
                .map((row: any) => row.id)
        await runWorkbenchTool(
            "circuit_library",
            {
                action: "capture",
                module_id: "team/fanout",
                name: "fanout",
                ids,
            },
            r.xml,
            null,
            store,
        )
        const [module] = await store.list(),
            inputs = module.ports.filter((p) => p.direction === "in")
        expect(inputs).toHaveLength(1)
        expect(
            module.wires.filter((w) => w.from === "self." + inputs[0].key),
        ).toHaveLength(2)
        expect(
            inspect(
                edit([{ op: "insert_library", module_id: module.id }], "", [
                    module,
                ]).xml,
            ).warnings,
        ).toEqual([])
    })
    it("rejects an apparently valid default whose parameter breaks width matching and is atomic across a file", async () => {
        const store = memory(),
            [m] = parseLibrary(example).modules
        const bad = {
            ...m,
            id: "team/broken",
            ports: m.ports.map((p) => (p.key === "dq" ? { ...p, bits: 8 } : p)),
        }
        await expect(
            runWorkbenchTool(
                "circuit_library",
                {
                    action: "import",
                    library: JSON.stringify(libraryFile([m, bad])),
                },
                "",
                null,
                store,
            ),
        ).rejects.toThrow()
        expect(await store.list()).toHaveLength(0)
    })
    it("rejects a malformed or conflicting batch atomically and checks the capture revision", async () => {
        const store = memory(),
            m = parseLibrary(example).modules[0]
        const install = (items: LibraryModule[]) =>
            runWorkbenchTool(
                "circuit_library",
                {
                    action: "import",
                    library: JSON.stringify(libraryFile(items)),
                },
                "",
                null,
                store,
            )
        await install([m])
        await expect(
            install([
                { ...m, id: "new" },
                { ...m, name: "conflict" },
            ]),
        ).rejects.toThrow(/版本号/)
        await expect(
            install([
                { ...m, id: "new" },
                {
                    ...m,
                    id: "broken",
                    wires: [{ from: "bad.q", to: "self.q" }],
                },
            ]),
        ).rejects.toThrow(/未知/)
        await expect(
            install([
                {
                    ...m,
                    id: "cyclic",
                    groups: [{ key: "loop", parent: "loop", ports: [] }],
                },
            ]),
        ).rejects.toThrow(/循环/)
        await expect(
            install([
                { ...m, version: "3.0.0", ports: [m.ports[0], m.ports[0]] },
            ]),
        ).rejects.toThrow(/重复/)
        expect((await store.list()).map(libraryKey)).toEqual([
            "memory/read-stage@1.0.0",
        ])
        await expect(
            runWorkbenchTool(
                "circuit_library",
                {
                    action: "capture",
                    module_id: "z",
                    name: "z",
                    expected_revision: "stale",
                    ids: ["x"],
                },
                "",
                null,
                store,
            ),
        ).rejects.toThrow(/changed/)
        expect(() =>
            parseLibrary(
                example.replace('"formatVersion": 1', '"formatVersion": 99'),
            ),
        ).toThrow()
    })
    it("keeps large circuits inspectable without sending their full pin geometry to a model, and ignores XML formatting in revisions", () => {
        const r = edit(
            Array.from({ length: 35 }, () => ({
                op: "create",
                config: { type: "DFF" },
            })),
        )
        const projected = compactChipContext(r.xml)
        expect(projected).toContain("chipCircuitContext")
        expect(projected.length).toBeLessThan(r.xml.length / 4)
        expect(
            read(executeChipTool("inspect_circuit", { view: "summary" }, r.xml))
                .objects,
        ).toHaveLength(35)
        const p = openPage(r.xml).page,
            rev = pageRevision(p),
            node = fixtureValue(p.querySelector("[chipConfig]")),
            v = fixtureValue(node.getAttribute("label"))
        node.removeAttribute("label")
        node.setAttribute("label", v)
        expect(pageRevision(p)).toBe(rev)
        const noOp = edit(
            [{ op: "configure", id: node.getAttribute("id"), label: v }],
            serialize(p.ownerDocument),
        )
        expect(read(noOp)).toMatchObject({
            changed: false,
            status: "unchanged",
            revision: rev,
        })
    })
})
