import { type Endpoint, editDevice, editWire } from "./circuit-edit.ts"
import {
    type CircuitGraph,
    circuitSnapshot,
    freshId,
    isTerminal,
    kind,
    patchStyle,
    styleOf,
} from "./circuit-graph.ts"
import { configureModule, insertModule } from "./circuit-modules.ts"
import type { CircuitOperation } from "./circuit-schema.ts"
import { routeCircuitWires } from "./circuit-wire-paths.ts"
import { arrangeNodes, type Pair } from "./layout.ts"
import { type LibraryModule, resolveLibraryModule } from "./library-format.ts"
import { instantiateLibrary } from "./library-instance.ts"
import { requiredEntry, requiredValue } from "./required.ts"
import {
    cell,
    cellId,
    geometry,
    isLocked,
    isVisible,
    parentId,
    setGeometry,
} from "./xml.ts"

function selected(g: CircuitGraph, ids: string[]) {
    return [...new Set(ids)].map((id) => {
        const e = g.get(id)
        if (!["device", "module"].includes(kind(e) ?? ""))
            throw new Error("请选择器件或模块 · " + id)
        return e
    })
}
function duplicate(g: CircuitGraph, ids: string[], dx?: number, dy = 0) {
    const roots = selected(g, ids)
    // Place new instances beyond the existing siblings by default so neither
    // the source nor an earlier duplicate is covered.
    if (dx === undefined) {
        const parents = new Set(roots.map(parentId))
        const siblings = [...parents]
            .flatMap((id) => g.members(id))
            .filter((e) => cell(e)?.getAttribute("vertex") === "1")
        dx =
            Math.max(
                ...siblings.map((e) => geometry(e).x + geometry(e).width),
            ) +
            60 -
            Math.min(...roots.map((e) => geometry(e).x))
    }
    for (const e of roots) {
        const parent = g.map.get(parentId(e))
        if (parent) g.editable(parent)
    }
    const closure = g.subtree(roots.map(cellId))
    // Include wires between selected siblings even if their native parent is a layer.
    for (const [id, e] of g.map) {
        const mx = cell(e)
        if (mx?.getAttribute("edge") !== "1") continue
        const src = mx.getAttribute("source"),
            dst = mx.getAttribute("target")
        if (src && dst && closure.has(src) && closure.has(dst))
            for (const child of g.subtree([id])) closure.add(child)
        else if ((src && !closure.has(src)) || (dst && !closure.has(dst)))
            for (const child of g.subtree([id])) closure.delete(child)
    }
    const remap = new Map(
        [...closure].map((id) => [id, freshId(kind(g.get(id)) || "cell")]),
    )
    for (const id of closure) {
        const e = g.get(id),
            copy = e.cloneNode(true) as Element,
            mx = cell(copy)
        copy.setAttribute("id", requiredEntry(remap, id, "remap entry"))
        const parent = remap.get(parentId(e))
        if (parent) mx.setAttribute("parent", parent)
        for (const key of ["source", "target"]) {
            const peer = mx.getAttribute(key)
            if (peer && remap.has(peer))
                mx.setAttribute(key, requiredEntry(remap, peer, "remap entry"))
            const port = styleOf(e, key + "Port")
            if (port && remap.has(port))
                patchStyle(copy, {
                    [key + "Port"]: requiredEntry(remap, port, "remap entry"),
                })
        }
        if (!parent && mx.getAttribute("vertex") === "1") {
            const rect = geometry(e)
            setGeometry(copy, { ...rect, x: rect.x + dx, y: rect.y + dy })
        }
        if (!parent && mx.getAttribute("edge") === "1") {
            for (const p of Array.from(
                mx.querySelectorAll(
                    "mxGeometry > Array > mxPoint, mxGeometry > mxPoint",
                ),
            )) {
                if (p.getAttribute("as") === "offset") continue
                p.setAttribute("x", String(Number(p.getAttribute("x")) + dx))
                p.setAttribute("y", String(Number(p.getAttribute("y")) + dy))
            }
        }
        g.add(copy)
        if (!parent && mx.getAttribute("vertex") === "1") g.fitMember(copy)
    }
    return {
        ids: roots.map((e) => requiredEntry(remap, cellId(e), "remap entry")),
        mapping: Object.fromEntries(remap),
    }
}
// Kahn ordering keeps signal sources on the left; break feedback loops in the existing visual order.
function signalOrder(ids: string[], edges: Pair[]) {
    const remaining = new Set(ids),
        incoming = new Map(ids.map((id) => [id, 0])),
        outputs = new Map<string, string[]>()
    for (const [s, t] of edges) {
        incoming.set(t, requiredEntry(incoming, t, "incoming entry") + 1)
        const next = outputs.get(s) ?? []
        next.push(t)
        outputs.set(s, next)
    }
    const result: string[] = []
    while (remaining.size) {
        const id =
            [...remaining].find((i) => !incoming.get(i)) ??
            requiredValue(remaining.values().next().value, "diagram value")
        remaining.delete(id)
        result.push(id)
        for (const next of outputs.get(id) ?? [])
            incoming.set(
                next,
                requiredEntry(incoming, next, "incoming entry") - 1,
            )
    }
    return result
}
function layout(
    g: CircuitGraph,
    op: Extract<CircuitOperation, { op: "layout" }>,
) {
    if (!!op.module === !!op.ids)
        throw new Error("布局需要指定选区 ids 或一个 module")
    if (op.module) g.editable(g.get(op.module, "module"))
    const group = op.module
        ? g
              .members(op.module)
              .filter((e) => kind(e) === "device" || kind(e) === "module")
        : selected(g, requiredValue(op.ids, "op.ids"))
    if (new Set(group.map(parentId)).size > 1)
        throw new Error("请在同一图层或同一模块内选择布局对象")
    const nodes = group.map((e) => ({
        id: cellId(e),
        ...geometry(e),
        kind: "block",
        locked: isLocked(e, g.map),
    }))
    if (!nodes.length) throw new Error("选定范围内没有可排列的器件")
    if (op.mode === "flow") {
        const ids = new Set(nodes.map((n) => n.id)),
            pairs: Pair[] = []
        const project = (id: string) => {
            let e = g.map.get(id)
            if (!isTerminal(e)) return null
            if (kind(e) === "pin")
                e = g.map.get(parentId(requiredValue(e, "e")))
            if (e && ids.has(cellId(e))) return cellId(e)
            return e && ids.has(parentId(e)) ? parentId(e) : null
        }
        for (const e of g.map.values()) {
            const mx = cell(e)
            if (mx?.getAttribute("edge") !== "1") continue
            const a = project(mx.getAttribute("source") ?? ""),
                b = project(mx.getAttribute("target") ?? "")
            if (a && b && a !== b) pairs.push([a, b])
        }
        const order = signalOrder(
            [...nodes].sort((a, b) => a.x - b.x || a.y - b.y).map((n) => n.id),
            pairs,
        )
        const obstacles = g
            .members(parentId(group[0]))
            .filter(
                (e) =>
                    !ids.has(cellId(e)) &&
                    kind(e) !== "pin" &&
                    cell(e)?.getAttribute("vertex") === "1" &&
                    isVisible(e, g.map),
            )
            .map(geometry)
        const arranged = arrangeNodes(nodes, pairs, order, obstacles)
        for (const n of arranged.nodes)
            if (!n.locked)
                setGeometry(g.get(n.id), {
                    x: n.x,
                    y: n.y,
                    width: n.width,
                    height: n.height,
                })
    } else {
        const axis = op.mode.endsWith("x") ? "x" : "y",
            size = axis === "x" ? "width" : "height"
        const align = op.mode.startsWith("align"),
            cross = axis === "x" ? "y" : "x",
            along = align ? cross : axis
        const extent = along === "x" ? "width" : "height"
        const fixedEdges = g
            .members(parentId(group[0]))
            .filter(
                (e) =>
                    !group.includes(e) &&
                    kind(e) !== "pin" &&
                    cell(e).getAttribute("vertex") === "1" &&
                    isVisible(e, g.map),
            )
            .map(geometry)
        const taken = [...fixedEdges, ...nodes.filter((n) => n.locked)]
        const start = Math.min(...nodes.map((n) => n[axis])),
            end = Math.max(...nodes.map((n) => n[axis] + n[size]))
        const anchor = nodes.find((n) => n.locked)?.[axis] ?? start
        const gap = Math.max(
            24,
            (end - start - nodes.reduce((sum, n) => sum + n[size], 0)) /
                Math.max(1, nodes.length - 1),
        )
        nodes.sort(
            (a, b) =>
                a[along] - b[along] ||
                a[axis] - b[axis] ||
                a.id.localeCompare(b.id),
        )
        let cursor = start
        for (const n of nodes) {
            if (n.locked) {
                if (!align) cursor = Math.max(cursor, n[axis] + n[size] + gap)
                continue
            }
            const pos = {
                ...geometry(g.get(n.id)),
                [axis]: align ? anchor : cursor,
            }
            // Alignment can stack previously adjacent gates on top of each other.
            // Slide only along the free axis and keep locked or outside objects fixed.
            for (;;) {
                const hit = taken.find(
                    (b) =>
                        pos.x < b.x + b.width + 18 &&
                        pos.x + pos.width + 18 > b.x &&
                        pos.y < b.y + b.height + 18 &&
                        pos.y + pos.height + 18 > b.y,
                )
                if (!hit) break
                pos[along] = hit[along] + hit[extent] + 24
            }
            setGeometry(g.get(n.id), pos)
            taken.push(pos)
            if (!align) cursor = pos[axis] + pos[size] + gap
        }
    }
    if (op.module) {
        const module = g.get(op.module),
            r = geometry(module),
            boxes = group.map(geometry)
        setGeometry(module, {
            ...r,
            width: Math.max(r.width, ...boxes.map((b) => b.x + b.width + 48)),
            height: Math.max(
                r.height,
                ...boxes.map((b) => b.y + b.height + 36),
            ),
        })
    }
    const moved = nodes.filter((n) => {
        const pos = geometry(g.get(n.id))
        return pos.x !== n.x || pos.y !== n.y
    }).length
    return { ids: nodes.filter((n) => !n.locked).map((n) => n.id), moved }
}
export function editCircuit(
    g: CircuitGraph,
    operations: CircuitOperation[],
    library: LibraryModule[] = [],
) {
    const aliases = new Map<string, string>(),
        results: Record<string, unknown>[] = []
    const resolve = (id: string) => aliases.get(id) ?? id
    const ref = (end: Endpoint) =>
        typeof end === "string"
            ? resolve(end)
            : { ...end, device: resolve(end.device) }
    for (const [index, op] of operations.entries()) {
        try {
            let result: Record<string, unknown>
            switch (op.op) {
                case "create": {
                    const parent = op.parent
                        ? g.editable(g.get(resolve(op.parent), "module"))
                        : undefined
                    result = {
                        id: cellId(editDevice(g, op, parent && cellId(parent))),
                    }
                    break
                }
                case "configure": {
                    const e = editDevice(g, { ...op, id: resolve(op.id) })
                    if (op.config?.bits !== undefined)
                        e.removeAttribute("chipInheritBits")
                    result = { id: cellId(e) }
                    break
                }
                case "insert_library": {
                    const definition = resolveLibraryModule(
                        library,
                        op.module_id,
                        op.version,
                    )
                    const el = instantiateLibrary(g, definition, op)
                    result = {
                        id: cellId(el),
                        module_id: definition.id,
                        version: definition.version,
                        ports: g
                            .members(cellId(el))
                            .filter((p) => kind(p) === "pin")
                            .map((p) => ({
                                key: p.getAttribute("chipPin"),
                                id: cellId(p),
                                bits: Number(p.getAttribute("chipBits")),
                            })),
                    }
                    break
                }
                case "insert_module":
                    result = { id: cellId(insertModule(g, op)) }
                    break
                case "configure_module":
                    result = {
                        id: cellId(
                            configureModule(g, { ...op, id: resolve(op.id) }),
                        ),
                    }
                    break
                case "connect":
                    result = {
                        id: editWire(g, {
                            ...op,
                            source: ref(op.source),
                            target: ref(op.target),
                        }),
                    }
                    break
                case "wire":
                    result = {
                        id: editWire(g, {
                            ...op,
                            id: resolve(op.id),
                            source: op.source && ref(op.source),
                            target: op.target && ref(op.target),
                        }),
                    }
                    break
                case "delete_wire":
                    result = { id: editWire(g, { ...op, id: resolve(op.id) }) }
                    break
                case "layout":
                    result = layout(g, {
                        ...op,
                        ids: op.ids?.map(resolve),
                        module: op.module && resolve(op.module),
                    })
                    break
                case "duplicate":
                    result = duplicate(g, op.ids.map(resolve), op.dx, op.dy)
                    break
            }
            if ("as" in op && op.as) {
                if (aliases.has(op.as))
                    throw new Error("重复的批内别名 · " + op.as)
                aliases.set(op.as, String(result.id))
            }
            results.push({ op: op.op, ...result })
        } catch (error) {
            throw new Error(
                `operations[${index}] ${op.op}: ${error instanceof Error ? error.message : String(error)}`,
            )
        }
    }
    routeCircuitWires(g)
    return { results, warnings: circuitSnapshot(g).warnings }
}
