import { CircuitGraph } from "./circuit-graph.ts"
import type { PlacementLink } from "./circuit-schema.ts"
import { executeChipTool, pageRevision } from "./engine.ts"
import { captureLibraryModule } from "./library-capture.ts"
import {
    collectionCounts,
    favorites,
    legacyCollection,
} from "./library-collections.ts"
import {
    type CircuitLibraryStore,
    encodeLibrary,
    libraryFile,
    libraryKey,
    parseLibrary,
    resolveLibraryModule,
} from "./library-format.ts"
import { validateLibraryModule } from "./library-instance.ts"
import { requiredValue } from "./required.ts"
import { chipToolDefinitions } from "./schema.ts"
import { cell, cellId, label, openPage, parentId } from "./xml.ts"

// Read the accepted document by its actual IDs. A readback failure is reported
// separately because the placement has already committed.
export function verifyPlacedModules(
    xml: string,
    pageId: string | null | undefined,
    expected: {
        instances: { id: string; bits: number }[]
        connections: string[]
        connectionPlan?: PlacementLink[]
    },
    chain?: { output_pin: string; input_pin: string },
) {
    try {
        const { root, page } = openPage(xml, pageId),
            g = new CircuitGraph(root)
        const instances = expected.instances.map(({ id }) => {
            const el = g.get(id, "module")
            return {
                id: cellId(el),
                label: label(el),
                bits: Number(el.getAttribute("chipBits")),
            }
        })
        const endpoint = (id: string | null) => {
            const pin = g.get(id ?? "", "pin")
            return {
                pin: pin.getAttribute("chipPin"),
                module: parentId(pin),
                bits: Number(pin.getAttribute("chipBits")),
            }
        }
        const connections = expected.connections.map((id) => {
            const wire = cell(g.get(id))
            return {
                id,
                from: endpoint(wire.getAttribute("source")),
                to: endpoint(wire.getAttribute("target")),
            }
        })
        const plan =
            expected.connectionPlan ??
            (chain
                ? instances
                      .slice(1)
                      .map((_, i) => ({ from: i + 1, to: i + 2, ...chain }))
                : [])
        const ok =
            instances.every((m, i) => m.bits === expected.instances[i].bits) &&
            connections.length === plan.length &&
            connections.every((wire, i) => {
                const link = plan[i]
                return (
                    wire.from.module === instances[link.from - 1]?.id &&
                    wire.to.module === instances[link.to - 1]?.id &&
                    wire.from.pin === link.output_pin &&
                    wire.to.pin === link.input_pin &&
                    wire.from.bits === wire.to.bits
                )
            })
        return {
            ok,
            pageId: page.getAttribute("id"),
            revision: pageRevision(page),
            instances,
            connections,
        }
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
        }
    }
}

export async function runWorkbenchTool(
    name: string,
    input: unknown,
    xml: string,
    pageId: string | null | undefined,
    store: CircuitLibraryStore,
    selection: string[] = [],
) {
    if (name !== "circuit_library") {
        const needsCatalog =
            name === "get_chip_catalog" ||
            name === "place_circuit_module" ||
            (name === "edit_circuit" &&
                chipToolDefinitions.edit_circuit.inputSchema
                    .parse(input)
                    .operations.some((o) => o.op === "insert_library"))
        return executeChipTool(
            name,
            input,
            xml,
            pageId,
            needsCatalog ? await store.list() : [],
        )
    }
    const args = chipToolDefinitions.circuit_library.inputSchema.parse(input)
    const respond = (data: object) => ({
        xml,
        changed: false,
        output: JSON.stringify({ changed: false, ...data }),
    })
    const collections = store.collections
        ? await store.collections()
        : [{ ...favorites, modules: await store.list() }]
    const target = args.collection_id
        ? collections.find((c) => c.id === args.collection_id)
        : undefined
    if (
        args.collection_id &&
        !target &&
        args.action !== "create" &&
        args.action !== "import" &&
        args.action !== "merge"
    )
        throw new Error("找不到库 · " + args.collection_id)
    if (args.action === "list")
        return respond({
            collections: collections.map((c) => ({
                id: c.id,
                name: c.name,
                counts: collectionCounts(c.modules),
                entries: c.modules.map((m) => ({
                    id: m.id,
                    version: m.version,
                    name: m.name,
                })),
            })),
            limits: { versionsPerCollection: 256, bytesPerFile: 4194304 },
        })
    if (
        args.action === "create" ||
        args.action === "rename" ||
        args.action === "remove"
    ) {
        if (!store.change || !args.collection_id)
            throw new Error("库管理需要 collection_id")
        if (args.action === "remove") {
            if (args.module_id && !args.version)
                throw new Error("移除模块版本需要 version")
            await store.change({
                action: "remove",
                id: args.collection_id,
                key: args.module_id
                    ? libraryKey({
                          id: args.module_id,
                          version: requiredValue(args.version, "args.version"),
                      })
                    : undefined,
            })
        } else {
            if (!args.collection_name) throw new Error("请填写库名称")
            await store.change({
                action: args.action,
                collection: {
                    id: args.collection_id,
                    name: args.collection_name,
                },
            })
        }
        return respond({
            status: args.action,
            collectionId: args.collection_id,
        })
    }
    if (args.action === "merge") {
        if (
            !store.change ||
            !args.collection_id ||
            !args.source_collection_ids?.length ||
            (!target && !args.collection_name)
        )
            throw new Error("请选择来源库和目标库，新库还需要名称")
        const added = await store.change({
            action: "merge",
            collection: {
                id: args.collection_id,
                name:
                    target?.name ??
                    requiredValue(args.collection_name, "args.collection_name"),
            },
            sources: args.source_collection_ids,
            requireExisting: !!target,
        })
        return respond({
            status: "merged",
            collectionId: args.collection_id,
            added,
        })
    }
    if (args.action === "add_module") {
        if (!target || !args.module_id || !store.change)
            throw new Error("需要目标库和模块标识")
        const m = resolveLibraryModule(
            await store.list(),
            args.module_id,
            args.version,
        )
        const added = await store.change({
            action: "install",
            requireExisting: true,
            collection: { id: target.id, name: target.name },
            modules: [m],
        })
        return respond({
            added,
            collectionId: target.id,
            modules: [libraryKey(m)],
        })
    }
    if (args.action === "export") {
        const all = target?.modules ?? (await store.list())
        const modules = args.module_id
            ? [resolveLibraryModule(all, args.module_id, args.version)]
            : all
        if (!modules.length && !target)
            throw new Error("电路库为空，请先保存选区或导入模块")
        const definition = libraryFile(
            modules,
            target && !args.module_id
                ? { id: target.id, name: target.name }
                : undefined,
        )
        // Exported files obey the same limits as imported ones.
        parseLibrary(encodeLibrary(definition))
        return respond({
            status: "exported",
            modules: modules.map(libraryKey),
            library: definition,
        })
    }
    let modules
    let collection = target ? { id: target.id, name: target.name } : favorites
    let source: { pageId: string | null; revision: string } | undefined
    if (args.action === "capture" || args.action === "export_selection") {
        if (!args.module_id || !args.name)
            throw new Error("保存选区需要 module_id 和 name")
        const { page, root } = openPage(xml, pageId)
        source = {
            pageId: page.getAttribute("id"),
            revision: pageRevision(page),
        }
        if (
            args.expected_revision &&
            args.expected_revision !== source.revision
        )
            throw new Error(
                "The canvas changed since inspection. Inspect again before capturing.",
            )
        const m = captureLibraryModule(
            new CircuitGraph(root),
            args.ids ?? selection,
            {
                id: args.module_id,
                name: args.name,
                version: args.version ?? "1.0.0",
                description: args.description ?? "",
            },
        )
        modules = parseLibrary(JSON.stringify(libraryFile([m]))).modules
    } else {
        if (!args.library)
            throw new Error("导入需要 .chiplib.json 内容或 MCP 文件路径")
        const file = parseLibrary(args.library)
        modules = file.modules
        collection = target
            ? { id: target.id, name: target.name }
            : args.collection_id
              ? {
                    id: args.collection_id,
                    name: args.collection_name ?? args.collection_id,
                }
              : file.formatVersion === 2
                ? file.collection
                : args.filename
                  ? legacyCollection(args.filename)
                  : favorites
    }
    for (const m of modules) validateLibraryModule(m)
    if (args.action === "export_selection") {
        const file = libraryFile(modules)
        encodeLibrary(file)
        return respond({
            status: "exported",
            ...source,
            modules: modules.map(libraryKey),
            library: file,
        })
    }
    const added = store.change
        ? await store.change({
              action: "install",
              collection,
              modules,
              requireExisting: !!target,
          })
        : await store.add(modules)
    return respond({
        status: added ? "installed" : "already_installed",
        added,
        ...source,
        collectionId: collection.id,
        modules: modules.map((m) => ({
            id: m.id,
            version: m.version,
            name: m.name,
            ports: m.ports,
        })),
        next: modules.length
            ? {
                  tool: "place_circuit_module",
                  arguments: {
                      source: "library",
                      module_id: modules[0].id,
                      version: modules[0].version,
                  },
              }
            : undefined,
    })
}
