import type { DeviceConfig, Pin } from "./circuit-devices.ts"
import { requiredEntry, requiredValue } from "./required.ts"
import {
    byId,
    cell,
    cellId,
    drawingLayer,
    geometry,
    isLocked,
    isVisible,
    label,
    parentId,
    setGeometry,
} from "./xml.ts"

export const kind = (e?: Element) => e?.getAttribute("chipKind")
export const configOf = (e: Element): DeviceConfig =>
    JSON.parse(requiredValue(e.getAttribute("chipConfig"), "chipConfig"))
export const isJunction = (e: Element) =>
    kind(e) === "device" && configOf(e).type === "JUNCTION"
export const isTerminal = (e?: Element) =>
    !!e && (kind(e) === "pin" || isJunction(e))
export function freshId(prefix: string) {
    return (
        prefix +
        "-" +
        Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) =>
            n.toString(36),
        ).join("-")
    )
}
export function styleOf(e: Element, key: string) {
    const item = (cell(e).getAttribute("style") || "")
        .split(";")
        .reverse()
        .find((s) => s.startsWith(key + "="))
    return item?.slice(key.length + 1)
}
// Patch only owned style keys. Preserve named styles and hand-edited colors, fonts, etc.
export function patchStyle(e: Element, changes: Record<string, string | null>) {
    const mx = cell(e)
    const parts = (mx.getAttribute("style") || "").split(";").filter(Boolean)
    const seen = new Set<string>()
    const next = parts.flatMap((part) => {
        const key = part.split("=")[0]
        if (!Object.hasOwn(changes, key)) return [part]
        seen.add(key)
        return changes[key] === null ? [] : [key + "=" + changes[key]]
    })
    for (const [k, v] of Object.entries(changes))
        if (!seen.has(k) && v !== null) next.push(k + "=" + v)
    mx.setAttribute("style", next.join(";") + ";")
}
export class CircuitGraph {
    readonly map: Map<string, Element>
    readonly children = new Map<string, Element[]>()
    readonly root: Element
    constructor(root: Element) {
        this.root = root
        this.map = byId(root)
        for (const e of this.map.values()) this.indexChild(e)
    }
    private indexChild(e: Element) {
        const id = parentId(e)
        const list = this.children.get(id) ?? []
        list.push(e)
        this.children.set(id, list)
    }
    layer() {
        const id = drawingLayer(this.root)
        if (!this.map.has(id)) {
            const layer = requiredEntry(byId(this.root), id, "layer")
            this.map.set(id, layer)
            this.indexChild(layer)
        }
        return id
    }
    nextLabel(parent: string, base: string, numbered: boolean) {
        if (!numbered || !base) return base
        const suffix = base.match(/(\d+)$/)
        const prefix = suffix ? base.slice(0, -suffix[0].length) : base
        const width = suffix?.[0].length ?? 0
        let next = BigInt(suffix?.[0] ?? "1")
        for (const sibling of this.members(parent)) {
            if (kind(sibling) !== "device" && kind(sibling) !== "module")
                continue
            const text = label(sibling)
            if (!text.startsWith(prefix)) continue
            const tail = text.slice(prefix.length)
            if (/^\d+$/.test(tail)) {
                const candidate = BigInt(tail) + BigInt(1)
                if (candidate > next) next = candidate
            }
        }
        return prefix + String(next).padStart(width, "0")
    }
    insertionSpot(parent: string, size: { width: number; height: number }) {
        const boxes = this.members(parent)
            .filter(
                (e) =>
                    cell(e)?.getAttribute("vertex") === "1" &&
                    kind(e) !== "pin" &&
                    isVisible(e, this.map),
            )
            .map(geometry)
        const inset = kind(this.map.get(parent)) === "module" ? 40 : 60
        let x = inset,
            y = inset
        const right = Math.max(900, size.width + inset)
        for (;;) {
            const row = boxes.filter(
                (b) => y < b.y + b.height + 48 && y + size.height + 48 > b.y,
            )
            const hit = row.find(
                (b) => x < b.x + b.width + 48 && x + size.width + 48 > b.x,
            )
            if (!hit) return { x, y }
            x = hit.x + hit.width + 56
            if (x + size.width > right) {
                y = Math.min(...row.map((b) => b.y + b.height + 60))
                x = inset
            }
        }
    }
    fitMember(e: Element) {
        const owner = this.map.get(parentId(e))
        if (!owner || kind(owner) !== "module") return
        const bounds = geometry(owner),
            box = geometry(e)
        const width = Math.max(bounds.width, box.x + box.width + 44),
            height = Math.max(bounds.height, box.y + box.height + 32)
        if (width !== bounds.width || height !== bounds.height)
            setGeometry(owner, { ...bounds, width, height })
    }
    add(e: Element) {
        this.root.appendChild(e)
        this.map.set(cellId(e), e)
        this.indexChild(e)
        return e
    }
    private unindexChild(e: Element) {
        this.children.set(
            parentId(e),
            this.members(parentId(e)).filter((child) => child !== e),
        )
    }
    reparent(e: Element, parent: string) {
        this.unindexChild(e)
        cell(e).setAttribute("parent", parent)
        this.indexChild(e)
    }
    remove(e: Element) {
        this.unindexChild(e)
        this.map.delete(cellId(e))
        e.remove()
    }
    members(id: string) {
        return this.children.get(id) ?? []
    }
    get(id: string, expected?: string) {
        const e = this.map.get(id)
        if (!e || (expected && kind(e) !== expected))
            throw new Error(`找不到 ${expected ?? "对象"} · ${id}`)
        return e
    }
    editable(e: Element) {
        // Pins are deliberately immovable on their own. The owner controls editing.
        const owner = kind(e) === "pin" ? this.get(parentId(e)) : e
        if (isLocked(owner, this.map))
            throw new Error("对象或图层已锁定 · " + cellId(owner))
        return e
    }
    isInside(id: string, ancestor: string) {
        const seen = new Set<string>()
        while (this.map.has(id) && id !== "0" && !seen.has(id)) {
            if (id === ancestor) return true
            seen.add(id)
            id = parentId(this.get(id))
        }
        return false
    }
    subtree(ids: string[]) {
        const result = new Set(ids)
        for (const id of result)
            for (const child of this.members(id)) result.add(cellId(child))
        return result
    }
    isWire(e: Element) {
        const mx = cell(e)
        return (
            mx?.getAttribute("edge") === "1" &&
            (kind(e) === "wire" ||
                ["source", "target"].some((a) =>
                    isTerminal(this.map.get(mx.getAttribute(a) ?? "")),
                ))
        )
    }
    incident(id: string) {
        return [...this.map.values()].filter((e) => {
            const mx = cell(e)
            return (
                mx?.getAttribute("edge") === "1" &&
                ["source", "target", "sourcePort", "targetPort"].some(
                    (a) => mx.getAttribute(a) === id || styleOf(e, a) === id,
                )
            )
        })
    }
}
export function pinDetails(e: Element) {
    const bits = Number(e.getAttribute("chipBits") || 1)
    const suffix = bits > 1 ? " [" + (bits - 1) + ":0]" : ""
    const shown = label(e)
    return {
        id: cellId(e),
        key: requiredValue(e.getAttribute("chipPin"), "chipPin"),
        name:
            suffix && shown.endsWith(suffix)
                ? shown.slice(0, -suffix.length)
                : shown,
        direction: e.getAttribute("chipDirection") as Pin["direction"],
        role: e.getAttribute("chipRole") as Pin["role"],
        bits,
        side: e.getAttribute("chipSide") as Pin["side"],
        position: Number(e.getAttribute("chipPosition")),
        inherited: !e.hasAttribute("chipOwnWidth"),
    }
}
export function deviceDetails(g: CircuitGraph, e: Element) {
    const config = configOf(e)
    const pins = g
        .members(cellId(e))
        .filter((p) => kind(p) === "pin")
        .map(pinDetails)
    if (config.type === "JUNCTION")
        pins.push({
            id: cellId(e),
            key: "node",
            name: label(e) || "●",
            direction: "inout",
            role: "junction",
            bits: config.bits,
            side: "left",
            position: 0.5,
            inherited: true,
        })
    return {
        id: cellId(e),
        parent: parentId(e),
        label: label(e),
        name: e.getAttribute("chipName") ?? config.type,
        config,
        showPinNames: e.getAttribute("chipShowPins") !== "0",
        pins,
        ...geometry(e),
        rotation: Number(styleOf(e, "rotation") || 0),
        mirrorX: styleOf(e, "flipH") === "1",
        mirrorY: styleOf(e, "flipV") === "1",
    }
}
export function moduleDetails(g: CircuitGraph, e: Element) {
    const children = g.members(cellId(e))
    return {
        id: cellId(e),
        parent: parentId(e),
        label: label(e),
        template: requiredValue(e.getAttribute("chipTemplate"), "chipTemplate"),
        libraryId: e.getAttribute("chipLibraryId") ?? undefined,
        libraryVersion: e.getAttribute("chipLibraryVersion") ?? undefined,
        parameterized: e.hasAttribute("chipLibraryParametric")
            ? e.getAttribute("chipLibraryParametric") === "1"
            : undefined,
        frame: e.getAttribute("chipFrame") !== "0",
        showPinNames: e.getAttribute("chipShowPins") !== "0",
        bits: Number(e.getAttribute("chipBits")),
        pins: children.filter((p) => kind(p) === "pin").map(pinDetails),
        members: children.filter((p) => kind(p) === "device").map(cellId),
        ...geometry(e),
    }
}
type WireEnds = { id: string; source: string; target: string }
function connectedNets(g: CircuitGraph, wires: WireEnds[]) {
    const incident = new Map<string, WireEnds[]>()
    for (const w of wires) {
        if (
            !isTerminal(g.map.get(w.source)) ||
            !isTerminal(g.map.get(w.target))
        )
            continue
        for (const id of [w.source, w.target]) {
            const list = incident.get(id) ?? []
            list.push(w)
            incident.set(id, list)
        }
    }
    const seen = new Set<string>(),
        nets: { ports: string[]; wires: string[]; drivers: string[] }[] = []
    for (const id of incident.keys()) {
        if (seen.has(id)) continue
        const ports = [id],
            lines = new Set<string>(),
            drivers: string[] = []
        seen.add(id)
        for (const port of ports) {
            const el = g.get(port)
            if (
                el.getAttribute("chipDirection") === "out" &&
                kind(g.map.get(parentId(el))) === "device"
            )
                drivers.push(port)
            for (const w of incident.get(port) ?? []) {
                lines.add(w.id)
                const peer = w.source === port ? w.target : w.source
                if (!seen.has(peer)) {
                    seen.add(peer)
                    ports.push(peer)
                }
            }
        }
        nets.push({ ports, wires: [...lines], drivers })
    }
    return nets
}
export function circuitSnapshot(g: CircuitGraph, id?: string) {
    const focus = id ? g.get(id) : undefined
    if (
        focus &&
        !["module", "device", "pin"].includes(kind(focus) ?? "") &&
        !g.isWire(focus)
    )
        throw new Error("对象不是电路器件、端口、模块或导线 · " + id)
    const selected = focus ? g.subtree([cellId(focus)]) : undefined
    const owner = focus && kind(focus) === "pin" ? parentId(focus) : undefined
    const included = (e: Element) =>
        !selected || selected.has(cellId(e)) || cellId(e) === owner
    const all = [...g.map.values()]
    const devices = all
        .filter((e) => kind(e) === "device" && included(e))
        .map((e) => deviceDetails(g, e))
    const modules = all
        .filter((e) => kind(e) === "module" && included(e))
        .map((e) => moduleDetails(g, e))
    const wires = all
        .filter((e) => g.isWire(e))
        .map((e) => {
            const mx = cell(e),
                source = mx.getAttribute("source") ?? "",
                target = mx.getAttribute("target") ?? ""
            const points = Array.from(
                mx.querySelectorAll('Array[as="points"] > mxPoint'),
            ).map((p) => ({
                x: Number(p.getAttribute("x")),
                y: Number(p.getAttribute("y")),
            }))
            return {
                id: cellId(e),
                parent: parentId(e),
                source,
                target,
                label: label(e),
                points,
            }
        })
    const warnings: { id: string; message: string }[] = []
    const visible = wires.filter(
        (w) =>
            !selected ||
            [w.id, w.source, w.target].some((key) => selected.has(key)),
    )
    for (const w of visible) {
        const source = g.map.get(w.source),
            target = g.map.get(w.target)
        if (!source || !target || !isTerminal(source) || !isTerminal(target)) {
            warnings.push({ id: w.id, message: "导线有端点悬空或连接普通图形" })
            continue
        }
        const pinInfo = (e: Element, other: Element) => {
            if (isJunction(e))
                return { bits: configOf(e).bits, direction: "inout" }
            const pin = pinDetails(e),
                owner = g.get(parentId(e))
            // A module input drives its internal circuit, and receives a signal outside.
            const inside =
                kind(owner) === "module" &&
                g.isInside(cellId(other), cellId(owner))
            return {
                bits: pin.bits,
                direction:
                    inside && pin.direction !== "inout"
                        ? pin.direction === "in"
                            ? "out"
                            : "in"
                        : pin.direction,
            }
        }
        const a = pinInfo(source, target),
            b = pinInfo(target, source)
        if (a.bits !== b.bits)
            warnings.push({
                id: w.id,
                message: `位宽不一致 · ${a.bits} → ${b.bits}`,
            })
        if (a.direction === "in" || b.direction === "out")
            warnings.push({ id: w.id, message: "请检查端口驱动方向" })
    }
    const visibleIds = new Set(visible.map((w) => w.id))
    for (const wire of visible) {
        const el = g.map.get(wire.id)
        if (el && styleOf(el, "chipRouteBlocked") === "1")
            warnings.push({
                id: wire.id,
                message:
                    "端口或器件重叠，缺少可通行的布线空间。请移开器件或整理布局。",
            })
    }
    const nets = connectedNets(g, wires).filter((net) =>
        net.wires.some((id) => visibleIds.has(id)),
    )
    for (const net of nets)
        if (net.drivers.length > 1)
            warnings.push({
                id: requiredValue(
                    net.wires.find((id) => visibleIds.has(id)),
                    "matching item",
                ),
                message: "同一网络上有多个输出驱动 · " + net.drivers.join(", "),
            })
    return { warnings, devices, modules, wires: visible, nets }
}
