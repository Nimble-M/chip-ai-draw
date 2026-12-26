// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import {
    arrayCaption,
    generateArray,
    type Rect,
    round,
    unitScale,
} from "./geometry.ts"
import { requiredEntry, requiredValue } from "./required.ts"
import {
    type ArrayPatch,
    type ArraySpec,
    arraySpecSchema,
    ROLE_COLORS,
    ROLE_LABELS,
    type SiteRole,
} from "./schema.ts"
import {
    absoluteGeometry,
    byId,
    cell,
    cellId,
    descendants,
    drawingLayer,
    geometry,
    isLocked,
    label,
    makeCell,
    nextDrawingX,
    parentId,
    removeCells,
    setGeometry,
    setLabel,
    text,
    uniqueId,
} from "./xml.ts"

interface Baseline {
    rect: Rect
    style: string
    label: string
}
const FRAME =
    "swimlane;horizontal=1;startSize=38;rounded=1;arcSize=8;container=1;collapsible=0;recursiveResize=0;fillColor=#F8FAFD;swimlaneFillColor=#FFFFFF;strokeColor=#B4C4D8;fontColor=#243B53;fontSize=15;fontStyle=1;align=left;spacingLeft=16;html=1;whiteSpace=wrap;"
const NOTE =
    "text;html=1;whiteSpace=wrap;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;fontColor=#52657B;fontSize=10;connectable=0;editable=0;"

export function newArraySpec(patch: ArrayPatch): ArraySpec {
    const element = patch.element ?? "tsv"
    return arraySpecSchema.parse({
        label: `${element === "ubump" ? "µbump" : element.toUpperCase()} array`,
        prefix: element.toUpperCase(),
        shape: element === "pad" ? "rectangle" : "ellipse",
        ...patch,
        unit: patch.unit ?? (patch.mode === "physical" ? "um" : "relative"),
    })
}

export function mergeArraySpec(
    previous: ArraySpec,
    patch: ArrayPatch,
): ArraySpec {
    const next = { ...previous, ...patch }
    let inheritedAssignments = previous.assignments
    if (patch.mode && patch.mode !== previous.mode && patch.unit === undefined)
        next.unit = patch.mode === "schematic" ? "relative" : "um"
    // A unit change converts values rather than silently reinterpreting them.
    if (
        next.unit !== previous.unit &&
        next.mode === previous.mode &&
        next.mode === "physical"
    ) {
        const factor = unitScale(previous.unit) / unitScale(next.unit)
        for (const key of [
            "pitchX",
            "pitchY",
            "width",
            "height",
            "originX",
            "originY",
        ] as const)
            if (patch[key] === undefined)
                next[key] = round(previous[key] * factor)
        inheritedAssignments = previous.assignments.map((a) => ({
            ...a,
            ...(a.x === undefined
                ? {}
                : {
                      x: round(a.x * factor),
                      y: round(requiredValue(a.y, "a.y") * factor),
                  }),
        }))
    }
    if (patch.assignments?.length) {
        const assignments = new Map(
            inheritedAssignments.map((a) => [`${a.row},${a.column}`, a]),
        )
        for (const a of patch.assignments) {
            const key = `${a.row},${a.column}`
            assignments.set(key, { ...assignments.get(key), ...a })
        }
        next.assignments = [...assignments.values()]
    } else next.assignments = patch.assignments ?? inheritedAssignments
    if (patch.rows !== undefined || patch.columns !== undefined) {
        const inside = (row: number, column: number) =>
            row <= next.rows && column <= next.columns
        const explicitAssignments = new Set(
            (patch.assignments || []).map((a) => `${a.row},${a.column}`),
        )
        next.assignments = next.assignments.filter(
            (a) =>
                inside(a.row, a.column) ||
                explicitAssignments.has(`${a.row},${a.column}`),
        )
        if (patch.omitted === undefined)
            next.omitted = next.omitted.filter((key) => {
                const m = requiredValue(
                    /^r(\d+)c(\d+)$/.exec(key),
                    "array site key",
                )
                return inside(+m[1], +m[2])
            })
        if (patch.keepouts === undefined)
            next.keepouts = next.keepouts
                .filter((a) => inside(a.row, a.column))
                .map((a) => ({
                    ...a,
                    rows: Math.min(a.rows, next.rows - a.row + 1),
                    columns: Math.min(a.columns, next.columns - a.column + 1),
                }))
    }
    return arraySpecSchema.parse(next)
}

export function readArraySpec(el: Element): ArraySpec {
    if (el.getAttribute("chipVersion") !== "1")
        throw new Error(
            "Unsupported chip array version; preserve the file and upgrade the editor",
        )
    return arraySpecSchema.parse(
        JSON.parse(el.getAttribute("chipSpec") || "null"),
    )
}

function styleMap(style: string): Map<string, string> {
    return new Map(
        style
            .split(";")
            .filter(Boolean)
            .map((token) => {
                const pos = token.indexOf("=")
                return pos === -1
                    ? [token, ""]
                    : [token.slice(0, pos), token.slice(pos + 1)]
            }),
    )
}
function preserveStyle(
    generated: string,
    oldBase: string,
    current: string,
): string {
    const target = styleMap(generated),
        before = styleMap(oldBase),
        now = styleMap(current)
    for (const key of new Set([...before.keys(), ...now.keys()])) {
        if (before.get(key) === now.get(key)) continue
        if (now.has(key)) target.set(key, requiredEntry(now, key, "now entry"))
        else target.delete(key)
    }
    return (
        Array.from(target, ([k, v]) => (v === "" ? k : `${k}=${v}`)).join(";") +
        ";"
    )
}
function baseline(el: Element): Baseline | null {
    try {
        return JSON.parse(el.getAttribute("chipBase") || "null")
    } catch {
        return null
    }
}

export function createArray(
    root: Element,
    spec: ArraySpec,
    position?: { x?: number; y?: number },
) {
    const id = uniqueId(root, "chip-array")
    const group = makeCell(
        root.ownerDocument,
        id,
        drawingLayer(root),
        {
            x: position?.x ?? nextDrawingX(root),
            y: position?.y ?? 60,
            width: 300,
            height: 200,
        },
        text(spec.label),
        FRAME,
        { chipKind: "array", chipVersion: "1", chipSpec: JSON.stringify(spec) },
    )
    root.appendChild(group)
    renderArray(root, group, spec, false)
    return id
}

export function updateArray(
    root: Element,
    id: string,
    patch: ArrayPatch,
    preserveManualEdits = true,
) {
    const group = byId(root).get(id)
    if (group?.getAttribute("chipKind") !== "array")
        throw new Error(`Array not found on this page: ${id}`)
    if (isLocked(group, byId(root)))
        throw new Error("Array is locked; unlock it before changing parameters")
    const oldSpec = readArraySpec(group)
    let spec = mergeArraySpec(oldSpec, patch)
    if (preserveManualEdits) {
        const current = new Set(
            descendants(root, id)
                .map((e) => e.getAttribute("chipKey"))
                .filter(Boolean),
        )
        const missing = generateArray(oldSpec)
            .sites.filter(
                (s) =>
                    !current.has(s.key) &&
                    s.row <= spec.rows &&
                    s.column <= spec.columns,
            )
            .map((s) => s.key)
        spec = { ...spec, omitted: [...new Set([...spec.omitted, ...missing])] }
    }
    if (patch.label !== undefined) setLabel(group, text(spec.label))
    renderArray(
        root,
        group,
        spec,
        preserveManualEdits,
        new Map(
            (patch.assignments || []).map((a) => [`r${a.row}c${a.column}`, a]),
        ),
    )
    return id
}

function renderArray(
    root: Element,
    group: Element,
    spec: ArraySpec,
    preserve: boolean,
    requestedAssignments: Map<
        string,
        { signal?: string; role?: string; fill?: string }
    > = new Map(),
) {
    const id = cellId(group),
        doc = root.ownerDocument,
        generated = generateArray(spec)
    const map = byId(root),
        groupAbs = absoluteGeometry(group, map)
    const occupiedIds = new Set(map.keys())
    const children = descendants(root, id)
    const members = new Map(
        children
            .filter((e) => e.hasAttribute("chipKey"))
            .map((e) => [
                requiredValue(e.getAttribute("chipKey"), "chipKey"),
                e,
            ]),
    )
    const active = new Set(generated.sites.map((s) => s.key))
    const remove = new Set(
        children
            .filter(
                (e) =>
                    e.hasAttribute("chipDecoration") ||
                    (e.hasAttribute("chipKey") &&
                        !active.has(
                            requiredValue(e.getAttribute("chipKey"), "chipKey"),
                        )),
            )
            .map(cellId),
    )
    removeCells(root, remove)
    let maxRight = generated.width,
        maxBottom = generated.height
    for (const site of generated.sites) {
        const previous = members.get(site.key),
            oldBase = previous ? baseline(previous) : null
        // Reuse ids so arrows, selections and external annotations keep their ends.
        let memberId = previous ? cellId(previous) : `${id}-${site.key}`
        if (!previous) {
            const wanted = memberId
            for (let n = 1; occupiedIds.has(memberId); n++)
                memberId = `${wanted}-${n}`
            occupiedIds.add(memberId)
        }
        const shape =
            spec.shape === "ellipse"
                ? "ellipse;"
                : spec.shape === "rounded"
                  ? "rounded=1;arcSize=24;"
                  : "rounded=0;"
        const style = `${shape}html=1;whiteSpace=wrap;fillColor=${site.fill};strokeColor=#526A85;strokeWidth=1;fontColor=#20364D;fontSize=9;align=center;verticalAlign=middle;`
        const value = spec.showLabels ? text(site.label) : ""
        const base: Baseline = {
            rect: {
                x: site.x,
                y: site.y,
                width: site.width,
                height: site.height,
            },
            style,
            label: value,
        }
        const rect = { ...base.rect }
        let actualStyle = style,
            actualValue = value,
            parent = id
        if (preserve && previous && oldBase) {
            const now = absoluteGeometry(previous, map)
            rect.x += now.x - groupAbs.x - oldBase.rect.x
            rect.y += now.y - groupAbs.y - oldBase.rect.y
            if (Math.abs(now.width - oldBase.rect.width) > 1e-5)
                rect.width = now.width
            if (Math.abs(now.height - oldBase.rect.height) > 1e-5)
                rect.height = now.height
            actualStyle = preserveStyle(
                style,
                oldBase.style,
                cell(previous).getAttribute("style") || "",
            )
            if (label(previous) !== oldBase.label) actualValue = label(previous)
            parent = parentId(previous)
        }
        // A deliberate signal/color correction overrides only those fields;
        // unrelated manual styling and geometry remain intact.
        const requested = requestedAssignments.get(site.key)
        if (requested?.role !== undefined || requested?.fill !== undefined) {
            const styles = styleMap(actualStyle)
            styles.set("fillColor", site.fill)
            actualStyle =
                Array.from(styles, ([k, v]) =>
                    v === "" ? k : `${k}=${v}`,
                ).join(";") + ";"
        }
        if (requested?.signal !== undefined) actualValue = value
        maxRight = Math.max(maxRight, rect.x + rect.width + 28)
        maxBottom = Math.max(
            maxBottom,
            rect.y + rect.height + (spec.showLegend ? 74 : 34),
        )
        if (parent !== id) {
            const p = map.get(parent)
            if (p) {
                const offset = absoluteGeometry(p, map)
                rect.x -= offset.x - groupAbs.x
                rect.y -= offset.y - groupAbs.y
            } else parent = id
        }
        for (const k of ["x", "y", "width", "height"] as const)
            rect[k] = round(rect[k])
        const el = makeCell(
            doc,
            memberId,
            parent,
            rect,
            actualValue,
            actualStyle,
            {
                chipKey: site.key,
                chipElement: spec.element,
                chipRole: site.role,
                chipSignal: site.signal,
                chipX: String(site.coordinateX),
                chipY: String(site.coordinateY),
                chipBase: JSON.stringify(base),
                tooltip: `${site.label} | ${site.key} | ${site.role}${spec.mode === "physical" ? ` | (${site.coordinateX}, ${site.coordinateY}) ${spec.unit}` : " | schematic"}`,
            },
        )
        // Retain custom user data (links, descriptions, etc.).
        if (previous)
            for (const attr of Array.from(previous.attributes))
                if (!el.hasAttribute(attr.name))
                    el.setAttribute(attr.name, attr.value)
        if (previous) root.replaceChild(el, previous)
        else root.appendChild(el)
    }
    const note = makeCell(
        doc,
        `${id}-caption`,
        id,
        { x: 16, y: 40, width: maxRight - 28, height: 22 },
        text(arrayCaption(spec, generated.sites.length)),
        NOTE,
        { chipDecoration: "caption" },
    )
    root.appendChild(note)
    if (spec.showCoordinates && generated.sites.length) {
        // One orientation marker, rather than thousands of permanent labels.
        root.appendChild(
            makeCell(
                doc,
                `${id}-axes`,
                id,
                {
                    x: 12,
                    y: maxBottom - (spec.showLegend ? 54 : 25),
                    width: maxRight - 24,
                    height: 18,
                },
                text(
                    `R1C1 reference · rot ${spec.rotation}°${spec.mirrorX ? " · mirror X" : ""}${spec.mirrorY ? " · mirror Y" : ""} · ${spec.mode === "physical" ? `origin (${spec.originX}, ${spec.originY}) ${spec.unit}` : "relative positions"}`,
                ),
                NOTE,
                { chipDecoration: "axes" },
            ),
        )
    }
    if (spec.showLegend) {
        const roles = [...new Set(generated.sites.map((s) => s.role))]
        roles.forEach((role: SiteRole, index) => {
            root.appendChild(
                makeCell(
                    doc,
                    `${id}-legend-${role}`,
                    id,
                    {
                        x: 16 + index * 88,
                        y: maxBottom - 26,
                        width: 78,
                        height: 18,
                    },
                    text(ROLE_LABELS[role]),
                    `rounded=1;fillColor=${ROLE_COLORS[role]};strokeColor=none;fontSize=9;html=1;`,
                    { chipDecoration: "legend" },
                ),
            )
        })
        maxRight = Math.max(maxRight, roles.length * 88 + 24)
    }
    group.setAttribute("chipSpec", JSON.stringify(spec))
    setGeometry(group, {
        ...geometry(group),
        width: maxRight,
        height: maxBottom,
    })
}

export function arrayManualEdits(root: Element, group: Element) {
    const map = byId(root),
        g = absoluteGeometry(group, map)
    let changed = 0
    for (const el of descendants(root, cellId(group))) {
        const base = baseline(el)
        if (!base) continue
        const r = absoluteGeometry(el, map)
        if (
            Math.abs(r.x - g.x - base.rect.x) > 1e-5 ||
            Math.abs(r.y - g.y - base.rect.y) > 1e-5 ||
            Math.abs(r.width - base.rect.width) > 1e-5 ||
            Math.abs(r.height - base.rect.height) > 1e-5 ||
            label(el) !== base.label ||
            (cell(el).getAttribute("style") || "") !== base.style
        )
            changed++
    }
    return changed
}
