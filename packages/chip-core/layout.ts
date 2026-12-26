/** Port of flow_chart/chip_arch_editor/layout.py: deterministic layered ordering,
 * virtual vertices for long edges, barycenter sweeps and rejection of regressions. */

import type { Rect } from "./geometry.ts"
import { requiredEntry } from "./required.ts"

export type Pair = [string, string]
export interface LayoutNode extends Rect {
    id: string
    kind: string
    locked?: boolean
}
export interface LayoutResult {
    layers: string[][]
    crossingsBefore: number
    crossingsAfter: number
}

function expanded(layers: string[][], pairs: Pair[]) {
    const positions = new Map<string, number>(),
        ranks = new Map<string, number>()
    const work = layers.map((layer, rank) =>
        layer.map((id, pos) => {
            ranks.set(id, rank)
            positions.set(id, pos)
            return `n:${id}`
        }),
    )
    const hints = new Map(
        Array.from(positions, ([id, pos]) => [`n:${id}`, pos]),
    )
    const segments: Pair[] = []
    const sorted = [
        ...new Map(pairs.map((p) => [JSON.stringify(p), p])).values(),
    ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    sorted.forEach(([first, second], i) => {
        if (!ranks.has(first) || !ranks.has(second)) return
        let a = requiredEntry(ranks, first, "ranks entry"),
            b = requiredEntry(ranks, second, "ranks entry")
        if (a === b) return
        if (a > b) {
            ;[a, b] = [b, a]
            ;[first, second] = [second, first]
        }
        let previous = `n:${first}`
        for (let rank = a + 1; rank < b; rank++) {
            const dummy = `d:${i}:${rank}`,
                fraction = (rank - a) / (b - a)
            hints.set(
                dummy,
                requiredEntry(positions, first, "positions entry") *
                    (1 - fraction) +
                    requiredEntry(positions, second, "positions entry") *
                        fraction,
            )
            work[rank].push(dummy)
            segments.push([previous, dummy])
            previous = dummy
        }
        segments.push([previous, `n:${second}`])
    })
    for (const layer of work)
        layer.sort(
            (a, b) =>
                requiredEntry(hints, a, "hints entry") -
                    requiredEntry(hints, b, "hints entry") ||
                a.localeCompare(b),
        )
    return { layers: work, segments }
}
function adjacentCrossings(layers: string[][], segments: Pair[]) {
    let total = 0
    for (let i = 0; i + 1 < layers.length; i++) {
        const left = new Map(layers[i].map((id, n) => [id, n])),
            right = new Map(layers[i + 1].map((id, n) => [id, n]))
        const boundary = segments
            .filter(([a, b]) => left.has(a) && right.has(b))
            .map(([a, b]) => [
                requiredEntry(left, a, "left entry"),
                requiredEntry(right, b, "right entry"),
            ])
            .sort((a, b) => a[0] - b[0] || a[1] - b[1])
        const tree = new Array(right.size + 1).fill(0)
        const add = (pos: number) => {
            for (let n = pos + 1; n < tree.length; n += n & -n) tree[n]++
        }
        const prefix = (pos: number) => {
            let sum = 0
            for (let n = pos + 1; n > 0; n -= n & -n) sum += tree[n]
            return sum
        }
        let seen = 0,
            cursor = 0
        while (cursor < boundary.length) {
            let end = cursor
            while (
                end < boundary.length &&
                boundary[end][0] === boundary[cursor][0]
            )
                end++
            for (let n = cursor; n < end; n++)
                total += seen - prefix(boundary[n][1])
            for (let n = cursor; n < end; n++) {
                add(boundary[n][1])
                seen++
            }
            cursor = end
        }
    }
    return total
}
export function countCrossings(layers: string[][], pairs: Pair[]) {
    const graph = expanded(layers, pairs)
    return adjacentCrossings(graph.layers, graph.segments)
}
function stability(layers: string[][], positions: Map<string, number>) {
    return layers.reduce(
        (sum, layer) =>
            sum +
            layer.reduce(
                (s, id, i) =>
                    s +
                    Math.abs(
                        i - requiredEntry(positions, id, "positions entry"),
                    ),
                0,
            ),
        0,
    )
}
function barycenter(
    layer: string[],
    neighbors: Map<string, Set<string>>,
    adjacent: string[],
) {
    const positions = new Map(adjacent.map((id, i) => [id, i]))
    const order = new Map(layer.map((id, i) => [id, i]))
    const centers = new Map(
        layer.map((id, i) => {
            const n = [...(neighbors.get(id) ?? [])]
                .filter((key) => positions.has(key))
                .map((key) => requiredEntry(positions, key, "positions entry"))
            return [id, n.length ? n.reduce((a, b) => a + b, 0) / n.length : i]
        }),
    )
    return [...layer].sort(
        (a, b) =>
            requiredEntry(centers, a, "centers entry") -
                requiredEntry(centers, b, "centers entry") ||
            requiredEntry(order, a, "order entry") -
                requiredEntry(order, b, "order entry") ||
            a.localeCompare(b),
    )
}
export function stableLayeredLayout(
    orderedIds: string[],
    edgePairs: Pair[],
): LayoutResult {
    const ordered = [...new Set(orderedIds)],
        order = new Map(ordered.map((id, i) => [id, i]))
    const pairs = edgePairs.filter(
        ([a, b]) => a !== b && order.has(a) && order.has(b),
    )
    const ranks = new Map(ordered.map((id) => [id, 0]))
    const neighbors = new Map(ordered.map((id) => [id, new Set<string>()]))
    for (const [a, b] of pairs) {
        requiredEntry(neighbors, a, "neighbors entry").add(b)
        requiredEntry(neighbors, b, "neighbors entry").add(a)
    }
    for (const id of ordered)
        for (const next of requiredEntry(neighbors, id, "neighbors entry"))
            if (
                requiredEntry(order, next, "order entry") >
                requiredEntry(order, id, "order entry")
            )
                ranks.set(
                    next,
                    Math.max(
                        requiredEntry(ranks, next, "ranks entry"),
                        requiredEntry(ranks, id, "ranks entry") + 1,
                    ),
                )
    const layers: string[][] = []
    for (const id of ordered)
        (layers[requiredEntry(ranks, id, "ranks entry")] ??= []).push(id)
    const before = countCrossings(layers, pairs)
    if (layers.length < 2)
        return { layers, crossingsBefore: before, crossingsAfter: before }
    const graph = expanded(layers, pairs),
        down = new Map<string, Set<string>>(),
        up = new Map<string, Set<string>>()
    for (const [a, b] of graph.segments) {
        if (!down.has(a)) down.set(a, new Set())
        if (!up.has(b)) up.set(b, new Set())
        requiredEntry(down, a, "down entry").add(b)
        requiredEntry(up, b, "up entry").add(a)
    }
    const original = new Map(
        layers.flatMap((layer) => layer.map((id, pos) => [id, pos] as const)),
    )
    let candidate = graph.layers.map((l) => [...l]),
        best = layers.map((l) => [...l]),
        bestCount = before,
        bestStability = 0
    for (let sweep = 0; sweep < 6; sweep++) {
        for (let i = 1; i < candidate.length; i++)
            candidate[i] = barycenter(candidate[i], up, candidate[i - 1])
        for (let i = candidate.length - 2; i >= 0; i--)
            candidate[i] = barycenter(candidate[i], down, candidate[i + 1])
        const visible = candidate.map((l) =>
            l.filter((id) => id.startsWith("n:")).map((id) => id.slice(2)),
        )
        const count = countCrossings(visible, pairs),
            cost = stability(visible, original)
        if (
            count < bestCount ||
            (count === bestCount && cost < bestStability)
        ) {
            best = visible
            bestCount = count
            bestStability = cost
        }
    }
    return { layers: best, crossingsBefore: before, crossingsAfter: bestCount }
}

export function arrangeNodes(
    nodes: LayoutNode[],
    pairs: Pair[],
    signalOrder?: string[],
    obstacles: Rect[] = [],
) {
    if (nodes.length < 2)
        return { nodes, crossingsBefore: 0, crossingsAfter: 0 }
    const map = new Map(nodes.map((n) => [n.id, n])),
        validPairs = pairs.filter(([a, b]) => map.has(a) && map.has(b))
    let verticalBusVotes = 0,
        horizontalBusVotes = 0
    for (const id of validPairs.length
        ? validPairs.flat()
        : nodes.map((n) => n.id)) {
        if (map.get(id)?.kind === "bus_v") verticalBusVotes++
        if (map.get(id)?.kind === "bus_h") horizontalBusVotes++
    }
    const left = Math.min(...nodes.map((n) => n.x)),
        top = Math.min(...nodes.map((n) => n.y))
    const right = Math.max(...nodes.map((n) => n.x + n.width)),
        bottom = Math.max(...nodes.map((n) => n.y + n.height))
    const horizontal = signalOrder
        ? true
        : verticalBusVotes !== horizontalBusVotes
          ? verticalBusVotes > horizontalBusVotes
          : right - left >= bottom - top
    const primary = (n: LayoutNode) =>
        horizontal ? n.x + n.width / 2 : n.y + n.height / 2
    const secondary = (n: LayoutNode) =>
        horizontal ? n.y + n.height / 2 : n.x + n.width / 2
    const ordered = signalOrder
        ? signalOrder.map((id) => requiredEntry(map, id, "map entry"))
        : [...nodes].sort(
              (a, b) =>
                  primary(a) - primary(b) ||
                  secondary(a) - secondary(b) ||
                  a.id.localeCompare(b.id),
          )
    const result = validPairs.length
        ? stableLayeredLayout(
              ordered.map((n) => n.id),
              validPairs,
          )
        : {
              layers: signalOrder
                  ? (() => {
                        const rows = Math.max(
                            1,
                            Math.ceil(Math.sqrt(ordered.length) / 1.2),
                        )
                        return Array.from(
                            { length: Math.ceil(ordered.length / rows) },
                            (_, i) =>
                                ordered
                                    .slice(i * rows, (i + 1) * rows)
                                    .map((n) => n.id),
                        )
                    })()
                  : ordered.map((n) => [n.id]),
              crossingsBefore: 0,
              crossingsAfter: 0,
          }
    const layers = result.layers.map((l) =>
        l.map((id) => ({ ...requiredEntry(map, id, "map entry") })),
    )
    const spans = layers.map(
        (l) =>
            l.reduce((s, n) => s + (horizontal ? n.height : n.width), 0) +
            Math.max(0, l.length - 1) * 28,
    )
    const span = Math.ceil(Math.max(...spans) / 10) * 10
    let cursor = horizontal ? left : top
    for (const [_i, layer] of layers.entries()) {
        if (layer.length === 1 && !layer[0].locked) {
            if (horizontal && layer[0].kind === "bus_v")
                layer[0].height = Math.max(layer[0].height, span)
            if (!horizontal && layer[0].kind === "bus_h")
                layer[0].width = Math.max(layer[0].width, span)
        }
        const breadth =
            layer.reduce((s, n) => s + (horizontal ? n.height : n.width), 0) +
            (layer.length - 1) * 28
        const depth = Math.max(
            ...layer.map((n) => (horizontal ? n.width : n.height)),
        )
        let cross = (horizontal ? top : left) + (span - breadth) / 2
        for (const n of layer) {
            if (!n.locked) {
                n.x = horizontal ? cursor + (depth - n.width) / 2 : cross
                n.y = horizontal ? cross : cursor + (depth - n.height) / 2
            }
            cross += (horizontal ? n.height : n.width) + 28
        }
        cursor += depth + 60
    }
    const output = layers.flat(),
        fixed = output.filter((n) => n.locked)
    // Fixed objects are barriers. Resolve candidate collisions without moving them.
    const placed = [...fixed, ...obstacles]
    for (const n of output.filter((node) => !node.locked)) {
        for (
            let attempt = 0;
            attempt <= output.length + obstacles.length;
            attempt++
        ) {
            const collision = placed.find(
                (p) =>
                    n.x < p.x + p.width + 12 &&
                    n.x + n.width + 12 > p.x &&
                    n.y < p.y + p.height + 12 &&
                    n.y + n.height + 12 > p.y,
            )
            if (!collision) break
            if (horizontal) n.y = collision.y + collision.height + 28
            else n.x = collision.x + collision.width + 28
        }
        placed.push(n)
    }
    return {
        nodes: output,
        crossingsBefore: result.crossingsBefore,
        crossingsAfter: result.crossingsAfter,
    }
}
