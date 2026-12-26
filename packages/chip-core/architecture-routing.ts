import { styleOf } from "./circuit-graph.ts"
import { type Point, sharedLength, type Track } from "./orthogonal-path.ts"
import { requiredValue } from "./required.ts"
import {
    connectionPorts,
    horizontalLabel,
    type RouteNode,
    routeEdge,
    routeScore,
} from "./routing.ts"
import {
    absoluteGeometry,
    byId,
    cell,
    cellId,
    isArrayMember,
    isLocked,
    isVisible,
    label,
    parentId,
} from "./xml.ts"

export function nodeKind(el: Element) {
    return (
        el.getAttribute("chipNodeKind") ||
        (cell(el).getAttribute("style")?.includes("swimlane")
            ? "container"
            : "block")
    )
}
function routeNode(el: Element, map: Map<string, Element>): RouteNode {
    const style = cell(el).getAttribute("style") ?? ""
    const outline = /(?:^|;)(?:shape=)?(rhombus|ellipse)(?:;|$)/.exec(
        style,
    )?.[1]
    return {
        id: cellId(el),
        kind: nodeKind(el),
        outline,
        ...absoluteGeometry(el, map),
    }
}
function routingScene(root: Element) {
    const map = byId(root)
    const nodes = [...map.values()]
        .filter(
            (el) =>
                cell(el).getAttribute("vertex") === "1" &&
                !isArrayMember(el, map) &&
                !el.hasAttribute("chipDecoration") &&
                !el.hasAttribute("chipKind") &&
                isVisible(el, map) &&
                cell(el)
                    .querySelector("mxGeometry")
                    ?.getAttribute("relative") !== "1",
        )
        .map((el) => routeNode(el, map))
        .filter((n) => n.width > 0 && n.height > 0)
    const nodeMap = new Map(nodes.map((n) => [n.id, n]))
    const edges = [...map.values()].flatMap((el) => {
        const mx = cell(el)
        if (
            mx.getAttribute("edge") !== "1" ||
            el.hasAttribute("chipKind") ||
            !isVisible(el, map)
        )
            return []
        const source = nodeMap.get(mx.getAttribute("source") || ""),
            target = nodeMap.get(mx.getAttribute("target") || "")
        if (!source || !target) return []
        return [{ el, mx, source, target }]
    })
    return { map, nodes, edges }
}
type SceneEdge = ReturnType<typeof routingScene>["edges"][number]
function savedPath(
    { el, mx, source, target }: SceneEdge,
    map: Map<string, Element>,
) {
    const anchor = (node: RouteNode, prefix: string): Point => [
        node.x +
            node.width * Number(styleOf(el, prefix + "X") ?? 0.5) +
            Number(styleOf(el, prefix + "Dx") ?? 0),
        node.y +
            node.height * Number(styleOf(el, prefix + "Y") ?? 0.5) +
            Number(styleOf(el, prefix + "Dy") ?? 0),
    ]
    const parent = map.get(parentId(el))
    const offset = parent ? absoluteGeometry(parent, map) : { x: 0, y: 0 }
    const points: Point[] = [anchor(source, "exit")]
    for (const p of Array.from(
        mx.querySelectorAll('mxGeometry > Array[as="points"] > mxPoint'),
    )) {
        points.push([
            Number(p.getAttribute("x")) + offset.x,
            Number(p.getAttribute("y")) + offset.y,
        ])
    }
    points.push(anchor(target, "entry"))
    return points
}
function tracksOf(points: Point[]): Track[] {
    return points.slice(1).map((b, i) => ({ a: points[i], b }))
}

function labelAboveSegment(mx: Element, points: Point[]) {
    const geometry = mx.querySelector("mxGeometry")
    if (geometry?.getAttribute("relative") !== "1") return false
    const offset = geometry.querySelector('mxPoint[as="offset"]')
    const tracks = tracksOf(points)
    const lengths = tracks.map(({ a, b }) =>
        Math.hypot(b[0] - a[0], b[1] - a[1]),
    )
    let distance =
        ((Number(geometry.getAttribute("x")) + 1) / 2) *
        lengths.reduce((a, b) => a + b, 0)
    for (const [i, { a, b }] of tracks.entries()) {
        if (distance <= lengths[i] + 0.001 && lengths[i] > 0) {
            if (Math.abs(a[1] - b[1]) > 0.001) return false
            const direction = Math.sign(b[0] - a[0])
            const x =
                a[0] +
                direction * distance +
                Number(offset?.getAttribute("x") ?? 0)
            const dy =
                Number(offset?.getAttribute("y") ?? 0) -
                direction * Number(geometry.getAttribute("y"))
            return (
                x >= Math.min(a[0], b[0]) && x <= Math.max(a[0], b[0]) && dy < 0
            )
        }
        distance -= lengths[i]
    }
    return false
}

// Read back the serialized geometry so an inspector also sees old or hand-edited routes.
export function measureArchitectureRoutes(root: Element) {
    const { map, nodes, edges } = routingScene(root)
    const occupied: Track[] = []
    const violations = []
    const orthogonal = edges.filter(
        (e) => e.el.getAttribute("chipRoute") === "orthogonal",
    )
    for (const edge of orthogonal) {
        const { el, source, target, mx } = edge
        const points = savedPath(edge, map)
        const tracks = tracksOf(points)
        const { startDirection, endDirection } = connectionPorts(source, target)
        const wrongSide =
            Number(styleOf(el, "exitX") ?? -1) !==
                (startDirection[0] + 1) / 2 ||
            Number(styleOf(el, "entryX") ?? -1) !== (endDirection[0] + 1) / 2 ||
            (points[1][0] - points[0][0]) * startDirection[0] <= 0 ||
            (requiredValue(points.at(-2), "route point")[0] -
                requiredValue(points.at(-1), "route point")[0]) *
                endDirection[0] <=
                0
        const sharedPixels = tracks.reduce(
            (sum, t) =>
                sum +
                occupied.reduce((n, o) => n + sharedLength(t.a, t.b, o), 0),
            0,
        )
        // A horizontal terminal segment starts on the outline of a diamond or ellipse,
        // which is inside its bounding box. Test that terminal at the box side.
        const boxPath = points.slice()
        boxPath[0] = [
            points[0][0] - Number(styleOf(el, "exitDx") ?? 0),
            points[0][1],
        ]
        boxPath[boxPath.length - 1] = [
            requiredValue(points.at(-1), "route point")[0] -
                Number(styleOf(el, "entryDx") ?? 0),
            requiredValue(points.at(-1), "route point")[1],
        ]
        const shapeHits = routeScore(
            boxPath,
            nodes.filter((n) => n.kind !== "container"),
        )[0]
        const nonOrthogonal = tracks.some(
            ({ a, b }) =>
                Math.abs(a[0] - b[0]) > 0.001 && Math.abs(a[1] - b[1]) > 0.001,
        )
        const misplacedLabel = !!label(el) && !labelAboveSegment(mx, points)
        if (
            wrongSide ||
            nonOrthogonal ||
            sharedPixels ||
            shapeHits ||
            misplacedLabel
        )
            violations.push({
                edgeId: cellId(el),
                wrongSide,
                nonOrthogonal,
                sharedPixels,
                shapeHits,
                misplacedLabel,
            })
        occupied.push(...tracks)
    }
    return { measuredEdges: orthogonal.length, violations }
}

function outlineOffset(node: RouteNode, port: Point, direction: number) {
    const y = Math.min(1, Math.abs((2 * (port[1] - node.y)) / node.height - 1))
    const inset =
        node.outline === "rhombus"
            ? y
            : node.outline === "ellipse"
              ? 1 - Math.sqrt(1 - y * y)
              : 0
    return ((-direction * node.width) / 2) * inset
}

export function routeArchitecture(root: Element, ids: string[] = []) {
    const { map, nodes, edges } = routingScene(root)
    const chosen = new Set(ids)
    const occupied: Track[] = []
    const selected = edges.filter((edge) => {
        const { el, source, target } = edge
        if (
            !isLocked(el, map) &&
            (chosen.size
                ? [cellId(el), source.id, target.id].some((id) =>
                      chosen.has(id),
                  )
                : el.hasAttribute("chipRoute"))
        )
            return true
        if (
            el.hasAttribute("chipRoute") ||
            styleOf(el, "noEdgeStyle") === "1" ||
            (styleOf(el, "exitX") !== undefined &&
                styleOf(el, "entryX") !== undefined)
        )
            occupied.push(...tracksOf(savedPath(edge, map)))
        return false
    })
    let routed = 0,
        collisions = 0
    for (const { el, mx, source, target } of selected) {
        const straight = el.getAttribute("chipRoute") === "straight"
        const labelText = label(el).replace(/<[^>]*>/g, "")
        const routedEdge = routeEdge(
            source,
            target,
            nodes,
            occupied,
            Math.min(320, Array.from(labelText).length * 8),
        )
        const path = straight
            ? [routedEdge.start, routedEdge.end]
            : routedEdge.points
        const { start, end } = routedEdge
        const exitDx = outlineOffset(
            source,
            start,
            routedEdge.startDirection[0],
        )
        const entryDx = outlineOffset(target, end, routedEdge.endDirection[0])
        path[0] = [start[0] + exitDx, start[1]]
        path[path.length - 1] = [end[0] + entryDx, end[1]]
        occupied.push(...tracksOf(path))
        const ports = `exitX=${(start[0] - source.x) / source.width};exitY=${(start[1] - source.y) / source.height};entryX=${(end[0] - target.x) / target.width};entryY=${(end[1] - target.y) / target.height};exitPerimeter=0;entryPerimeter=0;${exitDx ? `exitDx=${exitDx};` : ""}${entryDx ? `entryDx=${entryDx};` : ""}`
        const existing = (mx.getAttribute("style") || "")
            .split(";")
            .filter(
                (s) =>
                    !/^(?:noEdgeStyle|edgeStyle|exitDx|exitDy|entryDx|entryDy|exitX|exitY|entryX|entryY|exitPerimeter|entryPerimeter|orthogonalLoop|jettySize)=/.test(
                        s,
                    ),
            )
            .filter(Boolean)
            .join(";")
        mx.setAttribute("style", `${existing};${ports}noEdgeStyle=1;`)
        const old = mx.querySelector("mxGeometry")
        const g = root.ownerDocument.createElement("mxGeometry")
        g.setAttribute("relative", "1")
        g.setAttribute("as", "geometry")
        // Keep other geometry attributes, including positions on straight edges.
        if (old) {
            for (const a of Array.from(old.attributes))
                if (a.name !== "as" && a.name !== "relative")
                    g.setAttribute(a.name, a.value)
            for (const child of Array.from(old.children))
                if (child.getAttribute("as") !== "points")
                    g.appendChild(child.cloneNode(true))
        }
        if (!straight && labelText) {
            const x = horizontalLabel(path)
            if (x !== undefined) {
                g.setAttribute("x", String(x))
                g.removeAttribute("y")
                g.querySelector('mxPoint[as="offset"]')?.remove()
                const offset = root.ownerDocument.createElement("mxPoint")
                offset.setAttribute("as", "offset")
                offset.setAttribute(
                    "y",
                    String(
                        -Math.ceil(Number(styleOf(el, "fontSize") || 12) / 2) -
                            5,
                    ),
                )
                g.appendChild(offset)
            }
        }
        if (!straight && routedEdge.points.length > 2) {
            const parent = map.get(parentId(el)),
                offset = parent ? absoluteGeometry(parent, map) : { x: 0, y: 0 }
            const points = root.ownerDocument.createElement("Array")
            points.setAttribute("as", "points")
            for (const [x, y] of routedEdge.points.slice(1, -1)) {
                const p = root.ownerDocument.createElement("mxPoint")
                p.setAttribute("x", String(x - offset.x))
                p.setAttribute("y", String(y - offset.y))
                points.appendChild(p)
            }
            g.appendChild(points)
        }
        if (old) mx.replaceChild(g, old)
        else mx.appendChild(g)
        el.setAttribute("chipRoute", straight ? "straight" : "orthogonal")
        routed++
        collisions += routedEdge.collisions
    }
    return { routed, collisions }
}
