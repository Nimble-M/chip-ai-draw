import { describe, expect, it } from "vitest"
import { deviceTypes } from "@/packages/chip-core/circuit-schema.ts"
import { executeChipTool } from "@/packages/chip-core/engine.ts"
import {
    byId,
    cell,
    geometry,
    openPage,
    serialize,
    setGeometry,
    setLabel,
} from "@/packages/chip-core/xml.ts"
import { fixtureValue } from "../fixture-value"

const edit = (operations: object[], xml = "", revision?: string) =>
    executeChipTool(
        "edit_circuit",
        { operations, expected_revision: revision },
        xml,
    )
const inspect = (xml: string, id?: string) =>
    JSON.parse(
        executeChipTool("inspect_circuit", { id, catalog: true }, xml).output,
    )
const create = (type: string, alias: string, extra: object = {}) => ({
    op: "create",
    as: alias,
    config: { type, ...extra },
})
const link = (a: string, p: string, b: string, q: string) => ({
    op: "connect",
    source: { device: a, pin: p },
    target: { device: b, pin: q },
})
const ids = (o: ReturnType<typeof edit>) =>
    JSON.parse(o.output).results.map((r: { id: string }) => r.id)
const topology = (xml: string): string[][] =>
    inspect(xml)
        .wires.map((w: any) => [w.id, w.source, w.target])
        .sort()
describe("native digital circuits", () => {
    it("derives legal ports, gate shapes, clock and reset widths from the catalog", () => {
        const result = edit(deviceTypes.map((t, i) => create(t, "@u" + i)))
        const data = inspect(result.xml)
        expect(data.devices).toHaveLength(13)
        expect(data.catalog.devices.map((d: any) => d.type)).toEqual([
            ...deviceTypes,
        ])
        const gates = data.devices.filter((d: any) =>
            ["AND", "OR", "NAND", "NOR", "XOR", "XNOR"].includes(d.config.type),
        )
        const map = byId(openPage(result.xml).root)
        for (const d of gates)
            expect(
                cell(fixtureValue(map.get(d.id))).getAttribute("style"),
            ).toContain("shape=mxgraph.electrical.logic_gates.logic_gate;")
        const [seq, mux] = inspect(
            edit([
                create("REGISTER", "@r", {
                    bits: 16,
                    reset: true,
                    enable: true,
                    set: true,
                    invertedOutput: true,
                }),
                create("MUX", "@m", { inputs: 4, bits: 8 }),
            ]).xml,
        ).devices
        expect(seq.pins.map((p: any) => [p.key, p.bits])).toEqual([
            ["d", 16],
            ["clk", 1],
            ["q", 16],
            ["qn", 16],
            ["set", 1],
            ["rst", 1],
            ["en", 1],
        ])
        expect(mux.pins.map((p: any) => [p.key, p.bits])).toEqual([
            ["d0", 8],
            ["d1", 8],
            ["d2", 8],
            ["d3", 8],
            ["y", 8],
            ["s0", 1],
            ["s1", 1],
        ])
        for (const cfg of [
            { type: "NOT", inputs: 2 },
            { type: "MUX", inputs: 3 },
            { type: "DFF", outputs: 2 },
            { type: "BUF", reset: true },
            { type: "BLOCK", inputs: 0, outputs: 0 },
        ])
            expect(() => edit([{ op: "create", config: cfg }])).toThrow()
    })
    it("never reassigns or discards an occupied pin; explicit rewiring and batches are atomic", () => {
        const o = edit([
            create("AND", "@a", { inputs: 3 }),
            create("BUF", "@b"),
            link("@b", "out1", "@a", "in3"),
        ])
        const [a, b, wire] = ids(o),
            pins = inspect(o.xml, a).devices[0].pins
        for (const config of [{ inputs: 2 }, { type: "DFF" }])
            expect(() =>
                edit([{ op: "configure", id: a, config }], o.xml),
            ).toThrow(wire)
        const expanded = edit(
            [
                {
                    op: "configure",
                    id: a,
                    config: { type: "NOR", inputs: 4 },
                    pins: [{ key: "in3", name: "EN" }],
                    rotation: 90,
                    mirrorX: true,
                    width: 186,
                    height: 120,
                    x: 300,
                    label: "U1",
                },
            ],
            o.xml,
        )
        const again = inspect(expanded.xml, a).devices[0]
        expect(again.pins.find((p: any) => p.key === "in3")).toMatchObject({
            id: pins[2].id,
            name: "EN",
        })
        expect(topology(expanded.xml)).toEqual(topology(o.xml))
        expect(() =>
            edit(
                [
                    { op: "delete_wire", id: wire },
                    { op: "connect", source: "missing", target: pins[0].id },
                ],
                o.xml,
            ),
        ).toThrow(/operations\[1\]/)
        expect(inspect(o.xml).wires).toHaveLength(1)
        const fixed = edit(
            [
                { op: "wire", id: wire, target: { device: a, pin: "in1" } },
                { op: "configure", id: a, config: { inputs: 2 } },
            ],
            o.xml,
        )
        expect(inspect(fixed.xml).wires[0]).toMatchObject({
            id: wire,
            source: inspect(o.xml, b).devices[0].pins[1].id,
            target: pins[0].id,
        })
        expect(() =>
            edit(
                [{ op: "delete_wire", id: wire }],
                fixed.xml,
                inspect(o.xml).revision,
            ),
        ).toThrow(/changed/)
        expect(
            edit([{ op: "delete_wire", id: wire }], fixed.xml).xml,
        ).not.toContain(wire)
    })
    it("separates branches, data widths, and geometric crossings, retaining native bends during layout", () => {
        const o = edit([
            create("BUF", "@src", { bits: 8 }),
            create("JUNCTION", "@j", { bits: 8 }),
            create("NOT", "@a"),
            create("BLOCK", "@b"),
            link("@src", "out1", "@j", "node"),
            link("@j", "node", "@a", "in1"),
            link("@j", "node", "@b", "in1"),
        ])
        const [source, j, a, b, w] = ids(o)
        const p = edit(
            [
                {
                    op: "configure",
                    id: b,
                    pins: [
                        {
                            key: "in1",
                            name: "DATA",
                            bits: 8,
                            side: "bottom",
                            position: 0.73,
                        },
                    ],
                },
                {
                    op: "wire",
                    id: w,
                    points: [
                        { x: 220, y: 90 },
                        { x: 220, y: 160 },
                    ],
                    label: "DATA",
                },
            ],
            o.xml,
        )
        const before = inspect(p.xml)
        expect(
            before.warnings.filter((i: any) => i.message.includes("位宽")),
        ).toHaveLength(1)
        expect(before.devices[3].pins[0]).toMatchObject({
            name: "DATA",
            bits: 8,
            side: "bottom",
            position: 0.73,
        })
        const { root, doc } = openPage(p.xml),
            map = byId(root)
        setGeometry(fixtureValue(map.get(source)), {
            ...geometry(fixtureValue(map.get(source))),
            x: 850,
        })
        cell(fixtureValue(map.get(j))).setAttribute(
            "style",
            cell(fixtureValue(map.get(j))).getAttribute("style") + "locked=1;",
        )
        const prior = serialize(doc)
        for (const mode of [
            "flow",
            "align-x",
            "align-y",
            "distribute-x",
            "distribute-y",
        ]) {
            const xml = edit(
                [{ op: "layout", ids: [source, j, a], mode }],
                prior,
            ).xml
            expect(topology(xml)).toEqual(topology(prior))
            const after = inspect(xml)
            expect(
                after.wires.map((w: any) => [
                    w.id,
                    w.label,
                    w.source,
                    w.target,
                ]),
            ).toEqual(
                before.wires.map((w: any) => [
                    w.id,
                    w.label,
                    w.source,
                    w.target,
                ]),
            )
            expect(
                after.wires.find((edge: any) => edge.id === w)?.points,
            ).toEqual(before.wires.find((edge: any) => edge.id === w)?.points)
            expect(after.devices.find((d: any) => d.id === b)).toEqual(
                before.devices[3],
            )
            expect(after.devices.find((d: any) => d.id === j).x).toBe(
                before.devices[1].x,
            )
            if (mode === "flow")
                expect(after.devices[0].x).toBeLessThan(after.devices[2].x)
        }
        expect(() => edit([{ op: "layout", mode: "flow" }], p.xml)).toThrow(
            /选区/,
        )
    })
    it.each([
        ["half-adder", 2, 6],
        ["full-adder", 5, 12],
        ["enabled-register", 2, 6],
    ])(
        "inserts, patches and clones all of %s with its actual boundary wiring",
        (template, count, wireCount) => {
            const o = edit([{ op: "insert_module", template, bits: 4 }])
            const m = ids(o)[0],
                snap = inspect(o.xml, m)
            expect(snap.devices).toHaveLength(count as number)
            expect(snap.wires).toHaveLength(wireCount as number)
            expect(snap.warnings).toEqual([])
            const { root, doc } = openPage(o.xml),
                map = byId(root)
            const member = fixtureValue(map.get(snap.devices[0].id))
            setLabel(member, "manual")
            setGeometry(member, { ...geometry(member), x: 199, y: 75 })
            const pruned = edit(
                [
                    { op: "delete_wire", id: snap.wires[0].id },
                    {
                        op: "configure",
                        id: snap.devices[0].id,
                        config: { bits: 7 },
                    },
                ],
                serialize(doc),
            )
            const patched = edit(
                [
                    {
                        op: "configure_module",
                        id: m,
                        bits: 16,
                        label: "ALU",
                        pins: [
                            { key: snap.modules[0].pins[0].key, name: "DATA" },
                        ],
                    },
                ],
                pruned.xml,
            )
            const after = inspect(patched.xml, m)
            expect(after.devices[0]).toMatchObject({
                label: "manual",
                x: 199,
                y: 75,
                config: { bits: 7 },
            })
            expect(after.devices[1].config.bits).toBe(16)
            expect(topology(pruned.xml)).toEqual(topology(patched.xml))
            const copied = edit([{ op: "duplicate", ids: [m] }], patched.xml)
            const mapping = JSON.parse(copied.output).results[0].mapping,
                clone = mapping[m]
            const duplicate = inspect(copied.xml, clone)
            expect(
                duplicate.wires.map((w: any) => [w.source, w.target]),
            ).toEqual(
                after.wires.map((w: any) => [
                    mapping[w.source],
                    mapping[w.target],
                ]),
            )
            const saved = edit(
                [{ op: "configure_module", id: clone, bits: 32 }],
                copied.xml,
            )
            expect(inspect(saved.xml, m).modules[0].bits).toBe(16)
            expect(
                inspect(serialize(openPage(saved.xml).doc), clone).modules[0]
                    .bits,
            ).toBe(32)
        },
    )
})

it("keeps crossing nets separate until explicitly split on a junction", () => {
    const node = (as: string, x: number, y: number) => ({
        op: "create",
        as,
        x,
        y,
        config: { type: "JUNCTION" },
    })
    const separate = edit([
        node("@w", 0, 100),
        node("@e", 200, 100),
        node("@n", 100, 0),
        node("@s", 100, 200),
        link("@w", "node", "@e", "node"),
        link("@n", "node", "@s", "node"),
    ])
    const [west, east, north, south, horizontal, vertical] = ids(separate)
    expect(topology(separate.xml).map((x) => x.slice(1))).toEqual(
        expect.arrayContaining([
            [west, east],
            [north, south],
        ]),
    )
    expect(
        new Set(
            inspect(separate.xml).wires.flatMap((w: any) => [
                w.source,
                w.target,
            ]),
        ).size,
    ).toBe(4)
    const joined = edit(
        [
            node("@center", 100, 100),
            {
                op: "wire",
                id: horizontal,
                target: { device: "@center", pin: "node" },
            },
            {
                op: "wire",
                id: vertical,
                target: { device: "@center", pin: "node" },
            },
            link("@center", "node", east, "node"),
            link("@center", "node", south, "node"),
        ],
        separate.xml,
    )
    expect(inspect(separate.xml).nets).toHaveLength(2)
    expect(inspect(joined.xml).nets).toHaveLength(1)
    const center = ids(joined)[0]
    expect(
        topology(joined.xml).filter((x) => x.slice(1).includes(center)),
    ).toHaveLength(4)
})
it("rewires between scopes without changing the absolute manual bends, leaving the original module copyable", () => {
    const o = edit([
        {
            op: "insert_module",
            template: "half-adder",
            as: "@m",
            x: 150,
            y: 90,
        },
        create("BUF", "@sink"),
    ])
    const [m, sink] = ids(o),
        original = inspect(o.xml, m),
        pin = original.modules[0].pins.find((p: any) => p.key === "sum")
    const edge = original.wires.find((w: any) => w.target === pin.id)
    const fixed = edit(
        [
            { op: "wire", id: edge.id, points: [{ x: 60, y: 78 }] },
            { op: "wire", id: edge.id, target: { device: sink, pin: "in1" } },
        ],
        o.xml,
    )
    const w = inspect(fixed.xml, edge.id).wires[0]
    expect(w).toMatchObject({
        parent: "1",
        source: edge.source,
        points: [{ x: 210, y: 168 }],
    })
    expect(
        inspect(fixed.xml, pin.id).modules[0].pins.some(
            (p: any) => p.id === pin.id,
        ),
    ).toBe(true)
    const cloned = edit([{ op: "duplicate", ids: [m] }], fixed.xml)
    expect(
        inspect(cloned.xml, JSON.parse(cloned.output).results[0].ids[0]).wires,
    ).toHaveLength(5)
})

it("finds distinct output drivers across a chain of junctions", () => {
    const o = edit([
        create("BUF", "@a"),
        create("BUF", "@b"),
        create("JUNCTION", "@j"),
        create("JUNCTION", "@k"),
        link("@a", "out1", "@j", "node"),
        link("@b", "out1", "@k", "node"),
        link("@j", "node", "@k", "node"),
    ])
    const data = inspect(o.xml)
    expect(data.nets).toHaveLength(1)
    expect(data.nets[0].drivers).toHaveLength(2)
    expect(data.warnings).toHaveLength(1)
    expect(data.warnings[0].message).toContain("多个输出驱动")
})

it("numbers new siblings using native labels, keeps fixed labels, and retains semantics when hidden", () => {
    const r = edit([
        { ...create("AND", "@a"), label: "U09", numbered: true },
        { ...create("AND", "@b"), label: "U09", numbered: true },
        { ...create("AND", "@c"), label: "U09", numbered: false },
        link("@a", "out1", "@b", "in1"),
    ])
    const before = inspect(r.xml)
    expect(before.devices.map((d: any) => d.label)).toEqual([
        "U09",
        "U10",
        "U09",
    ])
    const a = before.devices[0],
        pin = a.pins.find((p: any) => p.key === "out1")
    expect(a.showPinNames).toBe(false)
    expect(
        cell(fixtureValue(byId(openPage(r.xml).root).get(pin.id))).getAttribute(
            "style",
        ),
    ).toContain("noLabel=1")
    const v = edit(
        [
            {
                op: "configure",
                id: a.id,
                showPinNames: true,
                pins: [{ key: "out1", name: "READY" }],
            },
        ],
        r.xml,
    )
    const after = inspect(v.xml)
    expect(after.devices[0].pins.find((p: any) => p.id === pin.id).name).toBe(
        "READY",
    )
    expect(after.wires[0].source).toBe(pin.id)
})
it("uses the intended truth tables for memory predecode, column select, byte parity and command qualifier", () => {
    for (const template of [
        "row-decoder-2to4",
        "column-select-4to1",
        "byte-parity",
        "command-gate",
    ]) {
        const result = edit([{ op: "insert_module", template, bits: 1 }])
        const {
            modules: [m],
            devices,
            wires,
            warnings,
        } = inspect(result.xml)
        expect(m.frame).toBe(false)
        expect(warnings).toEqual([])
        const inputs = m.pins.filter((p: any) => p.direction === "in"),
            outputs = m.pins.filter((p: any) => p.direction === "out")
        const parents = new Map<string, any>(
            devices.flatMap((d: any) => d.pins.map((p: any) => [p.id, d])),
        )
        const incoming = new Map<string, string>(
            wires.map((e: any) => [e.target, e.source]),
        )
        for (let v = 0; v < 2 ** inputs.length; v++) {
            const values = new Map<string, number>(
                inputs.map((p: any, i: number) => [p.id, (v >> i) & 1]),
            )
            const read = (pin: string): number => {
                if (values.has(pin)) return fixtureValue(values.get(pin))
                const src = incoming.get(pin)
                if (src) return read(src)
                const d = parents.get(pin)
                const bit = (key: string) =>
                    read(d.pins.find((p: any) => p.key === key).id)
                const out =
                    d.config.type === "NOT"
                        ? 1 - bit("in1")
                        : d.config.type === "AND"
                          ? bit("in1") & bit("in2")
                          : d.config.type === "XOR"
                            ? bit("in1") ^ bit("in2")
                            : bit("d" + bit("s0"))
                values.set(pin, out)
                return out
            }
            const expected =
                template === "row-decoder-2to4"
                    ? [0, 1, 2, 3].map((i) => Number(i === v))
                    : template === "column-select-4to1"
                      ? [(v >> (v >> 4)) & 1]
                      : template === "byte-parity"
                        ? [v.toString(2).replaceAll("0", "").length % 2]
                        : [2, 3, 4].map((i) =>
                              Number(!(v & 1) && !!(v & 2) && !!(v & (1 << i))),
                          )
            expect(outputs.map((p: any) => read(p.id))).toEqual(expected)
        }
    }
})
it("keeps mask logic single-bit and both stages of a read pipeline connected across width edits", () => {
    for (const template of ["masked-write-lane", "read-pipeline"]) {
        const r = edit([{ op: "insert_module", template, frame: false }]),
            before = inspect(r.xml)
        const m = before.modules[0]
        const changed = edit(
            [
                {
                    op: "configure_module",
                    id: m.id,
                    bits: 16,
                    showPinNames: true,
                    frame: true,
                },
            ],
            r.xml,
        )
        const after = inspect(changed.xml)
        expect(topology(changed.xml)).toEqual(topology(r.xml))
        expect(after.warnings).toEqual([])
        expect(after.modules[0]).toMatchObject({
            frame: true,
            showPinNames: true,
            bits: 16,
        })
        expect(
            after.devices
                .filter((d: any) => d.config.type === "DFF")
                .map((d: any) => d.config.bits),
        ).toEqual(template === "read-pipeline" ? [16, 16] : [16])
        expect(
            after.devices
                .filter((d: any) => ["AND", "NOT"].includes(d.config.type))
                .every((d: any) => d.config.bits === 1),
        ).toBe(true)
        const addr = (id: string) => {
            for (const inst of [...after.devices, ...after.modules]) {
                const p = inst.pins.find((p: any) => p.id === id)
                if (p)
                    return (inst.id === m.id ? "IO" : inst.label) + "." + p.key
            }
        }
        const connections = after.wires.map(
            (w: any) => addr(w.source) + ">" + addr(w.target),
        )
        expect(connections).toEqual(
            expect.arrayContaining(
                template === "read-pipeline"
                    ? [
                          "RD0.q>RD1.d",
                          "IO.clk>RD0.clk",
                          "IO.clk>RD1.clk",
                          "RD1.q>IO.rdata",
                      ]
                    : [
                          "IO.mask>NM.in1",
                          "NM.out1>WEN.in1",
                          "IO.we>WEN.in2",
                          "WEN.out1>HOLD.s0",
                          "REG.q>HOLD.d0",
                          "IO.d>HOLD.d1",
                          "HOLD.y>REG.d",
                      ],
            ),
        )
    }
})
