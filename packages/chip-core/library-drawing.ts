import { type CircuitGraph, freshId, kind } from "./circuit-graph.ts"
import { requiredEntry } from "./required.ts"
import { cell, cellId, geometry, parentId, serialize } from "./xml.ts"

const rootId = "selection"
const terminals = ["source", "target", "sourcePort", "targetPort"]
const allowed = new Set([
    "root",
    "mxCell",
    "object",
    "UserObject",
    "mxGeometry",
    "mxPoint",
    "mxRectangle",
    "Array",
])
const circuitKinds = new Set([
    "module",
    "device",
    "pin",
    "symbol-caption",
    "wire",
])
export function hasDrawingShapes(g: CircuitGraph, selection: string[]) {
    return [...g.subtree(selection)].some((id) => {
        const el = g.get(id)
        return (
            el.hasAttribute("chipDrawing") ||
            (!circuitKinds.has(kind(el) ?? "") && !g.isWire(el))
        )
    })
}
function remap(el: Element, ids: Map<string, string>, parent: string) {
    const mx = cell(el)
    el.setAttribute("id", requiredEntry(ids, cellId(el), "ids entry"))
    if (el !== mx) mx.removeAttribute("id")
    mx.setAttribute("parent", parent)
    for (const key of terminals) {
        const v = mx.getAttribute(key)
        if (v) {
            if (ids.has(v))
                mx.setAttribute(key, requiredEntry(ids, v, "ids entry"))
            else mx.removeAttribute(key)
        }
    }
    const style = mx.getAttribute("style")
    if (style)
        mx.setAttribute(
            "style",
            style.replace(
                /(^|;)(sourcePort|targetPort)=([^;]+)/g,
                (_, sep, key, id) =>
                    ids.has(id) ? sep + key + "=" + ids.get(id) : sep,
            ),
        )
}
function boundedGraph(xml: string) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml))
        throw new Error("图元库仅接受 draw.io 图形。")
    const doc = new DOMParser().parseFromString(xml, "text/xml")
    const root = doc.documentElement
    if (
        root.tagName !== "root" ||
        !root.children.length ||
        root.children.length > 4096
    )
        throw new Error("每个图形模块需要 1 至 4096 个图元")
    for (const el of Array.from(doc.querySelectorAll("*"))) {
        if (!allowed.has(el.tagName))
            throw new Error("不支持的图元元素 · " + el.tagName)
        for (const a of Array.from(el.attributes)) {
            if (
                /^on/i.test(a.name) ||
                /(?:javascript\s*:|<\s*(?:script|iframe|object|embed)\b|\son\w+\s*=)/i.test(
                    a.value,
                )
            )
                throw new Error("图形模块包含不支持的可执行内容")
        }
    }
    const nodes = Array.from(root.children),
        parents = new Map<string, string>()
    for (const el of nodes) {
        const id = cellId(el),
            mx = cell(el)
        if (
            !mx ||
            !["object", "UserObject", "mxCell"].includes(el.tagName) ||
            !/^n[1-9]\d*$/.test(id) ||
            parents.has(id) ||
            !(
                mx.getAttribute("vertex") === "1" ||
                mx.getAttribute("edge") === "1"
            )
        )
            throw new Error("图形模块包含无效或重复的图元")
        parents.set(id, parentId(el))
    }
    const visited = new Set([rootId])
    for (const el of nodes) {
        const path = new Set<string>()
        let id = cellId(el)
        while (!visited.has(id)) {
            if (!parents.has(id) || path.has(id))
                throw new Error("图形模块包含无效的分组关系")
            path.add(id)
            id = requiredEntry(parents, id, "parents entry")
        }
        for (const p of path) visited.add(p)
        for (const key of terminals) {
            const other = cell(el).getAttribute(key)
            if (other && !parents.has(other))
                throw new Error("图形模块引用了选区以外的端点")
        }
    }
    return nodes
}
// A detached relative vertex must retain the fraction and pixel offset of its parent.
function drawingBounds(el: Element, g: CircuitGraph) {
    const rect = geometry(el),
        seen = new Set<string>()
    let x = 0,
        y = 0,
        current: Element | undefined = el
    while (current && cellId(current) !== "0") {
        const id = cellId(current)
        if (seen.has(id)) throw new Error("图元分组形成循环")
        seen.add(id)
        const local = geometry(current),
            parent: Element | undefined = g.map.get(parentId(current))
        const geo = cell(current).querySelector("mxGeometry")
        if (geo?.getAttribute("relative") === "1" && parent) {
            const size = geometry(parent),
                offset = geo.querySelector('mxPoint[as="offset"]')
            x += local.x * size.width + Number(offset?.getAttribute("x") || 0)
            y += local.y * size.height + Number(offset?.getAttribute("y") || 0)
        } else {
            x += local.x
            y += local.y
        }
        current = parent
    }
    return { ...rect, x, y }
}
export function captureDrawing(g: CircuitGraph, selection: string[]) {
    const roots = selection.map((id) => {
        const e = g.get(id)
        if (id === "0" || parentId(e) === "0")
            throw new Error("请选择图元或分组")
        return ["pin", "symbol-caption"].includes(kind(e) ?? "")
            ? parentId(e)
            : id
    })
    const single = roots.length === 1 ? g.get(roots[0]) : undefined
    const chosen = g.subtree(
        single?.hasAttribute("chipDrawing")
            ? g.members(cellId(single)).map(cellId)
            : roots,
    )
    for (const [id, e] of g.map) {
        const mx = cell(e)
        if (mx.getAttribute("edge") !== "1") continue
        const ends = ["source", "target"].map((k) => mx.getAttribute(k))
        if (ends.some((v) => v && !chosen.has(v))) chosen.delete(id)
        else if (ends.every((v) => v && chosen.has(v))) chosen.add(id)
    }
    const nodes = [...g.map].filter(([id]) => chosen.has(id)).map(([, e]) => e)
    if (nodes.length > 4096) throw new Error("每个图形模块最多包含 4096 个图元")
    const tops = nodes.filter(
        (e) =>
            !chosen.has(parentId(e)) && cell(e).getAttribute("vertex") === "1",
    )
    if (!tops.length) throw new Error("请选择至少一个图形或器件")
    const boxes = tops.map((e) => drawingBounds(e, g))
    const x = Math.min(...boxes.map((b) => b.x)),
        y = Math.min(...boxes.map((b) => b.y))
    const width = Math.max(1, ...boxes.map((b) => b.x + b.width - x)),
        height = Math.max(1, ...boxes.map((b) => b.y + b.height - y))
    const packet = g.root.ownerDocument.createElement("root")
    const ids = new Map(nodes.map((e, i) => [cellId(e), "n" + (i + 1)]))
    for (const e of nodes) {
        const copy = e.cloneNode(true) as Element
        const owner = ids.get(parentId(e))
        if (!owner) {
            const geo = cell(copy).querySelector("mxGeometry")
            if (geo && cell(e).getAttribute("vertex") === "1") {
                const rect = drawingBounds(e, g)
                if (geo.getAttribute("relative") === "1")
                    geo.querySelector('mxPoint[as="offset"]')?.remove()
                geo.removeAttribute("relative")
                geo.setAttribute("x", String(rect.x - x))
                geo.setAttribute("y", String(rect.y - y))
            } else if (geo) {
                const p = g.map.get(parentId(e))
                const origin = p ? drawingBounds(p, g) : { x: 0, y: 0 }
                for (const point of Array.from(
                    geo.querySelectorAll("mxPoint"),
                )) {
                    if (point.getAttribute("as") === "offset") continue
                    point.setAttribute(
                        "x",
                        String(Number(point.getAttribute("x")) + origin.x - x),
                    )
                    point.setAttribute(
                        "y",
                        String(Number(point.getAttribute("y")) + origin.y - y),
                    )
                }
            }
        }
        remap(copy, ids, owner ?? rootId)
        packet.appendChild(copy)
    }
    const drawing = serialize(packet)
    boundedGraph(drawing)
    return {
        drawing,
        width,
        height,
        ports: [],
        devices: [],
        groups: [],
        wires: [],
        defaultBits: 1,
    }
}
export function insertDrawing(
    g: CircuitGraph,
    drawing: string,
    parent: string,
) {
    const nodes = boundedGraph(drawing),
        ids = new Map(nodes.map((e) => [cellId(e), freshId("part")]))
    for (const e of nodes) {
        const copy = g.root.ownerDocument.importNode(e, true)
        remap(copy, ids, ids.get(parentId(e)) ?? parent)
        g.add(copy)
    }
}
