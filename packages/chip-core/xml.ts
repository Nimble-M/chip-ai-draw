// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import { inflateRaw } from "pako"
import type { Rect } from "./geometry.ts"
import { requiredValue } from "./required.ts"

const BLANK =
    '<mxfile><diagram id="page-1" name="Chip"><mxGraphModel grid="1" gridSize="10"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>'
export function expandPage(page: Element) {
    if (page.querySelector("mxGraphModel")) return
    const encoded = page.textContent?.trim()
    if (!encoded) throw new Error("Page has no diagram model")
    const binary = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    const xml = decodeURIComponent(inflateRaw(binary, { to: "string" }))
    const model = new DOMParser().parseFromString(xml, "text/xml")
    if (
        model.documentElement.tagName !== "mxGraphModel" ||
        model.querySelector("parsererror")
    )
        throw new Error("Invalid compressed page")
    page.textContent = ""
    page.appendChild(page.ownerDocument.importNode(model.documentElement, true))
}
export function parseFile(xml: string): Document {
    const doc = new DOMParser().parseFromString(xml.trim() || BLANK, "text/xml")
    if (doc.querySelector("parsererror")) throw new Error("Invalid diagram XML")
    if (doc.documentElement.tagName === "mxGraphModel") {
        const wrapper = new DOMParser().parseFromString(BLANK, "text/xml")
        const page = requiredValue(
            wrapper.querySelector("diagram"),
            "diagram element",
        )
        page.replaceChild(
            wrapper.importNode(doc.documentElement, true),
            requiredValue(page.firstChild, "page.firstChild"),
        )
        return wrapper
    }
    if (doc.documentElement.tagName !== "mxfile")
        throw new Error("Expected a .drawio document")
    return doc
}
export function openPage(xml: string, pageId?: string | null) {
    const doc = parseFile(xml)
    const pages = Array.from(doc.documentElement.children).filter(
        (e) => e.tagName === "diagram",
    )
    const page = pageId
        ? pages.find((p) => p.getAttribute("id") === pageId)
        : pages[0]
    if (!page) throw new Error("Target page no longer exists")
    expandPage(page)
    const root = page.querySelector("mxGraphModel > root")
    if (!root) throw new Error("Page has no root")
    return { doc, page, root }
}
export const serialize = (node: Node) =>
    new XMLSerializer().serializeToString(node)
export const cell = (el: Element) =>
    el.tagName === "mxCell"
        ? el
        : requiredValue(el.querySelector("mxCell"), "diagram element")
export const cellId = (el: Element) =>
    el.getAttribute("id") || cell(el)?.getAttribute("id") || ""
export const parentId = (el: Element) => cell(el)?.getAttribute("parent") || "1"
export const elements = (root: Element) =>
    Array.from(root.children).filter(
        (e) =>
            e.tagName === "mxCell" ||
            e.tagName === "object" ||
            e.tagName === "UserObject",
    )
export const byId = (root: Element) =>
    new Map(elements(root).map((el) => [cellId(el), el]))

export function isLocked(el: Element, map: Map<string, Element>) {
    const seen = new Set<string>()
    let current: Element | undefined = el
    while (current && !seen.has(cellId(current))) {
        seen.add(cellId(current))
        if (
            /(?:^|;)(?:movable=0|locked=1)(?:;|$)/.test(
                cell(current)?.getAttribute("style") || "",
            )
        )
            return true
        current = map.get(parentId(current))
    }
    return false
}
export function isVisible(el: Element, map: Map<string, Element>) {
    const seen = new Set<string>()
    let current: Element | undefined = el
    while (current && !seen.has(cellId(current))) {
        if (cell(current)?.getAttribute("visible") === "0") return false
        const id = cellId(current)
        if (id === "0") break
        seen.add(id)
        current = map.get(parentId(current))
    }
    return true
}

/** Prefer the frontmost editable, visible layer in the native draw.io order. */
export function drawingLayer(root: Element): string {
    const layers = elements(root).filter((el) => parentId(el) === "0")
    const visible = layers
        .reverse()
        .find(
            (el) =>
                cell(el).getAttribute("visible") !== "0" &&
                !/(?:^|;)(?:locked=1|movable=0)(?:;|$)/.test(
                    cell(el).getAttribute("style") || "",
                ),
        )
    if (visible) return cellId(visible)
    const layer = root.ownerDocument.createElement("mxCell")
    const id = uniqueId(root, "chip-layer")
    layer.setAttribute("id", id)
    layer.setAttribute("parent", "0")
    layer.setAttribute("value", "Chip")
    root.appendChild(layer)
    return id
}

export function nextDrawingX(root: Element): number {
    const map = byId(root)
    let right = 0
    for (const el of map.values()) {
        const parent = map.get(parentId(el))
        if (
            parent &&
            parentId(parent) === "0" &&
            cell(el).getAttribute("vertex") === "1" &&
            isVisible(el, map)
        ) {
            const rect = geometry(el)
            if (Number.isFinite(rect.x + rect.width))
                right = Math.max(right, rect.x + rect.width)
        }
    }
    return right + 60
}

export function geometry(el: Element): Rect {
    const g = cell(el)?.querySelector("mxGeometry")
    return {
        x: Number(g?.getAttribute("x") || 0),
        y: Number(g?.getAttribute("y") || 0),
        width: Number(g?.getAttribute("width") || 0),
        height: Number(g?.getAttribute("height") || 0),
    }
}
export function setGeometry(el: Element, rect: Rect) {
    let g = cell(el).querySelector("mxGeometry")
    if (!g) {
        g = el.ownerDocument.createElement("mxGeometry")
        g.setAttribute("as", "geometry")
        cell(el).appendChild(g)
    }
    for (const [k, v] of Object.entries(rect)) g.setAttribute(k, String(v))
}
export function absoluteGeometry(el: Element, map: Map<string, Element>): Rect {
    const rect = geometry(el),
        visited = new Set([cellId(el)])
    let parent = map.get(parentId(el))
    while (parent && cellId(parent) !== "0" && cellId(parent) !== "1") {
        if (visited.has(cellId(parent)))
            throw new Error("Cyclic parent relationship")
        visited.add(cellId(parent))
        const p = geometry(parent)
        rect.x += p.x
        rect.y += p.y
        parent = map.get(parentId(parent))
    }
    return rect
}
export const label = (el: Element) =>
    el.tagName === "mxCell"
        ? el.getAttribute("value") || ""
        : el.getAttribute("label") || ""
export const setLabel = (el: Element, text: string) =>
    el.setAttribute(el.tagName === "mxCell" ? "value" : "label", text)
export function text(value: string) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/\n/g, "<br>")
}
export function makeCell(
    doc: Document,
    id: string,
    parent: string,
    rect: Rect,
    value: string,
    style: string,
    metadata: Record<string, string> = {},
) {
    const object = doc.createElement("object")
    object.setAttribute("id", id)
    object.setAttribute("label", value)
    for (const [k, v] of Object.entries(metadata)) object.setAttribute(k, v)
    const mx = doc.createElement("mxCell")
    mx.setAttribute("vertex", "1")
    mx.setAttribute("parent", parent)
    mx.setAttribute("style", style)
    object.appendChild(mx)
    setGeometry(object, rect)
    return object
}
export function uniqueId(root: Element, prefix: string) {
    const ids = byId(root)
    let n = 1
    while (ids.has(`${prefix}-${n}`)) n++
    return `${prefix}-${n}`
}
export function descendants(root: Element, id: string): Element[] {
    const all = elements(root),
        ids = new Set([id]),
        result: Element[] = []
    for (let changed = true; changed; ) {
        changed = false
        for (const el of all)
            if (!ids.has(cellId(el)) && ids.has(parentId(el))) {
                ids.add(cellId(el))
                result.push(el)
                changed = true
            }
    }
    return result
}
export function removeCells(root: Element, ids: Set<string>) {
    for (let changed = true; changed; ) {
        changed = false
        for (const el of elements(root)) {
            const mx = cell(el)
            if (
                !ids.has(cellId(el)) &&
                (ids.has(parentId(el)) ||
                    ids.has(mx.getAttribute("source") || "") ||
                    ids.has(mx.getAttribute("target") || ""))
            ) {
                ids.add(cellId(el))
                changed = true
            }
        }
    }
    for (const el of elements(root)) if (ids.has(cellId(el))) el.remove()
}
export function isArrayMember(el: Element, map: Map<string, Element>) {
    const seen = new Set<string>()
    let current: Element | undefined = el
    while (current) {
        if (current.getAttribute("chipKind") === "array") return true
        const id = cellId(current)
        if (id === "0" || id === "1") return false
        if (seen.has(id)) return true
        seen.add(id)
        current = map.get(parentId(current))
    }
    return false
}
export function revision(xml: string) {
    let hash = 2166136261
    for (let i = 0; i < xml.length; i++)
        hash = Math.imul(hash ^ xml.charCodeAt(i), 16777619)
    return (hash >>> 0).toString(16)
}

/** Native/XML edits may change appearance without knowing our custom data.
 * Retain the semantic identity and generation baseline, as the draw.io UI does.
 * Parameter changes still go through the chip tools, not through raw JSON. */
export function retainChipMetadata(
    existing: Element,
    incoming: Element,
    explicitParent: boolean,
): Element {
    if (!Array.from(existing.attributes).some((a) => a.name.startsWith("chip")))
        return incoming
    const doc = incoming.ownerDocument
    const wrapped =
        incoming.tagName === "mxCell" ? doc.createElement("object") : incoming
    const mx = cell(incoming)
    const newLabel =
        incoming.tagName === "mxCell"
            ? incoming.getAttribute("value")
            : incoming.getAttribute("label")
    for (const attr of Array.from(existing.attributes)) {
        if (attr.name.startsWith("chip") || !wrapped.hasAttribute(attr.name))
            wrapped.setAttribute(attr.name, attr.value)
    }
    wrapped.setAttribute("id", cellId(existing))
    if (newLabel !== null) wrapped.setAttribute("label", newLabel)
    if (!explicitParent) mx.setAttribute("parent", parentId(existing))
    if (incoming.tagName === "mxCell") {
        mx.removeAttribute("id")
        mx.removeAttribute("value")
        wrapped.appendChild(mx)
    }
    return wrapped
}
