// Attributes draw.io leaves out when they hold their default
const GEOMETRY_DEFAULTS: Record<string, string> = {
    x: "0",
    y: "0",
    width: "0",
    height: "0",
}

function canonical(el: Element): string {
    const attrs = new Map<string, string>()
    for (const a of Array.from(el.attributes)) attrs.set(a.name, a.value)
    if (el.tagName === "mxGeometry" || el.tagName === "mxPoint") {
        for (const [k, v] of Object.entries(GEOMETRY_DEFAULTS)) {
            if (el.tagName === "mxPoint" && (k === "width" || k === "height"))
                continue
            if (!attrs.has(k)) attrs.set(k, v)
        }
    }
    if (el.tagName === "mxGeometry" || el.tagName === "mxPoint") {
        for (const k of ["x", "y", "width", "height"]) {
            const v = attrs.get(k)
            if (v !== undefined && v.trim() !== "" && !Number.isNaN(Number(v)))
                attrs.set(k, String(Number(v)))
        }
    }
    if (el.tagName === "mxCell") {
        // An empty label or style is the same as none
        for (const k of ["value", "style"]) {
            if (attrs.get(k) === "") attrs.delete(k)
        }
    }
    const text = [...attrs.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(" ")
    const children = Array.from(el.children).map(canonical).join("")
    return `<${el.tagName} ${text}>${children}</${el.tagName}>`
}

// A root child's parent: on the cell, or on the cell an <object> wraps (the
// wrapper's own attributes are the user's data, which may be named "parent")
const parentOf = (el: Element) =>
    (el.tagName === "mxCell"
        ? el.getAttribute("parent")
        : el.getElementsByTagName("mxCell")[0]?.getAttribute("parent")) ?? null

/**
 * The cells in the order draw.io keeps them: each parent followed by its
 * children, in their order among each other (which shape is in front).
 * draw.io writes a file that way, whatever order the XML came in.
 */
function treeOrder(cells: Element[]): Element[] {
    const ids = new Set(cells.map((c) => c.getAttribute("id")))
    const children = new Map<string | null, Element[]>()
    for (const cell of cells) {
        const parent = parentOf(cell)
        const key = parent !== null && ids.has(parent) ? parent : null
        const siblings = children.get(key)
        if (siblings) siblings.push(cell)
        else children.set(key, [cell])
    }
    const out: Element[] = []
    const seen = new Set<Element>()
    const visit = (cell: Element) => {
        if (seen.has(cell)) return
        seen.add(cell)
        out.push(cell)
        for (const child of children.get(cell.getAttribute("id")) ?? []) {
            visit(child)
        }
    }
    for (const cell of children.get(null) ?? []) visit(cell)
    // Cells in a cycle of parents, as they came
    for (const cell of cells) visit(cell)
    return out
}

export function canonicalPage(
    root: Element,
    model: Element | undefined | null,
) {
    const page = ["background", "backgroundImage"]
        .map(
            (name) =>
                `${name}=${JSON.stringify(model?.getAttribute(name) ?? "")}`,
        )
        .join(" ")
    return [page, ...treeOrder(Array.from(root.children)).map(canonical)].join(
        "\n",
    )
}
