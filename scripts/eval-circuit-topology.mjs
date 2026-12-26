import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import { inflateRawSync } from "node:zlib"
import { JSDOM } from "jsdom"

export async function customMaskedLibrary() {
    if (process.env.CHIP_EVAL_CUSTOM_FIXTURE) {
        return JSON.parse(
            await fs.readFile(process.env.CHIP_EVAL_CUSTOM_FIXTURE, "utf8"),
        )
    }
    const file = JSON.parse(
        await fs.readFile(
            new URL(
                "../examples/chip/masked-write.chiplib.json",
                import.meta.url,
            ),
            "utf8",
        ),
    )
    file.modules[0].id = "private-lab/" + randomUUID()
    file.modules[0].version = "2.4.1"
    return file
}

// Inspect the exported native cells independently of the workbench tools.
export function verifyMaskedDrawing(xml, definition, bits, topology) {
    const parse = (s) =>
        new JSDOM(s, { contentType: "text/xml" }).window.document
    const page = parse(xml).querySelector("diagram")
    assert.ok(page, "expected a saved .drawio page")
    const graph =
        page.querySelector("root") ??
        parse(
            decodeURIComponent(
                inflateRawSync(
                    Buffer.from(page.textContent.trim(), "base64"),
                ).toString(),
            ),
        ).querySelector("root")
    const nodes = [...graph.children].map((value) => {
        const cell =
            value.localName === "mxCell" ? value : value.querySelector("mxCell")
        return {
            id: value.getAttribute("id") || cell.getAttribute("id"),
            value,
            cell,
            parent: cell.getAttribute("parent"),
            kind: value.getAttribute("chipKind"),
        }
    })
    const lookup = new Map(nodes.map((n) => [n.id, n]))
    assert.equal(lookup.size, nodes.length)
    const stages = nodes.filter((n) => n.kind === "module")
    const outer = []
    const members = new Map(stages.map((n) => [n.id, []]))
    const stageCount = topology === "branch" ? 4 : 3
    assert.equal(stages.length, stageCount, "unexpected count of custom stages")
    const devices = nodes.filter((n) => n.kind === "device")
    assert.equal(devices.length, stageCount * definition.devices.length)
    for (const stage of stages) {
        assert.equal(stage.value.getAttribute("chipLibraryId"), definition.id)
        assert.equal(
            stage.value.getAttribute("chipLibraryVersion"),
            definition.version,
        )
        assert.equal(Number(stage.value.getAttribute("chipBits")), bits)
        const used = devices.filter((d) => d.parent === stage.id)
        assert.equal(used.length, definition.devices.length)
        for (const device of definition.devices) {
            const actual = used.find(
                (d) => d.value.getAttribute("label") === device.label,
            )
            assert.ok(actual, device.label)
            const config = JSON.parse(actual.value.getAttribute("chipConfig"))
            assert.equal(config.type, device.config.type)
            assert.equal(
                config.bits,
                device.config.bits === "$bits" ? bits : device.config.bits,
            )
        }
        for (const port of definition.ports) {
            const pin = nodes.find(
                (n) =>
                    n.parent === stage.id &&
                    n.value.getAttribute("chipPin") === port.key,
            )
            assert.ok(pin, port.key)
            assert.equal(
                Number(pin.value.getAttribute("chipBits")),
                port.bits === "$bits" ? bits : port.bits,
            )
            assert.equal(
                pin.value.getAttribute("chipDirection"),
                port.direction,
            )
        }
    }
    const end = (pinId) => {
        const pin = lookup.get(pinId)
        assert.equal(
            pin?.kind,
            "pin",
            "all wires must be attached to native pins",
        )
        const owner = lookup.get(pin.parent)
        const key = pin.value.getAttribute("chipPin")
        const stem =
            owner.kind === "module"
                ? "self"
                : definition.devices.find(
                      (d) => d.label === owner.value.getAttribute("label"),
                  )?.key
        assert.ok(stem)
        return {
            ref: stem + "." + key,
            bits: Number(pin.value.getAttribute("chipBits")),
            stage: owner.kind === "module" ? owner.id : owner.parent,
            boundary: stem === "self",
        }
    }
    const wires = nodes.filter((n) => n.cell.getAttribute("edge") === "1")
    for (const w of wires) {
        const a = end(w.cell.getAttribute("source")),
            b = end(w.cell.getAttribute("target"))
        assert.equal(a.bits, b.bits, "wire endpoints must agree on width")
        if (a.stage === b.stage) members.get(a.stage).push(a.ref + "→" + b.ref)
        else {
            assert.ok(a.boundary && b.boundary)
            assert.equal(a.ref, "self.rd_data")
            assert.equal(b.ref, "self.wr_data")
            assert.equal(a.bits, bits)
            outer.push([a.stage, b.stage])
        }
    }
    const expected = definition.wires.map((w) => w.from + "→" + w.to).sort()
    for (const actual of members.values())
        assert.deepEqual(actual.sort(), expected)
    assert.equal(outer.length, stageCount - 1)
    const sources = stages.filter(
        (s) => !outer.some(([, target]) => target === s.id),
    )
    assert.equal(sources.length, 1)
    const reached = new Set([sources[0].id])
    for (const _ of stages)
        for (const [a, b] of outer) if (reached.has(a)) reached.add(b)
    assert.equal(reached.size, stageCount)
    const destinations = (id) =>
        outer.filter(([a]) => a === id).map(([, b]) => b)
    assert.deepEqual(
        stages.map((s) => destinations(s.id).length).sort(),
        topology === "branch" ? [0, 0, 1, 2] : [0, 1, 1],
    )
    assert.equal(
        destinations(sources[0].id).length,
        topology === "branch" ? 2 : 1,
    )
    return {
        topology,
        bits,
        libraryId: definition.id,
        version: definition.version,
        instances: stages.map((s) => s.id),
        devices: devices.length,
        internalWires: stageCount * expected.length,
        externalWires: outer,
        totalWires: wires.length,
    }
}
