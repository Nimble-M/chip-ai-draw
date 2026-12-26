import type { Rect } from "./geometry.ts"
import {
    between,
    type Point,
    segmentHits,
    sharedLength,
    simplify,
    type Track,
} from "./orthogonal-path.ts"
import { requiredValue } from "./required.ts"

export { type Point, segmentHits } from "./orthogonal-path.ts"

export interface RouteNode extends Rect {
    id: string
    outline?: string
    kind: string
}

// Allow differently sized or slightly misaligned blocks in one column.
export function connectionPorts(source: RouteNode, target: RouteNode) {
    const overlap =
        Math.min(source.x + source.width, target.x + target.width) -
        Math.max(source.x, target.x)
    const sameColumn = overlap >= Math.min(source.width, target.width) / 2
    const leftward =
        !sameColumn && target.x + target.width / 2 < source.x + source.width / 2
    const rightward = !sameColumn && !leftward
    const sx = leftward ? source.x : source.x + source.width
    const tx = rightward ? target.x : target.x + target.width
    const preferredY = (node: RouteNode, neighbor: RouteNode) => {
        const inset = Math.min(12, node.height / 3)
        const center = node.height <= neighbor.height ? node : neighbor
        return Math.max(
            node.y + inset,
            Math.min(
                node.y + node.height - inset,
                center.y + center.height / 2,
            ),
        )
    }
    return {
        start: [sx, preferredY(source, target)] as Point,
        end: [tx, preferredY(target, source)] as Point,
        startDirection: [leftward ? -1 : 1, 0] as Point,
        endDirection: [rightward ? -1 : 1, 0] as Point,
    }
}

export function routeScore(points: Point[], obstacles: Rect[]) {
    let hits = 0,
        length = 0
    for (let i = 1; i < points.length; i++) {
        length +=
            Math.abs(points[i][0] - points[i - 1][0]) +
            Math.abs(points[i][1] - points[i - 1][1])
        hits += obstacles.filter((r) =>
            segmentHits(points[i - 1], points[i], r),
        ).length
    }
    return [hits, Math.max(0, points.length - 2), length]
}
// Allocate a separate terminal even for reciprocal edges on the same side.
// Split the largest remaining gap when the preferred ordinate is occupied.
function freePort(port: Point, node: RouteNode, occupied: Track[]) {
    const inset = Math.min(4, node.height / 4)
    const top = node.y + inset,
        bottom = node.y + node.height - inset
    const used = occupied
        .filter(
            ({ a, b }) =>
                a[1] === b[1] &&
                Math.min(a[0], b[0]) <= port[0] &&
                port[0] <= Math.max(a[0], b[0]) &&
                a[1] >= top &&
                a[1] <= bottom,
        )
        .map(({ a }) => a[1])
    if (
        used.every(
            (y) => Math.abs(y - port[1]) >= Math.min(10, node.height / 4),
        )
    )
        return
    used.sort((a, b) => a - b)
    let spacing = used[0] - top
    port[1] = top
    const last = used[used.length - 1]
    if (bottom - last > spacing) {
        spacing = bottom - last
        port[1] = bottom
    }
    for (let i = 1; i < used.length; i++) {
        const halfGap = (used[i] - used[i - 1]) / 2
        if (halfGap > spacing) {
            spacing = halfGap
            port[1] = used[i - 1] + halfGap
        }
    }
}

export function routeEdge(
    source: RouteNode,
    target: RouteNode,
    allNodes: RouteNode[] = [],
    occupied: Track[] = [],
    labelWidth = 0,
) {
    const ports = connectionPorts(source, target)
    const { start, end, startDirection: sd, endDirection: ed } = ports
    freePort(start, source, occupied)
    const reservedStart: Track = { a: start, b: [start[0] + sd[0], start[1]] }
    freePort(
        end,
        target,
        source.id === target.id ? [...occupied, reservedStart] : occupied,
    )
    const bodies = allNodes.filter(
        (n) =>
            n.id !== source.id && n.id !== target.id && n.kind !== "container",
    )
    const shared = (a: Point, b: Point) =>
        occupied.some((t) => sharedLength(a, b, t) > 0)
    const direct =
        start[1] === end[1] &&
        sd[0] !== ed[0] &&
        (end[0] - start[0]) * sd[0] > 0
    if (
        direct &&
        !shared(start, end) &&
        !bodies.some((n) => segmentHits(start, end, n))
    )
        return { ...ports, points: [start, end], collisions: 0 }
    const gap = Math.abs(end[0] - start[0])
    const stub =
        sd[0] === ed[0] ? Math.max(24, labelWidth + 12) : Math.min(20, gap / 3)
    let fallback: Point[] | undefined
    for (const clearance of [10, 0]) {
        const obstacles = bodies.map((n) => ({
            x: n.x - clearance,
            y: n.y - clearance,
            width: n.width + 2 * clearance,
            height: n.height + 2 * clearance,
        }))
        // Include terminal bodies in the search so a dogleg cannot double back through them.
        const boxes = [source, target, ...obstacles]
        for (const reach of new Set([
            stub,
            Math.min(stub, 12),
            Math.min(stub, 2),
        ])) {
            const a: Point = [start[0] + sd[0] * reach, start[1]]
            const b: Point = [end[0] + ed[0] * reach, end[1]]
            const simple = simplify([start, a, [a[0], b[1]], b, end])
            fallback ??= simple
            if (
                obstacles.some(
                    (o) => segmentHits(start, a, o) || segmentHits(end, b, o),
                ) ||
                shared(start, a) ||
                shared(end, b)
            )
                continue
            const path = between(
                a,
                b,
                boxes,
                [],
                [...occupied, { a: start, b: a }, { a: end, b }],
                true,
            )
            if (path)
                return {
                    ...ports,
                    points: simplify([start, ...path, end]),
                    collisions: 0,
                }
        }
    }
    const points = requiredValue(fallback, "fallback")
    return {
        ...ports,
        points,
        collisions: routeScore(points, [source, target, ...bodies])[0],
    }
}

export function horizontalLabel(points: Point[]) {
    let total = 0,
        longest = 0,
        distance = 0
    for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i],
            [px, py] = points[i - 1]
        const length = Math.hypot(x - px, y - py)
        if (y === py && length > longest) {
            longest = length
            distance = total + length / 2
        }
        total += length
    }
    return longest ? (2 * distance) / total - 1 : undefined
}
