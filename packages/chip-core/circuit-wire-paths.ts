import {
    type CircuitGraph,
    isJunction,
    kind,
    patchStyle,
    styleOf,
} from "./circuit-graph.ts"
import {
    CircuitRoutingScene,
    pointSignature,
    type RoutingCell,
} from "./circuit-routing.ts"
import type { Side } from "./circuit-schema.ts"
import { cell, geometry, isLocked, isVisible, parentId } from "./xml.ts"

export function physicalSide(side: Side, flipH: boolean, flipV: boolean): Side {
    if (flipH && (side === "left" || side === "right"))
        return side === "left" ? "right" : "left"
    if (flipV && (side === "top" || side === "bottom"))
        return side === "top" ? "bottom" : "top"
    return side
}
export function writePoints(geo: Element, points: { x: number; y: number }[]) {
    geo.querySelector('Array[as="points"]')?.remove()
    if (!points.length) return
    const list = geo.ownerDocument.createElement("Array")
    list.setAttribute("as", "points")
    for (const pt of points) {
        const point = geo.ownerDocument.createElement("mxPoint")
        point.setAttribute("x", String(pt.x))
        point.setAttribute("y", String(pt.y))
        list.appendChild(point)
    }
    geo.appendChild(list)
}
export function routeCircuitWires(g: CircuitGraph) {
    const wires = [...g.map.values()].filter(
        (e) => g.isWire(e) && !isLocked(e, g.map),
    )
    if (!wires.length) return
    const cells: RoutingCell[] = []
    for (const [id, e] of g.map) {
        const native = cell(e)
        if (native.getAttribute("edge") === "1" || !isVisible(e, g.map))
            continue
        let type = kind(e) ?? "group"
        if (isJunction(e)) type = "junction"
        if (
            type === "group" &&
            native.getAttribute("vertex") === "1" &&
            styleOf(e, "container") !== "1" &&
            !g.members(id).some((m) => cell(m).getAttribute("vertex") === "1")
        )
            type = "obstacle"
        const owner = g.map.get(parentId(e))
        const offset =
            type === "pin"
                ? native.querySelector('mxGeometry > mxPoint[as="offset"]')
                : null
        cells.push({
            id,
            parent: parentId(e),
            kind: type,
            label:
                e.getAttribute("label") ?? native.getAttribute("value") ?? "",
            ...geometry(e),
            angle: Number(styleOf(e, "rotation") || 0),
            side:
                type === "pin" && owner
                    ? physicalSide(
                          e.getAttribute("chipSide") as Side,
                          styleOf(owner, "flipH") === "1",
                          styleOf(owner, "flipV") === "1",
                      )
                    : undefined,
            ox: Number(offset?.getAttribute("x") || 0),
            oy: Number(offset?.getAttribute("y") || 0),
        })
    }
    const scene = new CircuitRoutingScene(cells)
    for (const wire of wires) {
        const native = cell(wire),
            geo = native.querySelector("mxGeometry")
        if (!geo) continue
        const previous = Array.from(
            geo.querySelectorAll('Array[as="points"] > mxPoint'),
        ).map((p) => ({
            x: Number(p.getAttribute("x")),
            y: Number(p.getAttribute("y")),
        }))
        const signature = pointSignature(previous)
        if (previous.length && styleOf(wire, "chipAutoPath") !== signature)
            continue
        const route = scene.route(
            native.getAttribute("source") ?? "",
            native.getAttribute("target") ?? "",
            parentId(wire),
        )
        if (!route) continue
        const next = pointSignature(route.points)
        if (signature !== next) writePoints(geo, route.points)
        patchStyle(wire, {
            chipAutoPath: next,
            noEdgeStyle: route.blocked ? null : "1",
            chipRouteBlocked: route.blocked ? "1" : null,
        })
    }
}
