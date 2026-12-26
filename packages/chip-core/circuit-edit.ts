import {
    type DeviceConfig,
    deviceConfig,
    devicePins,
    deviceSymbol,
    type Pin,
} from "./circuit-devices.ts"
import {
    type CircuitGraph,
    configOf,
    freshId,
    isJunction,
    isTerminal,
    kind,
    patchStyle,
    pinDetails,
    styleOf,
} from "./circuit-graph.ts"
import { pinStyleForSide } from "./circuit-pin-style.ts"
import type { CircuitOperation, PinEdit } from "./circuit-schema.ts"
import { writePoints } from "./circuit-wire-paths.ts"
import { requiredValue } from "./required.ts"
import {
    absoluteGeometry,
    cell,
    cellId,
    geometry,
    makeCell,
    parentId,
    setGeometry,
    setLabel,
} from "./xml.ts"

type DeviceEdit = Extract<CircuitOperation, { op: "create" | "configure" }>
export type Endpoint = Extract<CircuitOperation, { op: "connect" }>["source"]
const newWireStyle = encodeURIComponent(
    JSON.stringify({
        edgeStyle: "orthogonalEdgeStyle",
        startArrow: "none",
        endArrow: "none",
        jumpStyle: "arc",
        rounded: "0",
    }),
)
const pinStyle =
    "newEdgeStyle=" +
    newWireStyle +
    ";" +
    "shape=ellipse;perimeter=none;points=[[0.5,0.5,0]];snapToPoint=1;movable=0;resizable=0;rotatable=0;deletable=0;cloneable=0;fillColor=#FAFDFD;strokeColor=#326774;strokeWidth=1.35;fontColor=#33545C;fontSize=10;html=0;"
export function writePin(
    g: CircuitGraph,
    owner: Element,
    def: Pin,
    free: boolean,
    existing?: Element,
    edit?: PinEdit,
) {
    if (
        !free &&
        (edit?.side !== undefined ||
            edit?.position !== undefined ||
            edit?.bits !== undefined)
    )
        throw new Error(
            "标准器件的引脚位置和位宽由器件定义。可在 BLOCK 或模块边界自定义。",
        )
    if (def.role !== "data" && edit?.bits !== undefined && edit.bits !== 1)
        throw new Error("控制端口固定为 1 位")
    const pin =
        existing ??
        g.add(
            makeCell(
                g.root.ownerDocument,
                freshId("pin"),
                cellId(owner),
                { x: 0, y: 0, width: 8, height: 8 },
                "",
                pinStyle,
                { chipKind: "pin", chipPin: def.key },
            ),
        )
    const old = existing ? pinDetails(existing) : undefined
    const name = edit?.name ?? old?.name ?? def.name
    const bits =
        edit?.bits ?? (free && old && !old.inherited ? old.bits : def.bits)
    const custom =
        free &&
        (pin.hasAttribute("chipOwnPosition") ||
            edit?.side !== undefined ||
            edit?.position !== undefined)
    const side = edit?.side ?? (custom && old ? old.side : def.side)
    const position =
        edit?.position ?? (custom && old ? old.position : def.position)
    if (custom) pin.setAttribute("chipOwnPosition", "1")
    else pin.removeAttribute("chipOwnPosition")
    if (edit?.bits !== undefined) {
        pin.setAttribute("chipOwnWidth", "1")
        pin.removeAttribute("chipWidthParameter")
    }
    if (!free) pin.removeAttribute("chipOwnWidth")
    for (const [k, v] of Object.entries({
        chipDirection: def.direction,
        chipBits: bits,
        chipRole: def.role,
        chipSide: side,
        chipPosition: position,
    }))
        pin.setAttribute(k, String(v))
    setLabel(pin, name + (bits > 1 ? " [" + (bits - 1) + ":0]" : ""))
    const flipH = styleOf(owner, "flipH") === "1",
        flipV = styleOf(owner, "flipV") === "1"
    let x = side === "left" ? 0 : side === "right" ? 1 : position,
        y = side === "top" ? 0 : side === "bottom" ? 1 : position
    if (flipH) x = 1 - x
    if (flipV) y = 1 - y
    const physicalSide =
        flipH && side === "left"
            ? "right"
            : flipH && side === "right"
              ? "left"
              : flipV && side === "top"
                ? "bottom"
                : flipV && side === "bottom"
                  ? "top"
                  : side
    patchStyle(pin, {
        ...pinStyleForSide(physicalSide, kind(owner) === "module"),
        noLabel: owner.getAttribute("chipShowPins") === "0" ? "1" : null,
        shape: def.role === "clock" ? "triangle" : "ellipse",
        rotation: styleOf(owner, "rotation") ?? null,
    })
    const size = def.role === "clock" ? 9 : 6
    setGeometry(pin, { x, y, width: size, height: size })
    const geo = requiredValue(
        cell(pin).querySelector("mxGeometry"),
        "diagram element",
    )
    geo.setAttribute("relative", "1")
    let offset = geo.querySelector('mxPoint[as="offset"]')
    if (!offset) {
        offset = g.root.ownerDocument.createElement("mxPoint")
        offset.setAttribute("as", "offset")
        geo.appendChild(offset)
    }
    offset.setAttribute("x", String(-size / 2))
    offset.setAttribute("y", String(-size / 2))
    return pin
}
export function validatePinEdits(pins: Pin[], edits: PinEdit[] = []) {
    const keys = new Set<string>()
    for (const edit of edits) {
        if (keys.has(edit.key) || !pins.some((p) => p.key === edit.key))
            throw new Error("重复或无效的端口 key · " + edit.key)
        keys.add(edit.key)
    }
}
function defaultSize(c: DeviceConfig) {
    if (c.type === "JUNCTION") return { width: 12, height: 12 }
    return {
        width: c.type === "BLOCK" || c.type === "REGISTER" ? 130 : 108,
        height: Math.max(
            70,
            Math.max(c.inputs, c.outputs) * 23 + (c.type === "MUX" ? 16 : 0),
        ),
    }
}
export function editDevice(g: CircuitGraph, op: DeviceEdit, parent?: string) {
    const old =
        op.op === "configure" ? g.editable(g.get(op.id, "device")) : undefined
    const previous = old ? configOf(old) : undefined
    const config = deviceConfig(op.config ?? {}, previous)
    const pins = devicePins(config)
    validatePinEdits(pins, op.pins)
    const layer = old ? parentId(old) : (parent ?? g.layer())
    const size = defaultSize(config)
    const previousRect = old && geometry(old)
    const rect = previousRect
        ? { ...previousRect }
        : {
              ...(op.x !== undefined && op.y !== undefined
                  ? { x: op.x, y: op.y }
                  : g.insertionSpot(layer, size)),
              ...size,
          }
    if (
        old &&
        previous &&
        (config.inputs !== previous.inputs ||
            config.outputs !== previous.outputs ||
            config.type !== previous.type)
    ) {
        rect.height = Math.max(rect.height, size.height)
        if (config.type === "JUNCTION" || previous.type === "JUNCTION")
            Object.assign(rect, size)
    }
    for (const k of ["x", "y", "width", "height"] as const)
        if (op[k] !== undefined) rect[k] = op[k]
    const e =
        old ??
        g.add(
            makeCell(
                g.root.ownerDocument,
                freshId("dev"),
                layer,
                rect,
                g.nextLabel(
                    layer,
                    op.label ?? (config.type === "JUNCTION" ? "" : config.type),
                    op.op === "create" &&
                        (op.numbered ?? op.label === undefined),
                ),
                "html=0;whiteSpace=wrap;verticalLabelPosition=top;verticalAlign=bottom;spacingBottom=4;align=center;fillColor=#F7FBFC;strokeColor=#244C59;strokeWidth=1.8;fontColor=#163844;fontFamily=Helvetica;fontStyle=1;fontSize=12;container=0;recursiveResize=0;collapsible=0;",
                { chipKind: "device" },
            ),
        )
    const children = g.members(cellId(e)).filter((p) => kind(p) === "pin")
    if (
        new Set(children.map((p) => p.getAttribute("chipPin"))).size !==
        children.length
    )
        throw new Error("器件有重复端口 key，请检查原生图元 · " + cellId(e))
    const kept = new Set(pins.map((p) => p.key))
    const dropped = children.filter(
        (p) => !kept.has(requiredValue(p.getAttribute("chipPin"), "chipPin")),
    )
    if (old && isJunction(old) && config.type !== "JUNCTION") dropped.push(old)
    for (const p of dropped) {
        const wires = g.incident(cellId(p))
        if (wires.length)
            throw new Error(
                `端口 ${p.getAttribute("chipPin") ?? "node"} (${cellId(p)}) 已连接 ${wires.map(cellId).join(", ")}。先重新指定端点或显式删除这些导线，然后重试。`,
            )
    }
    for (const p of dropped) if (p !== old) g.remove(p)
    setGeometry(e, rect)
    if (op.showPinNames !== undefined || !old)
        e.setAttribute("chipShowPins", op.showPinNames ? "1" : "0")
    if (old && op.label !== undefined) setLabel(e, op.label)
    else if (
        previous &&
        config.type !== previous.type &&
        e.getAttribute("label") === previous.type
    )
        setLabel(e, config.type)
    if (
        op.name !== undefined ||
        !old ||
        (previous?.type !== config.type &&
            e.getAttribute("chipName") === previous?.type)
    )
        e.setAttribute("chipName", op.name ?? config.type)
    e.setAttribute("chipConfig", JSON.stringify(config))
    cell(e).setAttribute("connectable", config.type === "JUNCTION" ? "1" : "0")
    const symbol: Record<string, string | null> = {
        shape: null,
        numInputs: null,
        negating: null,
        negSize: null,
        operation: null,
        selectorPins: null,
        ...deviceSymbol(config),
    }
    if (config.type === "JUNCTION")
        Object.assign(symbol, {
            fillColor: "#28485A",
            aspect: "fixed",
            newEdgeStyle: newWireStyle,
        })
    else if (previous?.type === "JUNCTION")
        Object.assign(symbol, {
            fillColor: "#FFFFFF",
            aspect: null,
            newEdgeStyle: null,
        })
    if (op.rotation !== undefined) symbol.rotation = String(op.rotation)
    if (op.mirrorX !== undefined) symbol.flipH = op.mirrorX ? "1" : "0"
    if (op.mirrorY !== undefined) symbol.flipV = op.mirrorY ? "1" : "0"
    patchStyle(e, symbol)
    const caption = g
        .members(cellId(e))
        .find((p) => kind(p) === "symbol-caption")
    const display = (
        {
            DFF: "DFF",
            REGISTER: "REG",
            BLOCK: "BLOCK",
            MUX: config.inputs + ":1",
        } as Partial<Record<typeof config.type, string>>
    )[config.type]
    if (display) {
        if (!caption) {
            const text = g.add(
                makeCell(
                    g.root.ownerDocument,
                    freshId("legend"),
                    cellId(e),
                    { x: 0.5, y: 0.5, width: 64, height: 18 },
                    display,
                    "text;html=0;align=center;verticalAlign=middle;strokeColor=none;fillColor=none;fontColor=#426773;fontFamily=Helvetica;fontSize=12;fontStyle=1;movable=0;resizable=0;rotatable=0;deletable=0;selectable=0;connectable=0;pointerEvents=0;",
                    { chipKind: "symbol-caption" },
                ),
            )
            cell(text).setAttribute("connectable", "0")
            const geo = requiredValue(
                cell(text).querySelector("mxGeometry"),
                "diagram element",
            )
            geo.setAttribute("relative", "1")
            const offset = g.root.ownerDocument.createElement("mxPoint")
            offset.setAttribute("as", "offset")
            offset.setAttribute("x", "-32")
            offset.setAttribute("y", "-9")
            geo.appendChild(offset)
        } else setLabel(caption, display)
    } else if (caption) g.remove(caption)
    const byKey = new Map(children.map((p) => [p.getAttribute("chipPin"), p]))
    for (const def of pins)
        writePin(
            g,
            e,
            def,
            config.type === "BLOCK",
            byKey.get(def.key),
            op.pins?.find((p) => p.key === def.key),
        )
    if (
        !previousRect ||
        rect.x !== previousRect.x ||
        rect.y !== previousRect.y ||
        rect.width !== previousRect.width ||
        rect.height !== previousRect.height
    )
        g.fitMember(e)
    return e
}
export function endpoint(g: CircuitGraph, ref: Endpoint) {
    if (typeof ref === "string") {
        const e = g.get(ref)
        if (isTerminal(e)) return e
        throw new Error("端点需要稳定的端口 ID 或 {device,pin} · " + ref)
    }
    const e = g.get(ref.device)
    if (isJunction(e) && ref.pin === "node") return e
    const pins = g
        .members(ref.device)
        .filter(
            (p) => kind(p) === "pin" && p.getAttribute("chipPin") === ref.pin,
        )
    if (pins.length > 1)
        throw new Error("同一器件上出现多个同名端口 key · " + ref.pin)
    const pin = pins[0]
    if (!pin) throw new Error(`找不到端口 ${ref.device} / ${ref.pin}`)
    return pin
}
function wireParent(g: CircuitGraph, a: Element, b: Element) {
    const scope = (p: Element) => {
        const owner = kind(p) === "pin" ? g.get(parentId(p)) : p
        return kind(owner) === "module" ? cellId(owner) : parentId(owner)
    }
    const ancestors = (id: string) => {
        const result = new Set<string>()
        while (g.map.has(id) && id !== "0" && !result.has(id)) {
            result.add(id)
            id = parentId(g.get(id))
        }
        return result
    }
    const target = ancestors(scope(b))
    return [...ancestors(scope(a))].find((id) => target.has(id)) ?? g.layer()
}
export function editWire(
    g: CircuitGraph,
    op: Extract<CircuitOperation, { op: "connect" | "wire" | "delete_wire" }>,
) {
    const e = op.op === "connect" ? undefined : g.editable(g.get(op.id))
    if (e && !g.isWire(e)) throw new Error("对象不是电路导线 · " + cellId(e))
    if (op.op === "delete_wire") {
        const ids = g.subtree([op.id])
        for (const id of ids)
            if (g.incident(id).some((w) => !ids.has(cellId(w))))
                throw new Error("该导线上仍有分支，请先改接分支 · " + id)
        for (const id of ids) g.remove(g.get(id))
        return op.id
    }
    const source = op.source !== undefined ? endpoint(g, op.source) : undefined,
        target = op.target !== undefined ? endpoint(g, op.target) : undefined
    const sourceId = source
            ? cellId(source)
            : cell(requiredValue(e, "e")).getAttribute("source"),
        targetId = target
            ? cellId(target)
            : cell(requiredValue(e, "e")).getAttribute("target")
    if (sourceId && sourceId === targetId)
        throw new Error("请选择两个不同的端口")
    const id = e ? cellId(e) : freshId("wire")
    const obj =
        e ??
        makeCell(
            g.root.ownerDocument,
            id,
            wireParent(
                g,
                requiredValue(source, "source"),
                requiredValue(target, "target"),
            ),
            { x: 0, y: 0, width: 0, height: 0 },
            "",
            "edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;endArrow=none;startArrow=none;jumpStyle=arc;html=0;labelBackgroundColor=#FFFFFF;fontSize=11;",
            { chipKind: "wire" },
        )
    const mx = cell(obj),
        geo = requiredValue(mx.querySelector("mxGeometry"), "diagram element")
    if (!e) {
        mx.removeAttribute("vertex")
        mx.setAttribute("edge", "1")
        for (const k of ["x", "y", "width", "height"]) geo.removeAttribute(k)
        geo.setAttribute("relative", "1")
        g.add(obj)
    }
    if (op.label !== undefined) setLabel(obj, op.label)
    if (source) {
        mx.setAttribute("source", cellId(source))
        patchStyle(obj, {
            exitX: null,
            exitY: null,
            exitDx: null,
            exitDy: null,
            sourcePort: null,
        })
    }
    if (target) {
        mx.setAttribute("target", cellId(target))
        patchStyle(obj, {
            entryX: null,
            entryY: null,
            entryDx: null,
            entryDy: null,
            targetPort: null,
        })
    }
    if (e && (source || target) && sourceId && targetId) {
        const a = g.map.get(sourceId),
            b = g.map.get(targetId)
        if (a && b && isTerminal(a) && isTerminal(b)) {
            const nextParent = wireParent(g, a, b),
                oldParent = parentId(e)
            if (nextParent !== oldParent) {
                const from = absoluteGeometry(g.get(oldParent), g.map),
                    to = absoluteGeometry(g.editable(g.get(nextParent)), g.map)
                for (const pt of Array.from(geo.querySelectorAll("mxPoint"))) {
                    if (pt.getAttribute("as") === "offset") continue
                    pt.setAttribute(
                        "x",
                        String(Number(pt.getAttribute("x")) + from.x - to.x),
                    )
                    pt.setAttribute(
                        "y",
                        String(Number(pt.getAttribute("y")) + from.y - to.y),
                    )
                }
                g.reparent(e, nextParent)
            }
        }
    }
    if (op.points) {
        writePoints(geo, op.points)
        patchStyle(obj, {
            chipAutoPath: null,
            noEdgeStyle: null,
            chipRouteBlocked: null,
        })
    }
    return id
}
