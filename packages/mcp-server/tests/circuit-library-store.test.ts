import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { libraryModuleSchema } from "../../chip-core/library-format.ts"
import { localLibraryDirectory } from "../../chip-core/node-library-path.ts"
import { createMcpCircuitLibrary } from "../src/circuit-library-store.ts"

const folders: string[] = []
afterEach(async () => {
    await Promise.all(
        folders.splice(0).map((d) => rm(d, { recursive: true, force: true })),
    )
})
const make = (id: string) =>
    libraryModuleSchema.parse({
        id,
        version: "1.0.0",
        name: id,
        ports: [],
        devices: [{ key: "g", config: { type: "BUF" } }],
        wires: [],
    })
describe("MCP circuit library transactions", () => {
    it("serializes overlapping imports from independent stores, persists every version and avoids a partial batch", async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), "chiplib-store-"))
        folders.push(dir)
        const a = createMcpCircuitLibrary(dir),
            b = createMcpCircuitLibrary(dir)
        const common = make("team/common")
        const counts = await Promise.all([
            a.add([common, common, make("team/a")]),
            b.add([common, make("team/b")]),
        ])
        expect(counts.sort()).toEqual([1, 2])
        await expect(
            b.add([make("team/new"), { ...common, name: "incompatible" }]),
        ).rejects.toThrow()
        const reopened = createMcpCircuitLibrary(dir)
        expect((await reopened.list()).map((m) => m.id).sort()).toEqual([
            "team/a",
            "team/b",
            "team/common",
        ])
        expect(await reopened.add([common])).toBe(0)
    })
    it("keeps off-mode collections private to the running server", async () => {
        const current = createMcpCircuitLibrary(null)
        await current.add([make("temporary")])
        expect(await current.list()).toHaveLength(1)
        expect(await createMcpCircuitLibrary(null).list()).toHaveLength(0)
    })
})

it("merges a shared snapshot exactly once across writers and rejects missing or oversized sources without a partial write", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "chiplib-merge-"))
    folders.push(dir)
    const desktop = createMcpCircuitLibrary(dir),
        mcp = createMcpCircuitLibrary(dir)
    const first = make("team/common"),
        v2 = { ...first, version: "2.0.0" }
    const install = (id: string, modules: (typeof first)[]) =>
        desktop.change({
            action: "install",
            collection: { id, name: id },
            modules,
        })
    await install("a", [first])
    await install("b", [first, v2])
    const merge = {
        action: "merge",
        collection: { id: "team", name: "Team" },
        sources: ["a", "b", "a"],
    }
    expect(
        (await Promise.all([desktop.change(merge), mcp.change(merge)])).sort(),
    ).toEqual([0, 2])
    const before = await desktop.revision()
    await expect(
        mcp.change({ ...merge, sources: ["a", "missing"] }),
    ).rejects.toThrow("源库")
    expect(await desktop.revision()).toBe(before)
    await install(
        "large",
        Array.from({ length: 256 }, (_, i) => make("large/m" + i)),
    )
    await expect(
        mcp.change({ ...merge, sources: ["a", "large"] }),
    ).rejects.toThrow("256")
    await mcp.change({ action: "remove", id: "b" })
    const reopened = await createMcpCircuitLibrary(dir).collections()
    expect(reopened.find((c) => c.id === "team")?.modules).toEqual([first, v2])
    expect(reopened.find((c) => c.id === "a")?.modules).toEqual([first])
})

it("uses the same OS-user library by default and honors the existing data-dir and memory modes", () => {
    try {
        vi.stubEnv("CHIP_DRAW_LIBRARY_DIR", undefined)
        vi.stubEnv("DRAWIO_DATA_DIR", undefined)
        expect(localLibraryDirectory()).toBe(
            path.join(
                os.homedir(),
                ".chip-ai-draw",
                "mcp",
                "circuit-libraries",
            ),
        )
        vi.stubEnv("DRAWIO_DATA_DIR", "off")
        expect(localLibraryDirectory()).toBe(null)
        vi.stubEnv("CHIP_DRAW_LIBRARY_DIR", "~/fixture")
        expect(localLibraryDirectory()).toBe(path.join(os.homedir(), "fixture"))
    } finally {
        vi.unstubAllEnvs()
    }
})
