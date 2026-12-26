import type { Pin } from "./circuit-devices.ts"
import {
    editDevice,
    editWire,
    validatePinEdits,
    writePin,
} from "./circuit-edit.ts"
import {
    type CircuitGraph,
    configOf,
    freshId,
    kind,
    patchStyle,
    pinDetails,
} from "./circuit-graph.ts"
import type {
    CircuitOperation,
    DeviceType,
    ModuleType,
} from "./circuit-schema.ts"
import { defaultModuleBits, fixedModuleBits } from "./circuit-schema.ts"
import { requiredEntry, requiredValue } from "./required.ts"
import { cell, cellId, makeCell, setLabel } from "./xml.ts"

type Template = {
    inputs: string[]
    outputs: string[]
    size: [number, number]
    devices: [string, DeviceType, number, number][]
    controls?: string[]
    wires: [string, string][]
}
const templates: Record<ModuleType, Template> = {
    "row-decoder-2to4": {
        inputs: ["a0", "a1"],
        outputs: ["wl0", "wl1", "wl2", "wl3"],
        size: [600, 502],
        devices: [
            ["N0", "NOT", 100, 78],
            ["N1", "NOT", 100, 318],
            ["W0", "AND", 360, 40],
            ["W1", "AND", 360, 150],
            ["W2", "AND", 360, 260],
            ["W3", "AND", 360, 370],
        ],
        wires: [
            ["a0", "N0.in1"],
            ["a1", "N1.in1"],
            ["N0.out1", "W0.in1"],
            ["N1.out1", "W0.in2"],
            ["a0", "W1.in1"],
            ["N1.out1", "W1.in2"],
            ["N0.out1", "W2.in1"],
            ["a1", "W2.in2"],
            ["a0", "W3.in1"],
            ["a1", "W3.in2"],
            ["W0.out1", "wl0"],
            ["W1.out1", "wl1"],
            ["W2.out1", "wl2"],
            ["W3.out1", "wl3"],
        ],
    },
    "column-select-4to1": {
        inputs: ["d0", "d1", "d2", "d3", "s0", "s1"],
        outputs: ["dq"],
        size: [630, 390],
        devices: [
            ["L0", "MUX", 130, 58],
            ["L1", "MUX", 130, 220],
            ["COL", "MUX", 385, 136],
        ],
        wires: [
            ["d0", "L0.d0"],
            ["d1", "L0.d1"],
            ["d2", "L1.d0"],
            ["d3", "L1.d1"],
            ["s0", "L0.s0"],
            ["s0", "L1.s0"],
            ["L0.y", "COL.d0"],
            ["L1.y", "COL.d1"],
            ["s1", "COL.s0"],
            ["COL.y", "dq"],
        ],
    },
    "masked-write-lane": {
        inputs: ["d", "mask", "we", "clk"],
        outputs: ["q"],
        size: [930, 372],
        devices: [
            ["NM", "NOT", 100, 144],
            ["WEN", "AND", 306, 197],
            ["HOLD", "MUX", 535, 75],
            ["REG", "DFF", 735, 75],
        ],
        controls: ["NM", "WEN"],
        wires: [
            ["mask", "NM.in1"],
            ["NM.out1", "WEN.in1"],
            ["we", "WEN.in2"],
            ["WEN.out1", "HOLD.s0"],
            ["d", "HOLD.d1"],
            ["REG.q", "HOLD.d0"],
            ["HOLD.y", "REG.d"],
            ["clk", "REG.clk"],
            ["REG.q", "q"],
        ],
    },
    "read-pipeline": {
        inputs: ["dq", "clk"],
        outputs: ["rdata"],
        size: [550, 242],
        devices: [
            ["RD0", "DFF", 106, 57],
            ["RD1", "DFF", 333, 57],
        ],
        wires: [
            ["dq", "RD0.d"],
            ["clk", "RD0.clk"],
            ["clk", "RD1.clk"],
            ["RD0.q", "RD1.d"],
            ["RD1.q", "rdata"],
        ],
    },
    "byte-parity": {
        inputs: ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7"],
        outputs: ["par"],
        size: [832, 544],
        devices: [
            ["X01", "XOR", 107, 45],
            ["X23", "XOR", 107, 175],
            ["X45", "XOR", 107, 305],
            ["X67", "XOR", 107, 435],
            ["X03", "XOR", 355, 110],
            ["X47", "XOR", 355, 370],
            ["PAR", "XOR", 606, 240],
        ],
        wires: [
            ["d0", "X01.in1"],
            ["d1", "X01.in2"],
            ["d2", "X23.in1"],
            ["d3", "X23.in2"],
            ["d4", "X45.in1"],
            ["d5", "X45.in2"],
            ["d6", "X67.in1"],
            ["d7", "X67.in2"],
            ["X01.out1", "X03.in1"],
            ["X23.out1", "X03.in2"],
            ["X45.out1", "X47.in1"],
            ["X67.out1", "X47.in2"],
            ["X03.out1", "PAR.in1"],
            ["X47.out1", "PAR.in2"],
            ["PAR.out1", "par"],
        ],
    },
    "command-gate": {
        inputs: ["cs_n", "valid", "act", "read", "write"],
        outputs: ["act_en", "rd_en", "wr_en"],
        size: [820, 404],
        devices: [
            ["CS", "NOT", 90, 45],
            ["ACCEPT", "AND", 302, 100],
            ["ACT", "AND", 580, 45],
            ["READ", "AND", 580, 155],
            ["WRITE", "AND", 580, 265],
        ],
        wires: [
            ["cs_n", "CS.in1"],
            ["CS.out1", "ACCEPT.in1"],
            ["valid", "ACCEPT.in2"],
            ["ACCEPT.out1", "ACT.in1"],
            ["act", "ACT.in2"],
            ["ACCEPT.out1", "READ.in1"],
            ["read", "READ.in2"],
            ["ACCEPT.out1", "WRITE.in1"],
            ["write", "WRITE.in2"],
            ["ACT.out1", "act_en"],
            ["READ.out1", "rd_en"],
            ["WRITE.out1", "wr_en"],
        ],
    },
    "half-adder": {
        inputs: ["a", "b"],
        outputs: ["sum", "carry"],
        size: [420, 258],
        devices: [
            ["X", "XOR", 150, 44],
            ["C", "AND", 150, 156],
        ],
        wires: [
            ["a", "X.in1"],
            ["b", "X.in2"],
            ["a", "C.in1"],
            ["b", "C.in2"],
            ["X.out1", "sum"],
            ["C.out1", "carry"],
        ],
    },
    "full-adder": {
        inputs: ["a", "b", "cin"],
        outputs: ["sum", "cout"],
        size: [710, 412],
        devices: [
            ["P", "XOR", 115, 64],
            ["G", "AND", 115, 245],
            ["SUM", "XOR", 320, 56],
            ["PC", "AND", 320, 182],
            ["COUT", "OR", 500, 265],
        ],
        wires: [
            ["a", "P.in1"],
            ["b", "P.in2"],
            ["a", "G.in1"],
            ["b", "G.in2"],
            ["P.out1", "SUM.in1"],
            ["cin", "SUM.in2"],
            ["P.out1", "PC.in1"],
            ["cin", "PC.in2"],
            ["G.out1", "COUT.in1"],
            ["PC.out1", "COUT.in2"],
            ["SUM.out1", "sum"],
            ["COUT.out1", "cout"],
        ],
    },
    "enabled-register": {
        inputs: ["d", "en", "clk"],
        outputs: ["q"],
        size: [570, 255],
        devices: [
            ["SEL", "MUX", 123, 80],
            ["FF", "DFF", 340, 80],
        ],
        wires: [
            ["d", "SEL.d1"],
            ["en", "SEL.s0"],
            ["SEL.y", "FF.d"],
            ["clk", "FF.clk"],
            ["FF.q", "q"],
            ["FF.q", "SEL.d0"],
        ],
    },
}
function boundary(template: Template, bits: number) {
    const pins: Pin[] = []
    for (const direction of ["in", "out"] as const) {
        const keys = direction === "in" ? template.inputs : template.outputs
        keys.forEach((key, i) => {
            const role =
                key === "clk"
                    ? "clock"
                    : ["en", "mask", "we"].includes(key)
                      ? "enable"
                      : ["s0", "s1"].includes(key)
                        ? "select"
                        : "data"
            pins.push({
                key,
                name: key.toUpperCase(),
                role,
                direction,
                side: direction === "in" ? "left" : "right",
                position: (i + 0.5) / keys.length,
                bits: role === "data" ? bits : 1,
            })
        })
    }
    return pins
}
export function templatePorts(
    type: ModuleType,
    bits = defaultModuleBits(type),
) {
    return boundary(templates[type], bits)
}
export function makeModuleContainer(
    g: CircuitGraph,
    parent: string,
    op: {
        template: string
        label: string
        numbered?: boolean
        bits: number
        width: number
        height: number
        x?: number
        y?: number
        frame?: boolean
        showPinNames?: boolean
    },
    pins: Pin[],
) {
    const size = { width: op.width, height: op.height }
    const pos =
        op.x !== undefined && op.y !== undefined
            ? { x: op.x, y: op.y }
            : g.insertionSpot(parent, size)
    const id = freshId("module")
    const e = g.add(
        makeCell(
            g.root.ownerDocument,
            id,
            parent,
            {
                x: op.x ?? pos.x,
                y: op.y ?? pos.y,
                width: op.width,
                height: op.height,
            },
            g.nextLabel(parent, op.label, op.numbered ?? false),
            "rounded=1;arcSize=4;html=0;whiteSpace=wrap;verticalLabelPosition=top;verticalAlign=bottom;align=left;spacingLeft=8;container=1;recursiveResize=0;collapsible=0;fillColor=#F3F8FA;strokeColor=#63899B;fontSize=14;",
            {
                chipKind: "module",
                chipShowPins: op.showPinNames ? "1" : "0",
                chipTemplate: op.template,
                chipBits: String(op.bits),
            },
        ),
    )
    setFrame(e, op.frame ?? false)
    cell(e).setAttribute("connectable", "0")
    for (const pin of pins) writePin(g, e, pin, true)
    return e
}
export function insertModule(
    g: CircuitGraph,
    op: Extract<CircuitOperation, { op: "insert_module" }>,
) {
    const t = templates[op.template],
        bits = op.bits ?? defaultModuleBits(op.template)
    if (fixedModuleBits(op.template) && bits !== 1)
        throw new Error("此模板的地址、命令或校验位片固定为 1 bit")
    const e = makeModuleContainer(
        g,
        g.layer(),
        {
            ...op,
            label: op.label ?? op.template,
            numbered: op.numbered ?? op.label === undefined,
            bits,
            width: t.size[0],
            height: t.size[1],
        },
        boundary(t, bits),
    )
    const id = cellId(e)
    const members = new Map<string, string>()
    for (const [key, type, x, y] of t.devices) {
        const device = editDevice(
            g,
            {
                op: "create",
                config: { type, bits: t.controls?.includes(key) ? 1 : bits },
                label: key,
                showPinNames: op.showPinNames,
                x,
                y,
            },
            id,
        )
        if (!t.controls?.includes(key) && !fixedModuleBits(op.template))
            device.setAttribute("chipInheritBits", "1")
        members.set(key, cellId(device))
    }
    const port = (path: string) => {
        const [key, pin] = path.split(".")
        return pin
            ? { device: requiredEntry(members, key, "members entry"), pin }
            : { device: id, pin: key }
    }
    for (const [source, target] of t.wires)
        editWire(g, {
            op: "connect",
            source: port(source),
            target: port(target),
        })
    return e
}
function setFrame(e: Element, frame: boolean) {
    e.setAttribute("chipFrame", frame ? "1" : "0")
    patchStyle(e, {
        strokeColor: frame ? "#648695" : "none",
        fillColor: frame ? "#F5F9FA" : "none",
    })
}
export function configureModule(
    g: CircuitGraph,
    op: Extract<CircuitOperation, { op: "configure_module" }>,
) {
    const e = g.editable(g.get(op.id, "module")),
        oldBits = Number(e.getAttribute("chipBits")),
        bits = op.bits ?? oldBits
    if (bits !== oldBits && e.getAttribute("chipLibraryParametric") === "0")
        throw new Error("此库模块使用固定位宽")
    if (
        fixedModuleBits(e.getAttribute("chipTemplate") as ModuleType) &&
        bits !== 1
    )
        throw new Error("此模板固定位宽为 1")
    if (
        op.frame !== undefined &&
        (e.getAttribute("chipFrame") !== "0") !== op.frame
    )
        setFrame(e, op.frame)
    const changeNames =
        op.showPinNames !== undefined &&
        (e.getAttribute("chipShowPins") !== "0") !== op.showPinNames
    if (changeNames) e.setAttribute("chipShowPins", op.showPinNames ? "1" : "0")
    // Use only the actual surviving children. Never regenerate missing or manually replaced content.
    const pins = g.members(op.id).filter((p) => kind(p) === "pin")
    const defs = pins.map((p) => ({
        ...pinDetails(p),
        bits: p.getAttribute("chipRole") === "data" ? bits : 1,
    }))
    validatePinEdits(defs, op.pins)
    if (op.label !== undefined) setLabel(e, op.label)
    if (bits !== oldBits || changeNames) {
        for (const child of g.members(op.id)) {
            if (kind(child) === "module") {
                const linked =
                    child.getAttribute("chipInheritBits") === "1" &&
                    Number(child.getAttribute("chipBits")) === oldBits
                if (changeNames || linked)
                    configureModule(g, {
                        op: "configure_module",
                        id: cellId(child),
                        bits: linked ? bits : undefined,
                        showPinNames: changeNames ? op.showPinNames : undefined,
                    })
                continue
            }
            if (kind(child) !== "device") continue
            const inherited =
                child.hasAttribute("chipInheritBits") &&
                configOf(child).bits === oldBits
            const linkedPins = g
                .members(cellId(child))
                .filter(
                    (p) =>
                        p.getAttribute("chipWidthParameter") === "1" &&
                        pinDetails(p).bits === oldBits,
                )
            if (changeNames || inherited || linkedPins.length) {
                editDevice(g, {
                    op: "configure",
                    id: cellId(child),
                    config: inherited ? { bits } : undefined,
                    showPinNames: changeNames ? op.showPinNames : undefined,
                    pins: linkedPins.map((p) => ({
                        key: requiredValue(
                            p.getAttribute("chipPin"),
                            "chipPin",
                        ),
                        bits,
                    })),
                })
                for (const p of linkedPins)
                    p.setAttribute("chipWidthParameter", "1")
            }
        }
        e.setAttribute("chipBits", String(bits))
    }
    for (const [i, p] of pins.entries()) {
        const patch = op.pins?.find((a) => a.key === defs[i].key)
        if (patch || bits !== oldBits || changeNames)
            writePin(g, e, defs[i], true, p, patch)
    }
    return e
}
