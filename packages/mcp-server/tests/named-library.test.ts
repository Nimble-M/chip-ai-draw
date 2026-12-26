import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import {
    libraryFile,
    libraryModuleSchema,
} from "../../chip-core/library-format.ts"
import { runWorkbenchTool } from "../../chip-core/workbench-tools.ts"
import { createMcpCircuitLibrary } from "../src/circuit-library-store.ts"

it("reopens legacy data, versions and membership after racing named imports, preserving other libraries on removal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "named-libraries-"))
    try {
        const v = libraryModuleSchema.parse({
            id: "lab/buf",
            version: "1.2.0",
            name: "BUF",
            ports: [],
            devices: [{ key: "part", config: { type: "BUF" } }],
            wires: [],
        })
        await mkdir(join(dir, "circuit-libraries"))
        await writeFile(
            join(dir, "circuit-libraries", "0000000001.json"),
            JSON.stringify(libraryFile([v])),
        )
        const a = createMcpCircuitLibrary(dir),
            b = createMcpCircuitLibrary(dir)
        const run = async (store: typeof a, args: object) =>
            JSON.parse(
                (
                    await runWorkbenchTool(
                        "circuit_library",
                        args,
                        "",
                        null,
                        store,
                    )
                ).output,
            )
        const file = (id: string, modules: (typeof v)[]) => ({
            action: "import",
            library: JSON.stringify(libraryFile(modules, { id, name: id })),
        })
        await Promise.all([
            run(a, file("io", [v])),
            run(b, file("datapath", [v, { ...v, version: "1.10.0" }])),
        ])
        const fresh = createMcpCircuitLibrary(dir)
        let result = await run(fresh, { action: "list" })
        expect(result.collections).toHaveLength(3)
        expect(
            result.collections.find((c: { id: string }) => c.id === "datapath")
                .counts,
        ).toEqual({ modules: 1, versions: 2 })
        await expect(
            run(
                b,
                file("bad", [
                    { ...v, id: "new" },
                    { ...v, name: "bad" },
                ]),
            ),
        ).rejects.toThrow("版本号")
        await run(fresh, {
            action: "rename",
            collection_id: "io",
            collection_name: "Interface",
        })
        await run(fresh, {
            action: "remove",
            collection_id: "datapath",
            module_id: v.id,
            version: v.version,
        })
        const named = await run(b, { action: "export", collection_id: "io" })
        expect(named.library).toMatchObject({
            formatVersion: 2,
            collection: { id: "io", name: "Interface" },
            modules: [v],
        })
        await run(a, { action: "remove", collection_id: "io" })
        result = await run(createMcpCircuitLibrary(dir), { action: "list" })
        expect(
            result.collections.map((c: { id: string }) => c.id).sort(),
        ).toEqual(["datapath", "local/favorites"])
        expect(await b.list()).toHaveLength(2)
    } finally {
        await rm(dir, { force: true, recursive: true })
    }
})
