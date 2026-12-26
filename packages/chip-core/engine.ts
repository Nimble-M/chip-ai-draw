// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import { createArchitecture, editArchitecture } from "./architecture.ts"
import { measureArchitectureRoutes } from "./architecture-routing.ts"
import {
    arrayManualEdits,
    createArray,
    mergeArraySpec,
    newArraySpec,
    readArraySpec,
    updateArray,
} from "./arrays.ts"
import { canonicalPage } from "./canonical.ts"
import { editCircuit } from "./circuit.ts"
import { deviceCatalog } from "./circuit-devices.ts"
import {
    CircuitGraph,
    circuitSnapshot,
    moduleDetails,
    styleOf,
} from "./circuit-graph.ts"
import { templatePorts } from "./circuit-modules.ts"
import {
    type CircuitOperation,
    type ModuleType,
    moduleCatalog,
} from "./circuit-schema.ts"
import { generateArray } from "./geometry.ts"
import { type LibraryModule, resolveLibraryModule } from "./library-format.ts"
import { publicPins } from "./library-instance.ts"
import { planModuleConnections } from "./placement-plan.ts"
import { architecturePreset, presetParameters } from "./presets.ts"
import { requiredEntry, requiredValue } from "./required.ts"
import {
    chipToolDefinitions,
    isChipTool,
    type SiteAssignment,
    siteKey,
} from "./schema.ts"
import { workbenchCatalog } from "./workbench-catalog.ts"
import {
    absoluteGeometry,
    byId,
    cell,
    cellId,
    descendants,
    elements,
    expandPage,
    geometry,
    isVisible,
    label,
    openPage,
    parentId,
    parseFile,
    revision,
    serialize,
} from "./xml.ts"

export function pageRevision(page: Element): string {
    const model = page.querySelector("mxGraphModel"),
        root = model?.querySelector("root")
    return revision(
        (page.getAttribute("id") ?? "") +
            "|" +
            (root ? canonicalPage(root, model) : serialize(page)),
    )
}

export interface ChipIssue {
    severity: "error" | "warning"
    objectId: string
    code: string
    message: string
}
export function checkChipPage(root: Element): ChipIssue[] {
    const issues: ChipIssue[] = [],
        map = byId(root)
    const ids = new Set<string>()
    for (const el of elements(root)) {
        const id = cellId(el)
        if (ids.has(id))
            issues.push({
                severity: "error",
                objectId: id,
                code: "duplicate-id",
                message: "Duplicate drawing object id",
            })
        ids.add(id)
        if (
            (el.getAttribute("chipKind") === "array" ||
                el.hasAttribute("chipNodeKind")) &&
            !isVisible(el, map)
        ) {
            issues.push({
                severity: "warning",
                objectId: id,
                code: "hidden-object",
                message:
                    "Object is hidden by its visibility or an ancestor layer. Show that layer to see it.",
            })
        }
    }
    for (const group of elements(root).filter(
        (e) => e.getAttribute("chipKind") === "array",
    )) {
        const id = cellId(group)
        try {
            const spec = readArraySpec(group),
                generated = generateArray(spec)
            for (const message of generated.warnings)
                issues.push({
                    severity: "warning",
                    objectId: id,
                    code: "parameters",
                    message,
                })
            const members = descendants(root, id).filter((e) =>
                e.hasAttribute("chipKey"),
            )
            const keys = new Set<string>(),
                bucket = new Map<
                    string,
                    {
                        id: string
                        x: number
                        y: number
                        width: number
                        height: number
                    }[]
                >()
            const boxes = members.map((el) => ({
                id: cellId(el),
                ...absoluteGeometry(el, map),
            }))
            const size = Math.max(
                1,
                ...boxes.map((r) => Math.max(r.width, r.height)),
            )
            let collisions = 0
            for (const [index, el] of members.entries()) {
                const key = requiredValue(el.getAttribute("chipKey"), "chipKey")
                if (keys.has(key))
                    issues.push({
                        severity: "warning",
                        objectId: id,
                        code: "duplicate-site",
                        message: `Repeated site key ${key}; a manually copied site is present`,
                    })
                keys.add(key)
                const box = boxes[index]
                if (
                    ![box.x, box.y, box.width, box.height].every(
                        Number.isFinite,
                    ) ||
                    box.width <= 0 ||
                    box.height <= 0
                ) {
                    issues.push({
                        severity: "error",
                        objectId: box.id,
                        code: "geometry",
                        message: "Invalid site geometry",
                    })
                    continue
                }
                const bx = Math.floor(box.x / size),
                    by = Math.floor(box.y / size)
                for (let dx = -1; dx <= 1; dx++)
                    for (let dy = -1; dy <= 1; dy++)
                        for (const other of bucket.get(
                            `${bx + dx},${by + dy}`,
                        ) ?? []) {
                            if (
                                box.x < other.x + other.width - 1e-5 &&
                                box.x + box.width > other.x + 1e-5 &&
                                box.y < other.y + other.height - 1e-5 &&
                                box.y + box.height > other.y + 1e-5
                            )
                                collisions++
                        }
                const bin = `${bx},${by}`
                if (!bucket.has(bin)) bucket.set(bin, [])
                requiredEntry(bucket, bin, "bucket entry").push(box)
            }
            if (collisions)
                issues.push({
                    severity: "warning",
                    objectId: id,
                    code: "overlap",
                    message: `${collisions} site bounding boxes overlap; inspect spacing or manual moves`,
                })
            if (members.length !== generated.sites.length)
                issues.push({
                    severity: "warning",
                    objectId: id,
                    code: "site-count",
                    message: `${members.length} sites on canvas; parameters generate ${generated.sites.length}. Manual deletions are preserved on update.`,
                })
        } catch (error) {
            issues.push({
                severity: "error",
                objectId: id,
                code: "metadata",
                message: error instanceof Error ? error.message : String(error),
            })
        }
    }
    if (root.querySelector('[chipRoute="orthogonal"]')) {
        for (const problem of measureArchitectureRoutes(root).violations) {
            const details = [
                problem.wrongSide && "wrong terminal side",
                problem.nonOrthogonal && "diagonal segment",
                problem.sharedPixels &&
                    `${problem.sharedPixels} px shared with another connector`,
                problem.shapeHits &&
                    `${problem.shapeHits} segment/box intersections`,
                problem.misplacedLabel &&
                    "label is not above a horizontal segment",
            ].filter(Boolean)
            issues.push({
                severity: "warning",
                objectId: problem.edgeId,
                code: "architecture-route",
                message: details.join(", "),
            })
        }
    }
    return issues
}

function architectureConnections(root: Element, within?: Set<string>) {
    const map = byId(root)
    const connections = elements(root)
        .filter((e) => e.hasAttribute("chipRoute"))
        .flatMap((e) => {
            const mx = cell(e),
                source = mx.getAttribute("source") ?? "",
                target = mx.getAttribute("target") ?? ""
            if (within && (!within.has(source) || !within.has(target)))
                return []
            const a = map.get(source),
                b = map.get(target)
            const sourceLabel = a ? label(a) : undefined,
                targetLabel = b ? label(b) : undefined
            const signal = label(e),
                start = styleOf(e, "startArrow"),
                end = styleOf(e, "endArrow")
            const backward = Boolean(start && start !== "none")
            const arrow = backward
                ? end === "none"
                    ? "←"
                    : "↔"
                : end === "none"
                  ? "—"
                  : "→"
            const statement =
                a && b
                    ? [
                          signal || undefined,
                          `${sourceLabel || source} [${source}] ${arrow} ${targetLabel || target} [${target}]`,
                      ]
                          .filter(Boolean)
                          .join(" · ")
                    : undefined
            return [
                {
                    id: cellId(e),
                    source,
                    target,
                    sourceLabel,
                    targetLabel,
                    label: signal,
                    route: e.getAttribute("chipRoute"),
                    statement,
                },
            ]
        })
    const edge = connections.find((e) => e.statement)
    return {
        verifiedExample: edge
            ? { wireId: edge.id, statement: edge.statement }
            : null,
        connections,
    }
}

function readArraySite(site: Element) {
    return {
        id: cellId(site),
        key: site.getAttribute("chipKey"),
        signal: site.getAttribute("chipSignal"),
        role: site.getAttribute("chipRole"),
    }
}

function verifyArrayAssignments(
    root: Element,
    arrayId: string,
    assignments?: SiteAssignment[],
) {
    if (!assignments?.length) return undefined
    const requested = assignments.slice(0, 32)
    const sitesByKey = new Map(
        descendants(root, arrayId)
            .filter((c) => c.hasAttribute("chipKey"))
            .map((c) => [c.getAttribute("chipKey"), c]),
    )
    const sites = [],
        missingSiteKeys = [],
        mismatchedSiteKeys = []
    for (const assignment of requested) {
        const key = siteKey(assignment.row, assignment.column)
        const element = sitesByKey.get(key)
        if (!element) {
            missingSiteKeys.push(key)
            continue
        }
        const site = readArraySite(element)
        sites.push(site)
        if (
            (assignment.signal !== undefined &&
                assignment.signal !== site.signal) ||
            (assignment.role !== undefined && assignment.role !== site.role)
        )
            mismatchedSiteKeys.push(key)
    }
    const complete = requested.length === assignments.length
    return {
        source: "native-array",
        fields: ["signal", "role"],
        ok: complete && !missingSiteKeys.length && !mismatchedSiteKeys.length,
        totalRequested: assignments.length,
        checkedCount: requested.length,
        complete,
        sites,
        missingSiteKeys,
        mismatchedSiteKeys,
        next: complete
            ? undefined
            : {
                  tool: "inspect_chip_diagram",
                  arguments: {
                      array_id: arrayId,
                      site_keys: assignments
                          .slice(32, 288)
                          .map((a) => siteKey(a.row, a.column)),
                  },
              },
    }
}

export function inspectChipDiagram(
    xml: string,
    pageId?: string | null,
    arrayId?: string,
    siteKeys?: string[],
) {
    const { page, root } = openPage(xml, pageId)
    if (siteKeys && !arrayId) {
        const ids = elements(root)
            .filter((e) => e.getAttribute("chipKind") === "array")
            .map(cellId)
        if (ids.length !== 1)
            throw new Error(
                "Supply array_id when inspecting specific site_keys. Available: " +
                    ids.slice(0, 12).join(", "),
            )
        arrayId = ids[0]
    }
    const requestedSites = siteKeys ? new Set(siteKeys) : undefined
    const arrays = elements(root)
        .filter(
            (e) =>
                e.getAttribute("chipKind") === "array" &&
                (!arrayId || cellId(e) === arrayId),
        )
        .map((el) => {
            const id = cellId(el),
                spec = readArraySpec(el),
                children = descendants(root, id).filter((c) =>
                    c.hasAttribute("chipKey"),
                )
            const members = requestedSites
                ? children.filter((c) =>
                      requestedSites.has(c.getAttribute("chipKey") ?? ""),
                  )
                : children
            const shown = arrayId ? members.slice(0, 256) : undefined
            const found = requestedSites
                ? new Set(members.map((c) => c.getAttribute("chipKey")))
                : undefined
            return {
                id,
                title: el.getAttribute("label"),
                parameters: {
                    ...spec,
                    assignments: spec.assignments.slice(0, arrayId ? 256 : 32),
                    omitted: spec.omitted.slice(0, arrayId ? 512 : 64),
                },
                assignmentCount: spec.assignments.length,
                omittedCount: spec.omitted.length,
                siteCount: children.length,
                manualEdits: arrayManualEdits(root, el),
                members: shown?.map(readArraySite),
                missingSiteKeys: found
                    ? siteKeys?.filter((key) => !found.has(key))
                    : undefined,
            }
        })
    if (arrayId && !arrays.length)
        throw new Error(
            `Array not found: ${arrayId}. Use the existing array_id on this page: ${
                elements(root)
                    .filter((e) => e.getAttribute("chipKind") === "array")
                    .slice(0, 12)
                    .map(cellId)
                    .join(", ") || "(none)"
            }. For architecture buses call inspect_chip_architecture({}).`,
        )
    return {
        pageId: page.getAttribute("id"),
        revision: pageRevision(page),
        ...(siteKeys
            ? {
                  verifiedSites: arrays.flatMap((a) =>
                      (a.members ?? []).map((m) => ({
                          array_id: a.id,
                          key: m.key,
                          signal: m.signal,
                          role: m.role,
                      })),
                  ),
              }
            : {}),
        arrays,
        nodes: elements(root)
            .filter((e) => e.hasAttribute("chipNodeKind"))
            .map((e) => ({
                id: cellId(e),
                kind: e.getAttribute("chipNodeKind"),
                label: e.getAttribute("label"),
                parent: parentId(e),
                ...geometry(e),
            })),
        ...architectureConnections(root),
        issues: checkChipPage(root),
        note: "Large assignments/member lists are capped in inspection output; update sends a patch, leaving unspecified values intact. Coordinates are illustrative in schematic mode.",
    }
}

export function executeChipTool(
    name: string,
    input: unknown,
    xml: string,
    pageId?: string | null,
    library: LibraryModule[] = [],
): { xml: string; changed: boolean; output: string } {
    if (!isChipTool(name)) throw new Error(`Unknown chip tool: ${name}`)
    // Parse at the execution boundary too: UI controls, AI and MCP share validation.
    const definition = chipToolDefinitions[name]
    const parsed = definition.inputSchema.parse(input)
    if (name === "get_chip_catalog")
        return {
            xml,
            changed: false,
            output: JSON.stringify(
                workbenchCatalog(
                    library,
                    chipToolDefinitions.get_chip_catalog.inputSchema.parse(
                        input,
                    ),
                ),
            ),
        }
    if (name === "circuit_library")
        throw new Error("A circuit library store is required.")
    if (name === "inspect_chip_diagram") {
        const args =
            chipToolDefinitions.inspect_chip_diagram.inputSchema.parse(input)
        return {
            xml,
            changed: false,
            output: JSON.stringify(
                inspectChipDiagram(xml, pageId, args.array_id, args.site_keys),
            ),
        }
    }
    const { doc, page, root } = openPage(xml, pageId)
    const before = pageRevision(page)
    if (
        "expected_revision" in parsed &&
        parsed.expected_revision &&
        parsed.expected_revision !== before
    )
        throw new Error(
            "The canvas changed since inspection. Inspect again on page " +
                page.getAttribute("id") +
                " (revision " +
                before +
                ") before retrying.",
        )
    if (name === "inspect_chip_architecture") {
        const nodes = elements(root)
            .filter((e) => e.hasAttribute("chipNodeKind"))
            .map((e) => ({
                id: cellId(e),
                kind: e.getAttribute("chipNodeKind"),
                label: label(e),
                parent: parentId(e),
            }))
        return {
            xml,
            changed: false,
            output: JSON.stringify({
                pageId: page.getAttribute("id"),
                revision: before,
                ...architectureConnections(root),
                routing: measureArchitectureRoutes(root),
                nodes,
            }),
        }
    }
    if (name === "inspect_circuit") {
        const args =
            chipToolDefinitions.inspect_circuit.inputSchema.parse(input)
        const graph = new CircuitGraph(root)
        if (args.view === "connections") {
            const snapshot = circuitSnapshot(graph, args.id)
            const boundary = (pinId: string) => {
                const pin = graph.map.get(pinId)
                if (pin?.getAttribute("chipKind") !== "pin") return
                const module = graph.map.get(parentId(pin))
                if (module?.getAttribute("chipKind") !== "module") return
                return {
                    module: cellId(module),
                    label: label(module),
                    pin: pin.getAttribute("chipPin"),
                    bits: Number(pin.getAttribute("chipBits")),
                }
            }
            const wires = snapshot.wires.flatMap((w) => {
                const from = boundary(w.source),
                    to = boundary(w.target)
                return from && to && from.module !== to.module
                    ? [{ id: w.id, from, to }]
                    : []
            })
            const offset = args.offset ?? 0
            return {
                xml,
                changed: false,
                output: JSON.stringify({
                    pageId: page.getAttribute("id"),
                    revision: before,
                    warnings: snapshot.warnings,
                    total: wires.length,
                    connections: wires.slice(offset, offset + 64),
                    nextOffset: offset + 64 < wires.length ? offset + 64 : null,
                }),
            }
        }
        if (args.view === "summary") {
            const objects = [...graph.map.values()].filter(
                (e) =>
                    ["device", "module"].includes(
                        e.getAttribute("chipKind") ?? "",
                    ) &&
                    (!args.id || graph.isInside(cellId(e), args.id)),
            )
            const offset = args.offset ?? 0
            return {
                xml,
                changed: false,
                output: JSON.stringify({
                    pageId: page.getAttribute("id"),
                    revision: before,
                    total: objects.length,
                    nextOffset:
                        offset + 64 < objects.length ? offset + 64 : null,
                    objects: objects.slice(offset, offset + 64).map((e) => ({
                        id: cellId(e),
                        label: label(e),
                        kind: e.getAttribute("chipKind"),
                        parent: parentId(e),
                        type:
                            e.getAttribute("chipTemplate") ??
                            JSON.parse(e.getAttribute("chipConfig") ?? "{}")
                                .type,
                        libraryId: e.getAttribute("chipLibraryId") ?? undefined,
                    })),
                    next: "Inspect a returned id for actual pins, internal topology and warnings.",
                }),
            }
        }
        return {
            xml,
            changed: false,
            output: JSON.stringify({
                pageId: page.getAttribute("id"),
                revision: before,
                ...circuitSnapshot(graph, args.id),
                catalog: args.catalog
                    ? { devices: deviceCatalog, modules: moduleCatalog }
                    : undefined,
            }),
        }
    }
    let result: Record<string, unknown> = {}
    if (name === "place_circuit_module") {
        const a =
            chipToolDefinitions.place_circuit_module.inputSchema.parse(input)
        const foundLibrary = library.some((m) => m.id === a.module_id)
        const builtin = Object.hasOwn(moduleCatalog, a.module_id)
        if (!a.source && foundLibrary && builtin)
            throw new Error(
                "Both sources provide this ID. Choose source library or builtin.",
            )
        const source = a.source ?? (foundLibrary ? "library" : "builtin")
        if (source === "builtin" && (!builtin || a.version))
            throw new Error(
                `Built-in module IDs have no version. ${builtin ? `For this built-in use ${JSON.stringify({ source: "builtin", module_id: a.module_id })}. ` : ""}For installed modules call get_chip_catalog({"category":"library"}). Installed: ${
                    library
                        .slice(0, 8)
                        .map((m) => m.id + "@" + m.version)
                        .join(", ") || "(empty)"
                }.`,
            )
        const definition =
            source === "library"
                ? resolveLibraryModule(library, a.module_id, a.version)
                : undefined
        const ports = definition
            ? publicPins(definition.ports, a.bits ?? definition.defaultBits)
            : templatePorts(a.module_id as ModuleType, a.bits)
        const connectionPlan = planModuleConnections(a, ports)
        const graph = new CircuitGraph(root)
        const ops: CircuitOperation[] = Array.from(
            { length: a.count },
            (_, i) => {
                const opts = {
                    bits: a.bits,
                    label: a.label,
                    numbered: a.count > 1 || !a.label,
                    showPinNames: a.showPinNames,
                    frame: a.frame,
                    as: "@m" + i,
                }
                return source === "library"
                    ? {
                          ...opts,
                          op: "insert_library",
                          module_id: a.module_id,
                          version: a.version,
                      }
                    : {
                          ...opts,
                          op: "insert_module",
                          template: a.module_id as ModuleType,
                      }
            },
        )
        for (const link of connectionPlan) {
            ops.push({
                op: "connect",
                source: {
                    device: "@m" + (link.from - 1),
                    pin: link.output_pin,
                },
                target: { device: "@m" + (link.to - 1), pin: link.input_pin },
            })
        }
        const edit = editCircuit(graph, ops, library)
        const instances = edit.results.slice(0, a.count).map((r) => {
            const m = moduleDetails(graph, graph.get(String(r.id)))
            return {
                id: m.id,
                label: m.label,
                module_id: a.module_id,
                version: m.libraryVersion,
                bits: m.bits,
                ports: m.pins.map(({ id, key, bits, direction }) => ({
                    id,
                    key,
                    bits,
                    direction,
                })),
            }
        })
        result = {
            connectionPlan,
            instances,
            connections: edit.results.slice(a.count).map((r) => r.id),
            warnings: edit.warnings,
            results: edit.results,
        }
    } else if (name === "edit_circuit") {
        const { operations } =
            chipToolDefinitions.edit_circuit.inputSchema.parse(input)
        result = editCircuit(new CircuitGraph(root), operations, library)
    } else if (name === "create_chip_array") {
        const args =
            chipToolDefinitions.create_chip_array.inputSchema.parse(input)
        if (!args.preset && !args.parameters)
            throw new Error(
                "Supply preset or parameters to create a chip array.",
            )
        const parameters = args.parameters ?? {}
        const spec = args.preset
            ? mergeArraySpec(presetParameters(args.preset), parameters)
            : newArraySpec(parameters)
        const id = createArray(root, spec, args)
        result = {
            array_id: id,
            verification: verifyArrayAssignments(
                root,
                id,
                parameters.assignments,
            ),
            siteCount: generateArray(spec).sites.length,
            mode: spec.mode,
            label: spec.label,
            rows: spec.rows,
            columns: spec.columns,
            next: { tool: "inspect_chip_diagram", arguments: { array_id: id } },
        }
    } else if (name === "update_chip_array") {
        const args =
            chipToolDefinitions.update_chip_array.inputSchema.parse(input)
        updateArray(
            root,
            args.array_id,
            args.parameters,
            args.preserve_manual_edits,
        )
        result = {
            array_id: args.array_id,
            verification: verifyArrayAssignments(
                root,
                args.array_id,
                args.parameters.assignments,
            ),
            preservedManualEdits: args.preserve_manual_edits,
        }
    } else if (name === "place_architecture_preset") {
        const { preset, x, y } =
            chipToolDefinitions.place_architecture_preset.inputSchema.parse(
                input,
            )
        const spec = architecturePreset(preset)
        const left = Math.min(...spec.nodes.map((n) => n.x)),
            top = Math.min(...spec.nodes.map((n) => n.y))
        const placed =
            x === undefined && y === undefined
                ? spec
                : {
                      ...spec,
                      nodes: spec.nodes.map((n) => ({
                          ...n,
                          x: n.x + (x === undefined ? 0 : x - left),
                          y: n.y + (y === undefined ? 0 : y - top),
                      })),
                  }
        const created = createArchitecture(root, placed),
            added = new Set(created.nodeIds)
        result = {
            ...created,
            preset,
            ...architectureConnections(root, added),
            next: { tool: "inspect_chip_architecture", arguments: {} },
        }
    } else if (name === "create_chip_architecture") {
        const args =
            chipToolDefinitions.create_chip_architecture.inputSchema.parse(
                input,
            )
        if (args.preset && args.diagram)
            throw new Error(
                `Supply either preset or diagram for chip architecture. To insert the named template call place_architecture_preset(${JSON.stringify({ preset: args.preset })}).`,
            )
        const diagram = args.preset
            ? architecturePreset(args.preset)
            : args.diagram
        if (!diagram)
            throw new Error(
                "Supply preset or diagram to create chip architecture.",
            )
        result = createArchitecture(root, diagram)
    } else if (name === "edit_chip_architecture") {
        const args =
            chipToolDefinitions.edit_chip_architecture.inputSchema.parse(input)
        result = editArchitecture(root, args.action, args.ids, args)
    }
    const after = pageRevision(page)
    return {
        xml: after === before ? xml : serialize(doc),
        changed: after !== before,
        output: JSON.stringify({
            ...result,
            status: after !== before ? "applied" : "unchanged",
            changed: after !== before,
            pageId: page.getAttribute("id"),
            revision: after,
            issues: checkChipPage(root),
        }),
    }
}

/** ONLY a model-context projection. Never save or load this reduced XML. The
 * full editable cells and baselines remain in the real file and canvas state. */
export function compactChipContext(xml: string): string {
    if (!/chipKind=(["'])(?:array|module|device)\1/.test(xml)) return xml
    try {
        const doc = parseFile(xml)
        for (const page of Array.from(doc.getElementsByTagName("diagram"))) {
            expandPage(page)
            const root = page.querySelector("root")
            if (!root) continue
            const circuitElements = elements(root).filter((e) =>
                ["device", "module", "wire", "pin", "symbol-caption"].includes(
                    e.getAttribute("chipKind") ?? "",
                ),
            )
            if (circuitElements.length > 80) {
                const owners = circuitElements.filter((e) =>
                    ["device", "module"].includes(
                        e.getAttribute("chipKind") ?? "",
                    ),
                )
                const summary = doc.createElement("chipCircuitContext")
                summary.setAttribute("instances", String(owners.length))
                summary.setAttribute(
                    "note",
                    "Context only. Use inspect_circuit(view=summary) for IDs and inspect_circuit(id) for pins and nets. Use edit_circuit for changes.",
                )
                summary.setAttribute(
                    "objects",
                    JSON.stringify(
                        owners.slice(0, 24).map((e) => ({
                            id: cellId(e),
                            label: label(e),
                            type:
                                e.getAttribute("chipTemplate") ??
                                JSON.parse(e.getAttribute("chipConfig") ?? "{}")
                                    .type,
                        })),
                    ),
                )
                for (const el of circuitElements) el.remove()
                root.appendChild(summary)
            }
            for (const group of elements(root).filter(
                (e) => e.getAttribute("chipKind") === "array",
            )) {
                const spec = readArraySpec(group),
                    members = descendants(root, cellId(group))
                group.removeAttribute("chipSpec")
                group.setAttribute(
                    "chipParameters",
                    JSON.stringify({
                        ...spec,
                        assignments: spec.assignments.slice(0, 16),
                        omitted: spec.omitted.slice(0, 32),
                        assignmentCount: spec.assignments.length,
                        omittedCount: spec.omitted.length,
                    }),
                )
                group.setAttribute(
                    "chipContextNote",
                    `${members.filter((e) => e.hasAttribute("chipKey")).length} native sites omitted ONLY from this context. Use update_chip_array with this group id; inspect_chip_diagram reads current members. Full editable geometry remains in the drawing.`,
                )
                for (const el of members)
                    if (
                        el.hasAttribute("chipKey") ||
                        el.hasAttribute("chipDecoration")
                    )
                        el.remove()
            }
        }
        return serialize(doc)
    } catch {
        return xml
    }
}
