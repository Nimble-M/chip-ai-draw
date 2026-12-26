import type { Rect } from "./geometry.ts"
import { requiredValue } from "./required.ts"
export type Point = [number, number]
const round = (n: number) => Math.round(n * 1000) / 1000
const length = (a: Point, b: Point) =>
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
export function segmentHits(a: Point, b: Point, rect: Rect) {
    if (a[0] === b[0])
        return (
            rect.x < a[0] &&
            a[0] < rect.x + rect.width &&
            Math.max(Math.min(a[1], b[1]), rect.y) <
                Math.min(Math.max(a[1], b[1]), rect.y + rect.height)
        )
    if (a[1] === b[1])
        return (
            rect.y < a[1] &&
            a[1] < rect.y + rect.height &&
            Math.max(Math.min(a[0], b[0]), rect.x) <
                Math.min(Math.max(a[0], b[0]), rect.x + rect.width)
        )
    return false
}
export function simplify(path: Point[]) {
    const out: Point[] = []
    for (const p of path) {
        const b = out.at(-1),
            a = out.at(-2)
        if (b && length(b, p) < 0.0001) continue
        if (
            a &&
            b &&
            ((a[0] === b[0] &&
                b[0] === p[0] &&
                (b[1] - a[1]) * (p[1] - b[1]) >= 0) ||
                (a[1] === b[1] &&
                    b[1] === p[1] &&
                    (b[0] - a[0]) * (p[0] - b[0]) >= 0))
        )
            out.pop()
        out.push(p)
    }
    return out
}
const clear = (a: Point, b: Point, boxes: Rect[]) =>
    !boxes.some((r) => segmentHits(a, b, r))
export type Track = { a: Point; b: Point }
export function sharedLength(a: Point, b: Point, track: Track) {
    for (const axis of [0, 1] as const) {
        if (
            a[axis] !== b[axis] ||
            track.a[axis] !== a[axis] ||
            track.b[axis] !== a[axis]
        )
            continue
        const along = 1 - axis
        return Math.max(
            0,
            Math.min(
                Math.max(a[along], b[along]),
                Math.max(track.a[along], track.b[along]),
            ) -
                Math.max(
                    Math.min(a[along], b[along]),
                    Math.min(track.a[along], track.b[along]),
                ),
        )
    }
    return 0
}
export function between(
    a: Point,
    b: Point,
    boxes: Rect[],
    labels: Rect[],
    occupied: Track[],
    avoidShared = false,
): Point[] | undefined {
    const mx = round((a[0] + b[0]) / 2),
        my = round((a[1] + b[1]) / 2)
    const quick: Point[][] = [
        [a, [b[0], a[1]], b],
        [a, [a[0], b[1]], b],
        [a, [mx, a[1]], [mx, b[1]], b],
        [a, [a[0], my], [b[0], my], b],
    ]
    for (const offset of [12, -12, 24, -24]) {
        quick.push(
            [a, [mx + offset, a[1]], [mx + offset, b[1]], b],
            [a, [a[0], my + offset], [b[0], my + offset], b],
        )
    }
    let best: Point[] | undefined
    let lowest = Infinity
    for (const path of quick) {
        if (!path.every((p, i) => !i || clear(path[i - 1], p, boxes))) continue
        let penalty = 0
        for (let i = 1; i < path.length; i++) {
            for (const track of occupied)
                penalty += sharedLength(path[i - 1], path[i], track)
            if (!clear(path[i - 1], path[i], labels)) penalty += 1000
        }
        if (!penalty) return simplify(path)
        if (avoidShared) continue
        if (penalty < lowest) {
            best = path
            lowest = penalty
        }
    }
    // If quick paths would share a track with a different signal, search for a parallel lane.
    // Rectilinear visibility grid. Coordinates on obstacle boundaries are legal tracks.
    const axis = (i: 0 | 1) =>
        [
            ...new Set([
                a[i],
                a[i] - 12,
                a[i] + 12,
                b[i],
                b[i] - 12,
                b[i] + 12,
                ...(avoidShared
                    ? occupied.flatMap(({ a, b }) => [
                          a[i] - 10,
                          a[i] + 10,
                          b[i] - 10,
                          b[i] + 10,
                      ])
                    : []),
                ...boxes
                    .flatMap((r) =>
                        i === 0 ? [r.x, r.x + r.width] : [r.y, r.y + r.height],
                    )
                    .map(round),
            ]),
        ].sort((x, y) => x - y)
    const xs = axis(0),
        ys = axis(1),
        cols = xs.length,
        index = (p: Point) => ys.indexOf(p[1]) * cols + xs.indexOf(p[0])
    const start = index(a),
        end = index(b),
        key = (n: number, d: number) => 3 * n + d
    const prev = new Map<number, number>(),
        cost = new Map<number, number>(),
        queue: { n: number; d: number; g: number; f: number }[] = []
    const push = (n: number, d: number, g: number, from?: number) => {
        const k = key(n, d)
        if (g >= (cost.get(k) ?? Infinity)) return
        cost.set(k, g)
        if (from !== undefined) prev.set(k, from)
        const pt: Point = [xs[n % cols], ys[Math.floor(n / cols)]]
        const item = { n, d, g, f: g + length(pt, b) }
        let i = queue.length
        queue.push(item)
        while (i) {
            const parent = (i - 1) >> 1
            if (queue[parent].f <= item.f) break
            queue[i] = queue[parent]
            i = parent
        }
        queue[i] = item
    }
    push(start, 0, 0)
    while (queue.length) {
        const head = queue[0],
            tail = requiredValue(queue.pop(), "queue.pop()")
        if (queue.length) {
            let i = 0
            while (i * 2 + 1 < queue.length) {
                let j = i * 2 + 1
                if (j + 1 < queue.length && queue[j + 1].f < queue[j].f) j++
                if (queue[j].f >= tail.f) break
                queue[i] = queue[j]
                i = j
            }
            queue[i] = tail
        }
        const k = key(head.n, head.d)
        if (head.g !== cost.get(k)) continue
        if (head.n === end) {
            const result: Point[] = []
            let cursor: number | undefined = k
            while (cursor !== undefined) {
                const n = Math.floor(cursor / 3)
                result.push([xs[n % cols], ys[Math.floor(n / cols)]])
                cursor = prev.get(cursor)
            }
            return simplify(result.reverse())
        }
        const x = head.n % cols,
            y = Math.floor(head.n / cols),
            p: Point = [xs[x], ys[y]]
        for (const [xx, yy, dd] of [
            [x + 1, y, 1],
            [x - 1, y, 1],
            [x, y + 1, 2],
            [x, y - 1, 2],
        ]) {
            if (xx < 0 || yy < 0 || xx >= cols || yy >= ys.length) continue
            const q: Point = [xs[xx], ys[yy]]
            if (!clear(p, q, boxes)) continue
            const shared = occupied.reduce(
                (sum, track) => sum + sharedLength(p, q, track),
                0,
            )
            if (avoidShared && shared > 0) continue
            const labelCost = clear(p, q, labels) ? 0 : 1000
            const turnCost = head.d && head.d !== dd ? 18 : 0
            push(
                yy * cols + xx,
                dd,
                head.g + length(p, q) + shared * 6 + labelCost + turnCost,
                k,
            )
        }
    }
    return best && simplify(best)
}
