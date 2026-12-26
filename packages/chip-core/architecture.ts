// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import { nodeKind, routeArchitecture } from "./architecture-routing.ts"
import { requiredEntry } from "./required.ts"

export { routeArchitecture } from "./architecture-routing.ts"

import { arrangeNodes, type LayoutNode, type Pair } from "./layout.ts"
import { type ArchitectureSpec, architectureSpecSchema } from "./schema.ts"
import {
    byId,
    cell,
    cellId,
    descendants,
    drawingLayer,
    elements,
    geometry,
    isArrayMember,
    isLocked,
    label,
    makeCell,
    nextDrawingX,
    parentId,
    setGeometry,
    setLabel,
    text,
    uniqueId,
} from "./xml.ts"

const DEFAULT_SIZES: Record<string, [number, number]> = {
    block: [150, 64],
    container: [380, 260],
    bus_h: [360, 28],
    bus_v: [28, 300],
    legend: [180, 100],
}
function styleNode(kind: string, fill: string, stroke: string, color: string) {
    const shape =
        kind === "container"
            ? "swimlane;startSize=34;horizontal=1;container=1;collapsible=0;recursiveResize=0;swimlaneFillColor=#FFFFFF;"
            : "rounded=1;arcSize=10;"
    return `${shape}html=1;whiteSpace=wrap;fillColor=${fill};strokeColor=${stroke};fontColor=${color};fontSize=12;${kind.startsWith("bus_") ? "fontStyle=1;" : ""}`
}
export function createArchitecture(root: Element, spec: ArchitectureSpec) {
    const keys = new Map<string, string>(),
        source = new Map(spec.nodes.map((n) => [n.key, n]))
    for (const n of spec.nodes) {
        if (keys.has(n.key)) throw new Error(`Duplicate node key: ${n.key}`)
        keys.set(n.key, "")
        const visited = new Set([n.key])
        let parent = n.parent
        while (parent) {
            if (visited.has(parent))
                throw new Error("Cyclic container relationship")
            visited.add(parent)
            const p = source.get(parent)
            if (p?.kind !== "container")
                throw new Error(`Invalid parent: ${parent}`)
            parent = p.parent
        }
        if (n.category && !spec.categories[n.category])
            throw new Error(`Unknown category: ${n.category}`)
    }
    for (const e of spec.edges)
        if (!keys.has(e.source) || !keys.has(e.target) || e.source === e.target)
            throw new Error(`Invalid connection: ${e.source} → ${e.target}`)
    const occupied = [...byId(root).keys()]
    let prefix = "chip-architecture-1"
    for (
        let n = 2;
        occupied.some((id) => id === prefix || id.startsWith(`${prefix}-`));
        n++
    )
        prefix = `chip-architecture-${n}`
    // Separate namespaces also protect existing native objects in mixed diagrams.
    let index = 0
    for (const key of keys.keys()) keys.set(key, `${prefix}-n${++index}`)
    const unpositioned =
        new Set(spec.nodes.map((n) => `${n.x},${n.y}`)).size === 1
    const layer = drawingLayer(root)
    const insertionX = nextDrawingX(root)
    const allPositions = new Map(
        spec.nodes.map((n, i) => [
            n.key,
            {
                x: unpositioned ? insertionX + (i % 4) * 220 : n.x,
                y: unpositioned ? 60 + Math.floor(i / 4) * 130 : n.y,
            },
        ]),
    )
    // Parent cells precede children for draw.io serialization and native copy/paste.
    const added = new Set<string>()
    const add = (key: string) => {
        if (added.has(key)) return
        const n = requiredEntry(source, key, "source entry")
        if (n.parent) add(n.parent)
        const category = n.category ? spec.categories[n.category] : undefined
        const pos = requiredEntry(allPositions, key, "allPositions entry"),
            p = n.parent
                ? requiredEntry(allPositions, n.parent, "allPositions entry")
                : { x: 0, y: 0 }
        const size = DEFAULT_SIZES[n.kind]
        const el = makeCell(
            root.ownerDocument,
            requiredEntry(keys, key, "keys entry"),
            n.parent ? requiredEntry(keys, n.parent, "keys entry") : layer,
            {
                x: pos.x - p.x,
                y: pos.y - p.y,
                width: n.width ?? size[0],
                height: n.height ?? size[1],
            },
            text(n.text),
            styleNode(
                n.kind,
                n.fill ??
                    category?.fill ??
                    (n.kind === "container"
                        ? "#EFF3F8"
                        : n.kind.startsWith("bus_")
                          ? "#DCE7F6"
                          : "#ECF3FA"),
                n.stroke ?? category?.stroke ?? "#6B829D",
                n.textColor ?? category?.text ?? "#233B53",
            ),
            {
                chipNodeKind: n.kind,
                chipContainerLayout: n.layout,
                chipNodeKey: n.key,
                ...(n.category ? { chipCategory: n.category } : {}),
                ...(n.locked ? { chipLocked: "1" } : {}),
            },
        )
        if (n.locked)
            cell(el).setAttribute(
                "style",
                cell(el).getAttribute("style") + "movable=0;resizable=0;",
            )
        root.appendChild(el)
        added.add(key)
    }
    for (const n of spec.nodes) add(n.key)
    spec.edges.forEach((e, i) => {
        const edge = root.ownerDocument.createElement("mxCell")
        edge.setAttribute("id", `${prefix}-e${i + 1}`)
        edge.setAttribute("parent", layer)
        edge.setAttribute("edge", "1")
        edge.setAttribute("source", requiredEntry(keys, e.source, "keys entry"))
        edge.setAttribute("target", requiredEntry(keys, e.target, "keys entry"))
        edge.setAttribute("value", text(e.label))
        const arrow =
            e.direction === "backward"
                ? "startArrow=block;endArrow=none;"
                : e.direction === "both"
                  ? "startArrow=block;endArrow=block;"
                  : e.direction === "none"
                    ? "endArrow=none;"
                    : "endArrow=block;"
        edge.setAttribute(
            "style",
            `html=1;rounded=0;strokeColor=${e.color ?? "#5A708D"};strokeWidth=${e.width ?? 1.5};${arrow}`,
        )
        edge.setAttribute("chipRoute", e.route)
        const g = root.ownerDocument.createElement("mxGeometry")
        g.setAttribute("relative", "1")
        g.setAttribute("as", "geometry")
        edge.appendChild(g)
        root.appendChild(edge)
    })
    expandContainers(root, new Set(keys.values()))
    if (unpositioned) layoutArchitecture(root, [...keys.values()])
    routeArchitecture(root, [...keys.values()])
    return { nodeIds: [...keys.values()], edgeCount: spec.edges.length }
}

function expandContainers(root: Element, ids?: Set<string>) {
    const map = byId(root)
    const containers = elements(root).filter(
        (e) =>
            e.getAttribute("chipNodeKind") === "container" &&
            (!ids || ids.has(cellId(e))),
    )
    // Inner containers first, even when their source order was arbitrary.
    containers.sort(
        (a, b) =>
            descendants(root, cellId(a)).length -
            descendants(root, cellId(b)).length,
    )
    for (const container of containers) {
        if (isLocked(container, map)) continue
        const children = elements(root).filter(
            (e) =>
                parentId(e) === cellId(container) &&
                cell(e).getAttribute("vertex") === "1",
        )
        if (!children.length) continue
        const r = geometry(container),
            boxes = children.map(geometry)
        const dx = Math.min(0, Math.min(...boxes.map((b) => b.x)) - 22)
        const dy = Math.min(0, Math.min(...boxes.map((b) => b.y)) - 56)
        if (dx || dy)
            for (const child of children) {
                const b = geometry(child)
                setGeometry(child, { ...b, x: b.x - dx, y: b.y - dy })
            }
        setGeometry(container, {
            x: r.x + dx,
            y: r.y + dy,
            width: Math.max(
                r.width - dx,
                ...boxes.map((b) => b.x - dx + b.width + 22),
            ),
            height: Math.max(
                r.height - dy,
                ...boxes.map((b) => b.y - dy + b.height + 22),
            ),
        })
    }
}

export function layoutArchitecture(root: Element, ids: string[] = []) {
    const map = byId(root),
        chosen = new Set(ids)
    const selected = elements(root)
        .filter(
            (e) =>
                cell(e).getAttribute("vertex") === "1" &&
                !isArrayMember(e, map) &&
                !e.hasAttribute("chipDecoration") &&
                nodeKind(e) !== "legend" &&
                (ids.length
                    ? chosen.has(cellId(e))
                    : e.hasAttribute("chipNodeKind")),
        )
        .filter(
            (e) =>
                !descendants(root, cellId(e)).some(
                    (child) => child.getAttribute("chipKind") === "array",
                ),
        )
    const groups = new Map<string, Element[]>()
    for (const el of selected) {
        const parent = parentId(el)
        if (!groups.has(parent)) groups.set(parent, [])
        requiredEntry(groups, parent, "groups entry").push(el)
    }
    const edges = elements(root)
        .filter((e) => cell(e).getAttribute("edge") === "1")
        .map(
            (e) =>
                [
                    cell(e).getAttribute("source") || "",
                    cell(e).getAttribute("target") || "",
                ] as Pair,
        )
    let moved = 0,
        crossingsBefore = 0,
        crossingsAfter = 0
    const ordered = [...groups.entries()].sort(([a], [b]) =>
        a === "1"
            ? 1
            : b === "1"
              ? -1
              : descendants(root, a).length - descendants(root, b).length,
    )
    for (const [, group] of ordered) {
        const nodes: LayoutNode[] = group.map((e) => ({
            id: cellId(e),
            kind: nodeKind(e),
            locked: isLocked(e, map),
            ...geometry(e),
        }))
        const projected = (id: string): string | null => {
            const groupIds = new Set(nodes.map((n) => n.id)),
                seen = new Set<string>()
            while (id && !seen.has(id)) {
                if (groupIds.has(id)) return id
                seen.add(id)
                const el = map.get(id)
                id = el ? parentId(el) : ""
            }
            return null
        }
        const pairs = edges
            .map(([a, b]) => [projected(a), projected(b)])
            .filter((p): p is Pair => !!p[0] && !!p[1] && p[0] !== p[1])
        const result = arrangeNodes(nodes, pairs)
        for (const n of result.nodes)
            if (!n.locked) {
                const el = requiredEntry(map, n.id, "map entry")
                const before = geometry(el)
                if (
                    before.x !== n.x ||
                    before.y !== n.y ||
                    before.width !== n.width ||
                    before.height !== n.height
                )
                    moved++
                setGeometry(el, {
                    x: n.x,
                    y: n.y,
                    width: n.width,
                    height: n.height,
                })
            }
        crossingsBefore += result.crossingsBefore
        crossingsAfter += result.crossingsAfter
        expandContainers(root)
    }
    routeArchitecture(root, selected.map(cellId))
    return { moved, crossingsBefore, crossingsAfter }
}

export function editArchitecture(
    root: Element,
    action: string,
    ids: string[],
    options: {
        label?: string
        pattern?: string
        start?: number
        layout?: "free" | "row" | "column" | "grid"
        category?: string
        fill?: string
    } = {},
) {
    if (action === "layout") return layoutArchitecture(root, ids)
    if (action === "route") return routeArchitecture(root, ids)
    const map = byId(root)
    const selected = ids.map((id) => {
        const el = map.get(id)
        if (!el) throw new Error(`Object no longer exists: ${id}`)
        return el
    })
    if (selected.some((e) => isArrayMember(e, map)))
        throw new Error(
            "Use array parameters for array members; architecture operations do not move sites",
        )
    if (action !== "legend" && selected.some((e) => isLocked(e, map)))
        throw new Error("Unlock selected objects before modifying them")
    if (action === "container_layout") {
        if (selected.length !== 1 || nodeKind(selected[0]) !== "container")
            throw new Error("Select exactly one container")
        const container = selected[0],
            id = cellId(container),
            layout = options.layout || "grid"
        const children = elements(root).filter(
            (e) =>
                parentId(e) === id &&
                cell(e).getAttribute("vertex") === "1" &&
                !e.hasAttribute("chipDecoration"),
        )
        if (
            descendants(root, id).some(
                (e) => isArrayMember(e, map) || isLocked(e, map),
            )
        )
            throw new Error(
                "Container includes a locked object or a parametric array; its positions are preserved",
            )
        container.setAttribute("chipContainerLayout", layout)
        if (layout === "free" || !children.length)
            return { containerId: id, layout, arranged: 0 }
        const widths = children.map((e) => geometry(e).width),
            heights = children.map((e) => geometry(e).height)
        const columns =
            layout === "column"
                ? 1
                : layout === "row"
                  ? children.length
                  : Math.ceil(Math.sqrt(children.length))
        const cellWidth = Math.max(...widths),
            cellHeight = Math.max(...heights)
        children.forEach((e, i) => {
            setGeometry(e, {
                ...geometry(e),
                x: 22 + (i % columns) * (cellWidth + 24),
                y: 56 + Math.floor(i / columns) * (cellHeight + 24),
            })
        })
        setGeometry(container, {
            ...geometry(container),
            width: 44 + columns * cellWidth + (columns - 1) * 24,
            height:
                78 +
                Math.ceil(children.length / columns) * cellHeight +
                (Math.ceil(children.length / columns) - 1) * 24,
        })
        expandContainers(root)
        routeArchitecture(root, children.map(cellId))
        return { containerId: id, layout, arranged: children.length }
    }
    if (action === "categorize") {
        if (!options.category || !options.fill)
            throw new Error("Supply a category name and fill color")
        const vertices = selected.filter(
            (e) => cell(e).getAttribute("vertex") === "1",
        )
        if (!vertices.length) throw new Error("Select modules to categorize")
        for (const el of vertices) {
            el.setAttribute("chipCategory", options.category)
            cell(el).setAttribute(
                "style",
                (cell(el).getAttribute("style") || "").replace(
                    /(?:^|;)fillColor=[^;]*/g,
                    "",
                ) + `;fillColor=${options.fill};`,
            )
        }
        return { categorized: vertices.length, category: options.category }
    }
    if (action === "legend") {
        const categories = new Map<string, string>()
        for (const el of selected.length ? selected : elements(root)) {
            const category = el.getAttribute("chipCategory")
            if (category)
                categories.set(
                    category,
                    /(?:^|;)fillColor=([^;]+)/.exec(
                        cell(el).getAttribute("style") || "",
                    )?.[1] || "#E7EBF0",
                )
        }
        if (!categories.size)
            throw new Error(
                "No categories on these objects; import or create categories first",
            )
        const id = uniqueId(root, "chip-legend")
        root.appendChild(
            makeCell(
                root.ownerDocument,
                id,
                drawingLayer(root),
                {
                    x: nextDrawingX(root),
                    y: 60,
                    width: 170,
                    height: 40 + categories.size * 30,
                },
                text(options.label || "图例 / Legend"),
                styleNode("container", "#EFF3F8", "#B4C4D8", "#233B53"),
                { chipNodeKind: "legend" },
            ),
        )
        let n = 0
        for (const [name, fill] of categories)
            root.appendChild(
                makeCell(
                    root.ownerDocument,
                    `${id}-${++n}`,
                    id,
                    { x: 14, y: 40 + (n - 1) * 30, width: 142, height: 24 },
                    text(name),
                    `rounded=1;fillColor=${fill};strokeColor=none;html=1;fontSize=11;`,
                    { chipDecoration: "category" },
                ),
            )
        return { categories: categories.size }
    }
    if (!selected.length) throw new Error("Select objects first")
    if (action === "rename") {
        const pattern = options.pattern || "BANK_{n:02d}"
        if (/\{(?!n(?::0?\d+d)?\}|name\})/.test(pattern))
            throw new Error("Use {name}, {n}, or {n:02d} in a name template")
        let index = options.start ?? 0
        for (const el of selected.filter(
            (e) => cell(e).getAttribute("vertex") === "1",
        )) {
            const name = label(el).replace(/<[^>]+>/g, "")
            setLabel(
                el,
                text(
                    pattern
                        .replace(/\{name\}/g, name)
                        .replace(
                            /\{n(?::0?(\d+)d)?\}/g,
                            (_, width: string | undefined) =>
                                String(index).padStart(
                                    Math.min(20, +(width || 0)),
                                    "0",
                                ),
                        ),
                ),
            )
            index++
        }
        return { renamed: index - (options.start ?? 0) }
    }
    if (action === "connect_bus") {
        const buses = selected.filter((e) =>
            ["bus_h", "bus_v"].includes(nodeKind(e)),
        )
        if (buses.length !== 1)
            throw new Error(
                "Select exactly one horizontal or vertical Bus and the modules",
            )
        const bus = buses[0],
            others = selected.filter(
                (e) =>
                    e !== bus &&
                    nodeKind(e) === "block" &&
                    cell(e).getAttribute("vertex") === "1",
            )
        if (!others.length)
            throw new Error("Select at least one module along with the Bus")
        let connected = 0
        for (const el of others) {
            if (
                elements(root).some((e) => {
                    const mx = cell(e)
                    return (
                        (mx.getAttribute("source") === cellId(el) &&
                            mx.getAttribute("target") === cellId(bus)) ||
                        (mx.getAttribute("target") === cellId(el) &&
                            mx.getAttribute("source") === cellId(bus))
                    )
                })
            )
                continue
            const edge = root.ownerDocument.createElement("mxCell")
            for (const [k, v] of Object.entries({
                id: uniqueId(root, "chip-link"),
                parent: "1",
                edge: "1",
                source: cellId(el),
                target: cellId(bus),
                style: "endArrow=block;strokeColor=#5A708D;",
                chipRoute: "orthogonal",
            }))
                edge.setAttribute(k, v)
            root.appendChild(edge)
            connected++
        }
        return { connected, ...routeArchitecture(root, ids) }
    }
    if (action === "wrap") {
        const parent = parentId(selected[0])
        if (
            selected.some(
                (e) =>
                    parentId(e) !== parent ||
                    cell(e).getAttribute("vertex") !== "1",
            )
        )
            throw new Error("Select sibling modules or containers to wrap")
        const boxes = selected.map(geometry),
            left = Math.min(...boxes.map((r) => r.x)) - 22,
            top = Math.min(...boxes.map((r) => r.y)) - 56
        const id = uniqueId(root, "chip-container")
        const container = makeCell(
            root.ownerDocument,
            id,
            parent,
            {
                x: left,
                y: top,
                width: Math.max(...boxes.map((r) => r.x + r.width)) - left + 22,
                height:
                    Math.max(...boxes.map((r) => r.y + r.height)) - top + 22,
            },
            text(options.label || "Subsystem"),
            styleNode("container", "#EFF3F8", "#B4C4D8", "#233B53"),
            { chipNodeKind: "container" },
        )
        root.insertBefore(container, selected[0])
        for (const el of selected) {
            const r = geometry(el)
            cell(el).setAttribute("parent", id)
            setGeometry(el, { ...r, x: r.x - left, y: r.y - top })
        }
        return { containerId: id }
    }
    throw new Error(`Unknown architecture operation: ${action}`)
}

/** Accepts the actual v0.7 flow_chart JSON, with absolute positions and opaque ids. */
export function importChiparch(value: unknown): ArchitectureSpec {
    if (!value || typeof value !== "object")
        throw new Error("Expected a Chip Architecture Editor JSON document")
    const raw = value as Record<string, unknown>
    if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges))
        throw new Error("Missing nodes/edges in chiparch file")
    return architectureSpecSchema.parse({
        title: raw.title,
        categories: raw.categories,
        nodes: raw.nodes.map((n) => ({
            ...n,
            key: n.id ?? n.key,
            parent: n.parent_id ?? n.parent,
            textColor: n.text_color ?? n.textColor,
        })),
        edges: raw.edges,
    })
}
