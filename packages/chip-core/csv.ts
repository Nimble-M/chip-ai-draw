import {
    type ArraySpec,
    type SiteAssignment,
    siteAssignmentSchema,
} from "./schema.ts"

/** CSV quoting, BOM, CRLF and embedded newlines, without executing spreadsheet formulas. */
function rowsOf(csv: string) {
    const rows: string[][] = [],
        row: string[] = []
    let field = "",
        quoted = false
    const source = csv.replace(/^\uFEFF/, "")
    for (let i = 0; i < source.length; i++) {
        const c = source[i]
        if (c === '"') {
            if (quoted && source[i + 1] === '"') {
                field += '"'
                i++
            } else quoted = !quoted
        } else if (c === "," && !quoted) {
            row.push(field)
            field = ""
        } else if ((c === "\n" || c === "\r") && !quoted) {
            if (c === "\r" && source[i + 1] === "\n") i++
            row.push(field)
            if (row.some((v) => v.trim())) rows.push([...row])
            row.length = 0
            field = ""
        } else field += c
    }
    if (quoted) throw new Error("CSV has an unclosed quoted field")
    row.push(field)
    if (row.some((v) => v.trim())) rows.push([...row])
    return rows
}
export function parseSiteCsv(
    csv: string,
    spec: Pick<ArraySpec, "rows" | "columns">,
): SiteAssignment[] {
    if (csv.length > 5_000_000) throw new Error("CSV is too large (limit 5 MB)")
    const [header, ...rows] = rowsOf(csv)
    if (!header || !rows.length)
        throw new Error("CSV needs a header and at least one site")
    const names = header.map((s) => s.trim().toLowerCase())
    const get = (row: string[], ...keys: string[]) => {
        const i = names.findIndex((n) => keys.includes(n))
        return i < 0 ? "" : (row[i] ?? "").trim()
    }
    const indexed =
        names.includes("row") &&
        (names.includes("column") || names.includes("col"))
    if (!indexed && !(names.includes("x") && names.includes("y")))
        throw new Error("Use row,column,signal,role or x,y,signal,role headers")
    const seen = new Set<string>()
    return rows.map((row, index) => {
        const r = indexed
            ? Number(get(row, "row"))
            : Math.floor(index / spec.columns) + 1
        const c = indexed
            ? Number(get(row, "column", "col"))
            : (index % spec.columns) + 1
        if (r > spec.rows || c > spec.columns)
            throw new Error(`CSV row ${index + 2} is outside this array`)
        const key = `${r},${c}`
        if (seen.has(key))
            throw new Error(`Duplicate site at CSV row ${index + 2}`)
        seen.add(key)
        const x = get(row, "x"),
            y = get(row, "y"),
            role = get(row, "role"),
            fill = get(row, "fill", "color")
        const result = siteAssignmentSchema.safeParse({
            row: r,
            column: c,
            signal: get(row, "signal", "net", "name"),
            ...(role ? { role } : {}),
            ...(fill ? { fill } : {}),
            ...(x ? { x: Number(x) } : {}),
            ...(y ? { y: Number(y) } : {}),
        })
        if (!result.success || !!x !== !!y)
            throw new Error(
                `Invalid site at CSV row ${index + 2}: ${result.success ? "supply both x and y" : result.error.issues[0].message}`,
            )
        return result.data
    })
}
