import type { Side } from "./circuit-schema.ts"
import type { Rect } from "./geometry.ts"
import {
    between,
    type Point,
    segmentHits,
    type Track,
} from "./orthogonal-path.ts"

export type RoutingCell = Rect & {
    id: string
    parent: string
    kind: string
    label?: string
    angle?: number
    side?: Side
    ox?: number
    oy?: number
}
type Port = { point: Point; owner: RoutingCell; side?: Side }
const unit: Record<Side, Point> = {
    left: [-1, 0],
    right: [1, 0],
    top: [0, -1],
    bottom: [0, 1],
}
const round = (n: number) => Math.round(n * 1000) / 1000
const inside = (p: Point, r: Rect) =>
    p[0] > r.x && p[0] < r.x + r.width && p[1] > r.y && p[1] < r.y + r.height
const extend = (r: Rect, delta: number) => ({
    x: r.x - delta,
    y: r.y - delta,
    width: r.width + 2 * delta,
    height: r.height + 2 * delta,
})
const rotated = (x: number, y: number, angle: number): Point => {
    const a = (angle * Math.PI) / 180
    return [
        round(x * Math.cos(a) - y * Math.sin(a)),
        round(x * Math.sin(a) + y * Math.cos(a)),
    ]
}
function bounds(r: RoutingCell): Rect {
    const angle = ((r.angle ?? 0) * Math.PI) / 180,
        w =
            Math.abs(r.width * Math.cos(angle)) +
            Math.abs(r.height * Math.sin(angle)),
        h =
            Math.abs(r.width * Math.sin(angle)) +
            Math.abs(r.height * Math.cos(angle))
    return {
        x: round(r.x + (r.width - w) / 2),
        y: round(r.y + (r.height - h) / 2),
        width: round(w),
        height: round(h),
    }
}
export const pointSignature = (points: { x: number; y: number }[]) =>
    points.map((p) => round(p.x) + "," + round(p.y)).join("|") || "-"
export class CircuitRoutingScene {
    readonly cells = new Map<string, RoutingCell>()
    private bodies: { id: string; rect: Rect }[] = []
    private labels: Rect[] = []
    private tracks: (Track & { source: string })[] = []
    constructor(input: RoutingCell[]) {
        const raw = new Map(input.map((n) => [n.id, n]))
        const visit = (n: RoutingCell, path: Set<string>): RoutingCell => {
            const existing = this.cells.get(n.id)
            if (existing) return existing
            const local = { ...n }
            path.add(n.id)
            const p = raw.get(n.parent)
            if (p && !path.has(p.id)) {
                const owner = visit(p, path)
                if (n.kind === "pin") {
                    const [dx, dy] = rotated(
                        n.x * owner.width +
                            (n.ox ?? 0) +
                            n.width / 2 -
                            owner.width / 2,
                        n.y * owner.height +
                            (n.oy ?? 0) +
                            n.height / 2 -
                            owner.height / 2,
                        owner.angle ?? 0,
                    )
                    local.x = round(owner.x + owner.width / 2 + dx)
                    local.y = round(owner.y + owner.height / 2 + dy)
                } else {
                    local.x += owner.x
                    local.y += owner.y
                }
            }
            this.cells.set(n.id, local)
            return local
        }
        for (const n of input) visit(n, new Set())
        this.bodies = [...this.cells.values()]
            .filter((n) => n.kind === "device" || n.kind === "obstacle")
            .map((n) => ({ id: n.id, rect: bounds(n) }))
        for (const device of this.cells.values()) {
            if (device.kind !== "device" || !device.label) continue
            const r = bounds(device),
                width = Math.min(320, device.label.length * 8 + 8)
            this.labels.push({
                x: r.x + (r.width - width) / 2,
                y: r.y - 24,
                width,
                height: 21,
            })
        }
    }
    private port(id: string): Port | undefined {
        const p = this.cells.get(id)
        if (!p) return
        if (p.kind === "junction")
            return { point: [p.x + p.width / 2, p.y + p.height / 2], owner: p }
        const owner = this.cells.get(p.parent)
        if (p.kind === "pin" && owner)
            return { point: [p.x, p.y], side: p.side, owner }
    }
    route(source: string, target: string, parent: string) {
        const a = this.port(source),
            b = this.port(target)
        if (!a || !b) return
        const dir = (p: Port, q: Port): Point => {
            let v = p.side
                ? unit[p.side]
                : [q.point[0] - p.point[0], q.point[1] - p.point[1]]
            if (p.side) {
                v = rotated(v[0], v[1], p.owner.angle ?? 0)
                if (p.owner.kind === "module" && p.owner.id === parent)
                    v = [-v[0], -v[1]]
            }
            return Math.abs(v[0]) >= Math.abs(v[1])
                ? [Math.sign(v[0]) || 1, 0]
                : [0, Math.sign(v[1]) || 1]
        }
        const stub = (p: Port, q: Port, margin: number): Point => {
            const [dx, dy] = dir(p, q),
                r = bounds(p.owner),
                x = p.point[0],
                y = p.point[1]
            const dist =
                p.owner.kind === "device"
                    ? dx < 0
                        ? x - r.x
                        : dx > 0
                          ? r.x + r.width - x
                          : dy < 0
                            ? y - r.y
                            : r.y + r.height - y
                    : 0
            return [
                round(x + dx * (Math.max(dist, 0) + margin)),
                round(y + dy * (Math.max(dist, 0) + margin)),
            ]
        }
        const origin = this.cells.get(parent)
        for (const clearance of [10, 0]) {
            const s = stub(a, b, clearance + 4),
                t = stub(b, a, clearance + 4)
            const boxes = this.bodies.map((item) => ({
                id: item.id,
                rect: extend(item.rect, clearance),
            }))
            if (
                boxes.some(
                    (o) =>
                        (o.id !== a.owner.id &&
                            (inside(a.point, o.rect) ||
                                segmentHits(a.point, s, o.rect))) ||
                        (o.id !== b.owner.id &&
                            (inside(b.point, o.rect) ||
                                segmentHits(t, b.point, o.rect))),
                )
            )
                continue
            const obstacles = boxes.map((o) => o.rect)
            const captions = this.labels.filter(
                (rect) => !inside(s, rect) && !inside(t, rect),
            )
            const occupied = this.tracks.filter(
                (track) => track.source !== source,
            )
            const path =
                between(s, t, obstacles.concat(captions), [], occupied) ??
                between(s, t, obstacles, captions, occupied)
            if (path) {
                const line = [a.point, ...path, b.point]
                for (let i = 1; i < line.length; i++)
                    this.tracks.push({ a: line[i - 1], b: line[i], source })
                return {
                    points: path.map(([x, y]) => ({
                        x: round(x - (origin?.x ?? 0)),
                        y: round(y - (origin?.y ?? 0)),
                    })),
                    blocked: false,
                }
            }
        }
        return { points: [], blocked: true }
    }
}
