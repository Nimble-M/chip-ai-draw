import type { Pin } from "./circuit-devices.ts"
import { editDevice, editWire } from "./circuit-edit.ts"
import {
    CircuitGraph,
    circuitSnapshot,
    kind,
    patchStyle,
} from "./circuit-graph.ts"
import { makeModuleContainer } from "./circuit-modules.ts"
import type { CircuitOperation } from "./circuit-schema.ts"
import { insertDrawing } from "./library-drawing.ts"
import {
    type LibraryModule,
    type LibraryPort,
    usesLibraryBits,
} from "./library-format.ts"
import { cellId, openPage } from "./xml.ts"

type Insert = Extract<CircuitOperation, { op: "insert_library" }>
const value = (bits: number | "$bits" | undefined, width: number) =>
    bits === "$bits" ? width : (bits ?? 1)
export function publicPins(ports: LibraryPort[], width: number): Pin[] {
    const keys = new Set<string>()
    return ports.map((p) => {
        if (keys.has(p.key)) throw new Error("重复的公开端口 · " + p.key)
        keys.add(p.key)
        const role = p.role ?? "data",
            bits = value(p.bits, width),
            side = p.side ?? (p.direction === "out" ? "right" : "left")
        if (
            role !== "data" &&
            role !== "junction" &&
            (p.bits === "$bits" || bits !== 1)
        )
            throw new Error("控制端口固定为 1 位 · " + p.key)
        const peers = ports.filter(
            (q) =>
                (q.side ?? (q.direction === "out" ? "right" : "left")) === side,
        )
        return {
            key: p.key,
            name: p.name ?? p.key,
            role,
            direction: p.direction,
            bits,
            side,
            position: p.position ?? (peers.indexOf(p) + 0.5) / peers.length,
        }
    })
}
export function instantiateLibrary(
    g: CircuitGraph,
    m: LibraryModule,
    op: Insert,
) {
    const bits = op.bits ?? m.defaultBits,
        parametric = usesLibraryBits(m)
    if (!parametric && bits !== m.defaultBits)
        throw new Error("此模块使用固定位宽 · " + m.id)
    if (
        m.drawing &&
        (m.ports.length ||
            m.devices.length ||
            m.groups.length ||
            m.wires.length)
    )
        throw new Error("图形模块不能同时声明电路定义")
    if (!m.drawing && !m.devices.length && !m.groups.length)
        throw new Error("库模块至少需要一个器件或子模块")
    const ids = new Map<string, string>()
    const declared = new Set(["self"])
    for (const n of [...m.groups, ...m.devices]) {
        if (declared.has(n.key))
            throw new Error("重复或保留的模块内标识 · " + n.key)
        declared.add(n.key)
    }
    const addGroup = (
        parent: string,
        spec: Parameters<typeof makeModuleContainer>[2],
        ports: LibraryPort[],
        boundWidth: number,
    ) => {
        const el = makeModuleContainer(
            g,
            parent,
            spec,
            publicPins(ports, boundWidth),
        )
        const pins = g.members(cellId(el))
        for (const [i, p] of ports.entries())
            if (p.bits !== "$bits") pins[i].setAttribute("chipOwnWidth", "1")
        return el
    }
    const root = addGroup(
        g.layer(),
        {
            template: m.id,
            label: op.label ?? m.name,
            numbered: op.numbered ?? op.label === undefined,
            bits,
            width: m.width ?? 360,
            height: m.height ?? 220,
            x: op.x,
            y: op.y,
            frame: op.frame,
            showPinNames: op.showPinNames,
        },
        m.ports,
        bits,
    )
    root.setAttribute("chipLibraryId", m.id)
    root.setAttribute("chipLibraryVersion", m.version)
    root.setAttribute("chipLibraryParametric", parametric ? "1" : "0")
    if (m.drawing) {
        root.setAttribute("chipDrawing", "1")
        insertDrawing(g, m.drawing, cellId(root))
        return root
    }
    ids.set("self", cellId(root))
    const remaining = new Map(m.groups.map((v) => [v.key, v]))
    while (remaining.size) {
        const previous = remaining.size
        for (const [key, n] of remaining) {
            const parent = ids.get(n.parent ?? "self")
            if (!parent) continue
            const ebits = value(n.bits, bits)
            const group = addGroup(
                parent,
                {
                    ...n,
                    template: n.template ?? "group",
                    label: n.label ?? key,
                    bits: ebits,
                    width: n.width ?? 320,
                    height: n.height ?? 180,
                    showPinNames: op.showPinNames ?? n.showPinNames,
                },
                n.ports,
                bits,
            )
            if (n.bits === "$bits") group.setAttribute("chipInheritBits", "1")
            if (n.libraryId) group.setAttribute("chipLibraryId", n.libraryId)
            if (n.libraryVersion)
                group.setAttribute("chipLibraryVersion", n.libraryVersion)
            if (n.parameterized !== undefined)
                group.setAttribute(
                    "chipLibraryParametric",
                    n.parameterized ? "1" : "0",
                )
            if (n.appearance)
                patchStyle(group, n.appearance as Record<string, string>)
            ids.set(key, cellId(group))
            remaining.delete(key)
        }
        if (previous === remaining.size)
            throw new Error(
                "子模块父级缺失或形成循环 · " +
                    [...remaining.keys()].join(", "),
            )
    }
    for (const n of m.devices) {
        const parent = ids.get(n.parent ?? "self")
        if (!parent || kind(g.get(parent)) !== "module")
            throw new Error("器件父模块不存在 · " + n.key)
        const el = editDevice(
            g,
            {
                op: "create",
                config: { ...n.config, bits: value(n.config.bits, bits) },
                label: n.label ?? n.key,
                name: n.name,
                x: n.x,
                y: n.y,
                width: n.width,
                height: n.height,
                rotation: n.rotation,
                mirrorX: n.mirrorX,
                mirrorY: n.mirrorY,
                showPinNames: op.showPinNames ?? n.showPinNames,
                numbered: false,
                pins: n.pins?.map((p) => ({
                    ...p,
                    bits:
                        p.bits === undefined ? undefined : value(p.bits, bits),
                })),
            },
            parent,
        )
        for (const p of n.pins ?? [])
            if (p.bits === "$bits") {
                const terminal = g
                    .members(cellId(el))
                    .find((pin) => pin.getAttribute("chipPin") === p.key)
                terminal?.setAttribute("chipWidthParameter", "1")
            }
        if (n.config.bits === "$bits") el.setAttribute("chipInheritBits", "1")
        if (n.appearance) patchStyle(el, n.appearance as Record<string, string>)
        ids.set(n.key, cellId(el))
    }
    const port = (ref: string) => {
        const [key, pin] = ref.split("."),
            device = ids.get(key)
        if (!device) throw new Error("导线引用未知器件或模块 · " + ref)
        return { device, pin }
    }
    for (const w of m.wires) {
        const id = editWire(g, {
            op: "connect",
            source: port(w.from),
            target: port(w.to),
            label: w.label,
            points: w.points,
        })
        if (w.appearance)
            patchStyle(g.get(id), w.appearance as Record<string, string>)
    }
    // Settle nested bounds from the leaves up after all members exist.
    for (const id of [...ids.values()].reverse())
        if (id !== cellId(root)) g.fitMember(g.get(id))
    return root
}
export function validateLibraryModule(m: LibraryModule) {
    const widths = usesLibraryBits(m)
        ? [m.defaultBits, m.defaultBits === 1 ? 2 : 1]
        : [m.defaultBits]
    for (const bits of widths) {
        const g = new CircuitGraph(openPage("").root)
        instantiateLibrary(g, m, {
            op: "insert_library",
            module_id: m.id,
            bits,
        })
        if (m.drawing) continue
        const problem = circuitSnapshot(g).warnings[0]
        if (problem)
            throw new Error(m.id + " (" + bits + " bit): " + problem.message)
    }
}
