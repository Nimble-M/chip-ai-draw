import { describe, expect, it } from "vitest"
import { executeChipTool } from "@/packages/chip-core/engine.ts"
import {
    arrangeNodes,
    stableLayeredLayout,
} from "@/packages/chip-core/layout.ts"
import { routeEdge, segmentHits } from "@/packages/chip-core/routing.ts"
import { openPage, serialize } from "@/packages/chip-core/xml.ts"
import { editDiagram } from "@/packages/mcp-server/src/edit-diagram.ts"
import { prepareNewDiagram } from "@/packages/mcp-server/src/new-diagram.ts"
import { fixtureValue } from "../fixture-value"

describe("ported chip layout and joint bus ports", () => {
    it("reduces crossings deterministically and handles feedback safely", () => {
        const ordered = ["lt", "lb", "rt", "rb"],
            pairs: [string, string][] = [
                ["lt", "rb"],
                ["lb", "rt"],
            ]
        const first = stableLayeredLayout(ordered, pairs),
            again = stableLayeredLayout(ordered, pairs)
        expect(first).toEqual(again)
        expect(first.crossingsBefore).toBe(1)
        expect(first.crossingsAfter).toBe(0)
        expect(
            stableLayeredLayout(
                ["a", "b", "c"],
                [
                    ["a", "b"],
                    ["b", "c"],
                    ["c", "a"],
                ],
            ).layers,
        ).toEqual([["a"], ["b"], ["c"]])
    })
    it("rejects regressions for long edges and keeps a 200-node graph interactive", () => {
        const ordered = Array.from(
            { length: 200 },
            (_, i) => `n${String(i).padStart(3, "0")}`,
        )
        const pairs: [string, string][] = []
        for (let i = 0; i < 180; i++)
            for (const offset of [5, 11, 19])
                if (i + offset < 200)
                    pairs.push([ordered[i], ordered[i + offset]])
        const start = performance.now(),
            result = stableLayeredLayout(ordered, pairs)
        expect(result.layers.flat()).toHaveLength(200)
        expect(result.crossingsAfter).toBeLessThanOrEqual(
            result.crossingsBefore,
        )
        expect(performance.now() - start).toBeLessThan(2000)
    })
    it("coordinates ports along a vertical bus and yields a single straight segment", () => {
        const module = {
            id: "module",
            kind: "block",
            x: 0,
            y: 50,
            width: 140,
            height: 64,
        }
        const bus = {
            id: "bus",
            kind: "bus_v",
            x: 240,
            y: 0,
            width: 28,
            height: 300,
        }
        const forward = routeEdge(module, bus),
            backward = routeEdge(bus, module)
        expect(forward.points).toHaveLength(2)
        expect(forward.start[1]).toBe(forward.end[1])
        expect(backward.points).toHaveLength(2)
        expect(backward.start[1]).toBe(backward.end[1])
    })
    it("avoids intermediate modules before optimizing bends and route length", () => {
        const a = { id: "a", kind: "block", x: 0, y: 0, width: 100, height: 60 }
        const b = {
            id: "b",
            kind: "block",
            x: 400,
            y: 0,
            width: 100,
            height: 60,
        }
        const obstacle = {
            id: "o",
            kind: "block",
            x: 200,
            y: -20,
            width: 80,
            height: 100,
        }
        const result = routeEdge(a, b, [a, b, obstacle])
        expect(result.collisions).toBe(0)
        for (let i = 1; i < result.points.length; i++)
            expect(
                segmentHits(result.points[i - 1], result.points[i], obstacle),
            ).toBe(false)
    })
    it("extends only the long axis of a bus and preserves locked node geometry", () => {
        const bus = {
            id: "bus",
            kind: "bus_v",
            x: 300,
            y: 0,
            width: 28,
            height: 50,
        }
        const modules = Array.from({ length: 4 }, (_, i) => ({
            id: `m${i}`,
            kind: "block",
            x: 0,
            y: i * 90,
            width: 140,
            height: 64,
        }))
        const result = arrangeNodes(
            [...modules, bus],
            modules.map((m) => [m.id, "bus"]),
        )
        expect(
            fixtureValue(result.nodes.find((n) => n.id === "bus")).width,
        ).toBe(28)
        expect(
            fixtureValue(result.nodes.find((n) => n.id === "bus")).height,
        ).toBeGreaterThanOrEqual(4 * 64 + 3 * 28)
        const locked = { ...modules[0], locked: true }
        expect(
            arrangeNodes([locked, bus], [[locked.id, bus.id]]).nodes.find(
                (n) => n.id === locked.id,
            ),
        ).toEqual(locked)
    })
})

describe("agent flowchart routing", () => {
    const shape = (id: string, x: number, y: number, style = "") =>
        `<mxCell id="${id}" style="${style}" x="${x}" y="${y}" w="100" h="64"/>`
    const edge = (id: string, s: string, t: string) =>
        `<mxCell id="${id}" source="${s}" target="${t}" value="${id}" chipRoute="orthogonal"/>`
    const flow = prepareNewDiagram(
        [
            shape("left", 0, 0, "rhombus"),
            shape("right", 360, 0),
            shape("below", 0, 180),
            shape("barrier", 180, -15),
            edge("out", "left", "right"),
            edge("back", "right", "left"),
            edge("down", "left", "below"),
            edge("up", "below", "left"),
            edge("parallel", "left", "below"),
            edge("self", "below", "below"),
        ].join(""),
    )
    function routing(xml: string) {
        return JSON.parse(
            executeChipTool("inspect_chip_architecture", {}, xml).output,
        ).routing
    }
    it("routes facing and same-column ports, separates tracks, and positions labels after edits", () => {
        if (!flow.ok) throw new Error(flow.error)
        expect(routing(flow.xml)).toEqual({ measuredEdges: 6, violations: [] })
        const root = openPage(flow.xml).root
        for (const [id, exit, entry] of [
            ["out", 1, 0],
            ["back", 0, 1],
            ["down", 1, 1],
            ["up", 1, 1],
        ]) {
            const style = fixtureValue(
                root.querySelector(`[id="${id}"]`),
            ).getAttribute("style")
            expect(style).toContain(`exitX=${exit};`)
            expect(style).toContain(`entryX=${entry};`)
        }
        const edit = editDiagram(
            flow.xml,
            [
                {
                    operation: "update",
                    cell_id: "right",
                    new_xml: shape("right", -280, 80),
                },
            ],
            {},
        )
        if (!edit.ok) throw new Error(edit.errors.join(","))
        expect(routing(edit.xml).violations).toEqual([])
        expect(
            fixtureValue(
                openPage(edit.xml).root.querySelector('[id="out"]'),
            ).getAttribute("style"),
        ).toContain("exitX=0;")
    })
    it("measures persisted bends, shared segments, terminal sides and label positions", () => {
        if (!flow.ok) throw new Error(flow.error)
        const { doc, root } = openPage(flow.xml)
        const out = fixtureValue(root.querySelector('[id="out"]')),
            copy = out.cloneNode(true) as Element
        copy.setAttribute("id", "copied")
        root.appendChild(copy)
        const down = fixtureValue(root.querySelector('[id="down"]'))
        down.setAttribute(
            "style",
            fixtureValue(down.getAttribute("style")).replace(
                "exitX=1",
                "exitX=0",
            ),
        )
        fixtureValue(down.querySelector('mxPoint[as="offset"]')).setAttribute(
            "y",
            "20",
        )
        const findings = routing(serialize(doc)).violations
        expect(findings).toContainEqual(
            expect.objectContaining({
                edgeId: "down",
                wrongSide: true,
                misplacedLabel: true,
            }),
        )
        expect(
            findings.find((v: { edgeId: string }) => v.edgeId === "copied")
                .sharedPixels,
        ).toBeGreaterThan(0)
        fixtureValue(out.querySelector('Array[as="points"]')).remove()
        expect(
            routing(serialize(doc)).violations.find(
                (v: { edgeId: string }) => v.edgeId === "out",
            ).shapeHits,
        ).toBeGreaterThan(0)
    })
})
