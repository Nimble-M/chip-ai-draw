import {
    type ArraySpec,
    ROLE_COLORS,
    type SiteRole,
    siteKey,
} from "./schema.ts"

export interface Rect {
    x: number
    y: number
    width: number
    height: number
}
export interface Site extends Rect {
    key: string
    row: number
    column: number
    label: string
    signal: string
    role: SiteRole
    fill: string
    coordinateX: number
    coordinateY: number
}
export interface ArrayGeometry {
    sites: Site[]
    width: number
    height: number
    scale: number
    warnings: string[]
}
export const round = (value: number) => Math.round(value * 1e6) / 1e6
export const unitScale = (unit: ArraySpec["unit"]) =>
    unit === "nm" ? 0.001 : unit === "mm" ? 1000 : 1

export function generateArray(spec: ArraySpec): ArrayGeometry {
    const scale =
        (spec.mode === "physical" ? unitScale(spec.unit) : 1) * spec.viewScale
    const assignments = new Map(
        spec.assignments.map((a) => [siteKey(a.row, a.column), a]),
    )
    const omitted = new Set(spec.omitted)
    const sites: Site[] = []
    let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity
    for (let row = 1; row <= spec.rows; row++) {
        for (let column = 1; column <= spec.columns; column++) {
            const key = siteKey(row, column)
            if (omitted.has(key)) continue
            if (
                spec.layout === "ring" &&
                row !== 1 &&
                row !== spec.rows &&
                column !== 1 &&
                column !== spec.columns
            )
                continue
            if (
                spec.keepouts.some(
                    (a) =>
                        row >= a.row &&
                        row < a.row + a.rows &&
                        column >= a.column &&
                        column < a.column + a.columns,
                )
            )
                continue
            const a = assignments.get(key)
            const coordinateX =
                a?.x ??
                spec.originX +
                    (column - 1) * spec.pitchX +
                    (spec.layout === "staggered" && row % 2 === 0
                        ? spec.pitchX / 2
                        : 0)
            const coordinateY = a?.y ?? spec.originY + (row - 1) * spec.pitchY
            let cx =
                (coordinateX - spec.originX) * scale * (spec.mirrorX ? -1 : 1)
            let cy =
                (coordinateY - spec.originY) * scale * (spec.mirrorY ? -1 : 1)
            if (spec.rotation === 90) [cx, cy] = [-cy, cx]
            else if (spec.rotation === 180) [cx, cy] = [-cx, -cy]
            else if (spec.rotation === 270) [cx, cy] = [cy, -cx]
            const sideways = spec.rotation === 90 || spec.rotation === 270
            const width = (sideways ? spec.height : spec.width) * scale
            const height = (sideways ? spec.width : spec.height) * scale
            const x = cx - width / 2,
                y = cy - height / 2
            minX = Math.min(minX, x)
            minY = Math.min(minY, y)
            maxX = Math.max(maxX, x + width)
            maxY = Math.max(maxY, y + height)
            const index =
                (row - 1) * spec.columns +
                (spec.numbering === "serpentine" && row % 2 === 0
                    ? spec.columns - column + 1
                    : column)
            const label =
                a?.signal ||
                (spec.numbering === "row-column"
                    ? `${spec.prefix}_${row}_${column}`
                    : `${spec.prefix}_${String(index).padStart(3, "0")}`)
            const role = a?.role ?? "signal"
            sites.push({
                key,
                row,
                column,
                label,
                signal: a?.signal ?? "",
                role,
                fill: a?.fill ?? ROLE_COLORS[role],
                coordinateX: round(coordinateX),
                coordinateY: round(coordinateY),
                x,
                y,
                width,
                height,
            })
        }
    }
    const warnings: string[] = []
    if (spec.width > spec.pitchX || spec.height > spec.pitchY)
        warnings.push("Element dimensions exceed pitch; sites may overlap.")
    if (
        spec.showLabels &&
        (spec.width * scale < 38 || spec.height * scale < 14)
    )
        warnings.push(
            "Labels may be crowded; hide site labels and use tooltips or a detail view.",
        )
    if (!sites.length) {
        minX = minY = maxX = maxY = 0
        warnings.push("All sites are omitted.")
    }
    const left = 38,
        top = 74
    for (const site of sites) {
        site.x = round(site.x - minX + left)
        site.y = round(site.y - minY + top)
        site.width = round(site.width)
        site.height = round(site.height)
    }
    if (Math.max(maxX - minX, maxY - minY) > 1e6)
        throw new Error(
            "Drawing extent is too large; reduce viewScale without changing physical coordinates",
        )
    return {
        sites,
        width: round(Math.max(300, maxX - minX + left + 34)),
        height: round(
            Math.max(180, maxY - minY + top + (spec.showLegend ? 74 : 34)),
        ),
        scale,
        warnings,
    }
}

export function arrayCaption(spec: ArraySpec, count: number): string {
    const mode =
        spec.mode === "schematic"
            ? "示意图 · 不按比例 / Schematic"
            : `Physical · ${spec.unit === "um" ? "µm" : spec.unit} · pitch ${spec.pitchX} × ${spec.pitchY}`
    return `${mode}    |    ${spec.rows} × ${spec.columns} · ${count} sites`
}
