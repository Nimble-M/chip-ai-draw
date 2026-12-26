// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
/**
 * Server-wiring test: boot the actual MCP stdio server (from source via tsx)
 * and drive it with the SDK's own client — initialize handshake, tools/list,
 * tools/call — to catch registration/schema regressions that the unit tests
 * (which import helpers directly) can't see.
 *
 * This replaces the old standalone tests/smoke.mjs, which spawned the BUILT
 * dist/index.js and was therefore never run in CI (CI doesn't build this
 * package before testing). Running from source via tsx means it executes as
 * part of the normal `vitest run`.
 *
 * start_session is called only at the end, with BROWSER=none so no browser
 * window opens, for the tools that need a session but no preview tab. The
 * browser bridge is covered by the Playwright e2e suite.
 */

import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path, { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const entry =
    process.env.CHIP_TEST_BUILT === "1"
        ? path.resolve(__dirname, "..", "dist", "index.js")
        : path.resolve(__dirname, "..", "src", "index.ts")
const tsxBin = path.resolve(
    __dirname,
    "..",
    "node_modules",
    ".bin",
    process.platform === "win32" ? "tsx.cmd" : "tsx",
)

const EXPECTED_TOOLS = [
    "create_chip_array",
    "update_chip_array",
    "inspect_chip_diagram",
    "create_chip_architecture",
    "edit_chip_architecture",
    "start_session",
    "create_new_diagram",
    "load_diagram",
    "edit_diagram",
    "get_diagram",
    "export_diagram",
    "list_pages",
    "add_page",
    "rename_page",
    "delete_page",
    "get_drawing_guide",
    "get_shape_library",
    "screenshot_diagram",
    "get_selection",
    "list_saved_diagrams",
    "restore_version",
]

// Auto-save folder of the spawned server, holding one saved session
const dataDir = mkdtempSync(path.join(tmpdir(), "mcp-wiring-"))
const SAVED_ID = "mcp-aaaaaaaa-bbb"
const SAVED_DIAGRAM = `<mxfile><diagram id="p" name="Flow"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" vertex="1" parent="1"/></root></mxGraphModel></diagram></mxfile>`

// Claude Code truncates tool descriptions and server instructions here
const MAX_DESCRIPTION = 2048

// The server reads <DRAWIO_DATA_DIR>/instructions.md into the guide; a
// developer's real ~/.chip-ai-draw/mcp/instructions.md must not leak in
const CUSTOM_RULE = "Always use blue fill #dae8fc."

let client: Client

const listTools = async () => (await client.listTools()).tools
const findTool = async (name: string) =>
    (await listTools()).find((t) => t.name === name)
const properties = async (name: string) =>
    (await findTool(name))?.inputSchema?.properties ?? {}

/** A tool call's result; the SDK throws on a JSON-RPC error */
const callTool = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult
const textOf = (result: CallToolResult) =>
    (result.content[0] as { text: string }).text

beforeAll(async () => {
    writeFileSync(path.join(dataDir, "instructions.md"), CUSTOM_RULE)
    writeFileSync(path.join(dataDir, `${SAVED_ID}.drawio`), SAVED_DIAGRAM)
    client = new Client({ name: "wiring-test", version: "0.0.0" })
    await client.connect(
        new StdioClientTransport({
            command: tsxBin,
            args: [entry],
            env: {
                ...process.env,
                DRAWIO_DATA_DIR: dataDir,
                // For the session tests at the end: no browser window, the
                // default preview (the canvas shell), a port away from other
                // servers
                BROWSER: "none",
                PORT: String(6500 + Math.floor(Math.random() * 400)),
            } as Record<string, string>,
            // The server's log lines
            stderr: "ignore",
        }),
    )
    expect(client.getServerVersion()?.name).toBeTruthy()
}, 30000)

afterAll(async () => {
    await client?.close()
    rmSync(dataDir, { recursive: true, force: true })
})

describe("MCP server wiring", () => {
    it("registers all tools", async () => {
        const names = (await listTools()).map((t) => t.name)
        for (const expected of EXPECTED_TOOLS) {
            expect(names, `missing tool: ${expected}`).toContain(expected)
        }
    })

    it("advertises session_id on start_session", async () => {
        const start = await findTool("start_session")
        expect(start?.inputSchema?.properties?.session_id).toBeTruthy()
        expect(start?.inputSchema?.required ?? []).not.toContain("session_id")
    })

    it("lists the saved diagrams with their pages, without a session", async () => {
        const result = await callTool("list_saved_diagrams", {})
        expect(result.isError).toBeFalsy()
        const text = textOf(result)
        const line = text.split("\n").find((l) => l.startsWith(SAVED_ID))
        expect(line, text).toBeTruthy()
        expect(line).toContain("pages: Flow (3 cells)")
        expect(line).toContain(path.join(dataDir, `${SAVED_ID}.drawio`))
        expect(line).not.toContain("(current)")
    })

    it("advertises screenshot on create_new_diagram and edit_diagram", async () => {
        for (const name of ["create_new_diagram", "edit_diagram"]) {
            const props = await properties(name)
            const screenshot = props.screenshot as { type?: string } | undefined
            expect(screenshot?.type, `${name} screenshot`).toBe("boolean")
        }
    })

    it("refuses restore_version without a session", async () => {
        const result = await callTool("restore_version", {})
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("start_session")
    })

    it("refuses get_selection without a session", async () => {
        const result = await callTool("get_selection", {})
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("start_session")
    })

    it("keeps every description and the instructions within the host limit", async () => {
        for (const tool of await listTools()) {
            expect(
                tool.description?.length,
                `${tool.name} description length`,
            ).toBeLessThanOrEqual(MAX_DESCRIPTION)
        }
        const instructions = client.getInstructions() ?? ""
        expect(instructions).toContain("start_session")
        expect(instructions.length).toBeLessThanOrEqual(MAX_DESCRIPTION)
    })

    it("serves a shape library without a session", async () => {
        const result = await callTool("get_shape_library", { library: "AWS4" })
        expect(result.isError).toBeFalsy()
        expect(textOf(result)).toContain("mxgraph.aws4")
    })

    it("reports an unknown shape library with the available names", async () => {
        const result = await callTool("get_shape_library", {
            library: "../secrets",
        })
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("kubernetes")
    })

    it("serves the drawing guide without a session", async () => {
        const text = textOf(await callTool("get_drawing_guide", {}))
        expect(text).toContain("Edge routing rules")
        expect(text).toContain("do not describe the diagram")
        expect(text).toContain("clear the canvas")
        expect(text.length).toBeLessThanOrEqual(15000)
    })

    it("appends the user's instructions.md to the drawing guide", async () => {
        const text = textOf(await callTool("get_drawing_guide", {}))
        expect(
            text.endsWith(`\n\n## Custom Instructions\n${CUSTOM_RULE}`),
        ).toBe(true)
    })

    it("serves the table XML reference with topic=tables", async () => {
        const result = await callTool("get_drawing_guide", { topic: "tables" })
        expect(result.isError).toBeFalsy()
        const text = textOf(result)
        expect(text).toContain("shape=table")
        expect(text).not.toContain("Edge routing rules")
    })
})

describe("load_diagram dual-source arguments", () => {
    it("rejects passing both 'path' and 'xml'", async () => {
        // Argument validation fires before the session check: no session
        // exists in this harness, so a both-args call must report the
        // mutual-exclusion error, not "No active session".
        const result = await callTool("load_diagram", {
            path: "/tmp/x.drawio",
            xml: "<mxfile/>",
        })
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("not both")
    })

    it("rejects passing neither 'path' nor 'xml'", async () => {
        const result = await callTool("load_diagram", {})
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("either 'path'")
    })

    it("accepts 'xml' alone as a source (fails only on the missing session)", async () => {
        const result = await callTool("load_diagram", {
            xml: '<mxfile><diagram id="p" name="P"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>',
        })
        expect(result.isError).toBe(true)
        expect(textOf(result)).toContain("No active session")
    })
})

// After the tests above: start_session makes a session current
describe("MCP server wiring with a session, without a preview tab", () => {
    it("get_selection says the preview tab is not connected", async () => {
        const started = await callTool("start_session", {})
        expect(started.isError).toBeFalsy()
        expect(textOf(started)).toContain("Browser URL:")
        const result = await callTool("get_selection", {})
        // Without the built shell (tests run before the build on CI and on
        // a fresh clone) start_session opens the classic page, which cannot
        // answer a selection request; the tool says so instead of waiting
        const shellBuilt = existsSync(
            path.join(__dirname, "../dist/shell/index.html"),
        )
        if (shellBuilt) {
            expect(result.isError).toBe(true)
            expect(textOf(result)).toBe(
                "Error: The preview tab is not open, or has not connected yet.",
            )
        } else {
            expect(result.isError).toBeFalsy()
            expect(textOf(result)).toContain(
                "classic preview page cannot read the selection",
            )
        }
    })

    it("tells the model what each write did and that the outline is no part of the diagram", async () => {
        const box = (id: string, label: string, x: number) =>
            `<mxCell id="${id}" value="${label}" x="${x}" y="40" w="120" h="60"/>`
        const created = textOf(
            await callTool("create_new_diagram", { xml: box("2", "A", 40) }),
        )
        expect(created).toContain("never edit the diagram to remove it")
        // An update that sends the cell as it is changes nothing
        const edited = textOf(
            await callTool("edit_diagram", {
                operations: [
                    {
                        operation: "update",
                        cell_id: "2",
                        new_xml: box("2", "A", 40),
                    },
                    {
                        operation: "add",
                        cell_id: "3",
                        new_xml: box("3", "B", 240),
                    },
                ],
            }),
        )
        expect(edited).toContain(
            "1 of them changed nothing (id 2 already matched)",
        )
        const added = textOf(await callTool("add_page", { name: "Sequence" }))
        expect(added).toContain('The first page is still called "Page-1"')
        // restore_version names who made each version and what it changed:
        // back to the first drawing, two steps
        const restored = textOf(
            await callTool("restore_version", { steps_back: 2 }),
        )
        expect(restored).toContain(
            "steps_back=1 (the version you just left): added a page;",
        )
        expect(restored).toContain("steps_back=2: AI change, added 1 shape;")
        // A file opened by path is saved back with export_diagram (which,
        // like get_diagram, waits for the preview tab this test has not)
        const path = join(dataDir, "flow.drawio")
        writeFileSync(path, SAVED_DIAGRAM)
        const loaded = textOf(await callTool("load_diagram", { path }))
        expect(loaded).toContain(`call export_diagram with path ${path}`)
    })

    it("advertises transparent on export_diagram", async () => {
        const props = await properties("export_diagram")
        const transparent = props.transparent as { type?: string } | undefined
        expect(transparent?.type).toBe("boolean")
    })

    it("shows an embedded picture as a reference and keeps it on a redraw", async () => {
        const data = `iVBORw0KGgo${"Q1".repeat(300)}AAAA==`
        const doc = `<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="img" value="" style="shape=image;image=data:image/png,${data};" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="120" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`
        expect(
            (await callTool("load_diagram", { xml: doc })).isError,
        ).toBeFalsy()
        const shown = textOf(await callTool("get_diagram", {}))
        expect(shown).not.toContain(data)
        expect(shown).toContain("Keep a reference exactly as written")
        const cell = shown.match(/<mxCell id="img"[^>]*\/>/)?.[0] ?? ""
        expect(cell).toContain("embedded-image-")
        // Redrawn from the cell as it was shown
        const drawn = await callTool("create_new_diagram", { xml: cell })
        expect(drawn.isError).toBeFalsy()
        const file = path.join(dataDir, "redrawn.drawio")
        const exported = await callTool("export_diagram", { path: file })
        expect(exported.isError).toBeFalsy()
        const saved = readFileSync(file, "utf8")
        expect(saved).toContain(data)
        expect(saved).not.toContain("embedded-image-")
        // A new page started from the cell as it was shown
        const added = await callTool("add_page", { name: "Copy", xml: cell })
        expect(added.isError).toBeFalsy()
        const pageFile = path.join(dataDir, "copy.drawio")
        await callTool("export_diagram", { path: pageFile, page_name: "Copy" })
        expect(readFileSync(pageFile, "utf8")).toContain(data)
    }, 30000)

    it("exports into a folder that does not exist yet", async () => {
        const drawn = await callTool("create_new_diagram", {
            xml: '<mxCell id="2" value="A" x="40" y="40" w="120" h="60"/>',
        })
        expect(drawn.isError).toBeFalsy()
        const file = path.join(dataDir, "new", "folder", "out.drawio")
        const exported = await callTool("export_diagram", { path: file })
        expect(exported.isError).toBeFalsy()
        expect(readFileSync(file, "utf8")).toContain('value="A"')
    }, 30000)
})

describe("shared chip drawing tools through the real MCP transport", () => {
    it("serves chip-specific instructions without expanding the normal drawing guide", async () => {
        const guide = await callTool("get_drawing_guide", { topic: "chips" })
        expect(guide.isError).toBeFalsy()
        expect(textOf(guide)).toContain("mode=schematic")
        expect(textOf(guide)).toContain("update_chip_array")
    })

    it("creates, inspects, patches, saves and resumes parametric arrays", async () => {
        const started = await callTool("start_session", {})
        const sessionId = textOf(started).match(
            /Session ID: (mcp-[a-z0-9-]+)/,
        )?.[1]
        expect(sessionId).toBeTruthy()
        const created = await callTool("create_chip_array", {
            preset: "ubump",
            parameters: {
                rows: 3,
                columns: 4,
                assignments: [
                    { row: 1, column: 1, signal: "VDD", role: "power" },
                ],
            },
            screenshot: false,
        })
        expect(created.isError, textOf(created)).toBeFalsy()
        const arrayId = JSON.parse(textOf(created)).array_id
        const first = JSON.parse(
            textOf(
                await callTool("inspect_chip_diagram", {
                    array_id: arrayId,
                    site_keys: ["r1c1", "r3c4"],
                }),
            ),
        )
        expect(first.arrays[0].siteCount).toBe(12)
        expect(first.arrays[0].parameters.mode).toBe("schematic")
        expect(first.arrays[0].parameters.layout).toBe("staggered")
        expect(
            first.arrays[0].members.map((site: { key: string }) => site.key),
        ).toEqual(["r1c1", "r3c4"])
        const changed = await callTool("update_chip_array", {
            array_id: arrayId,
            parameters: { pitchX: 64, omitted: ["r3c4"] },
            expected_revision: first.revision,
            screenshot: false,
        })
        expect(changed.isError, textOf(changed)).toBeFalsy()
        const stale = await callTool("update_chip_array", {
            array_id: arrayId,
            parameters: { rows: 9 },
            expected_revision: first.revision,
            screenshot: false,
        })
        expect(stale.isError).toBe(true)
        const second = JSON.parse(
            textOf(
                await callTool("inspect_chip_diagram", { array_id: arrayId }),
            ),
        )
        expect(second.arrays[0].parameters.pitchX).toBe(64)
        expect(second.arrays[0].parameters.rows).toBe(3)
        expect(second.arrays[0].parameters.assignments[0].signal).toBe("VDD")
        expect(second.arrays[0].siteCount).toBe(11)
        await expect
            .poll(() => existsSync(path.join(dataDir, `${sessionId}.drawio`)))
            .toBe(true)
        await callTool("start_session", { session_id: sessionId })
        const resumed = JSON.parse(
            textOf(
                await callTool("inspect_chip_diagram", { array_id: arrayId }),
            ),
        )
        expect(resumed.arrays[0].parameters.pitchX).toBe(64)
        expect(resumed.arrays[0].siteCount).toBe(11)
    }, 30000)
})

describe("portable module and drawing handoff through stdio", () => {
    it("discovers an installed interface, places a cascade on one page and exports reusable definitions", async () => {
        const sample = path.resolve(
            __dirname,
            "../../../examples/chip/read-stage.chiplib.json",
        )
        const imported = await callTool("circuit_library", {
            action: "import",
            path: sample,
        })
        expect(imported.structuredContent).toMatchObject({
            added: 1,
            status: "installed",
        })
        expect(
            (
                await callTool("circuit_library", {
                    action: "import",
                    path: sample,
                })
            ).structuredContent,
        ).toMatchObject({ added: 0 })
        const catalog = (
            await callTool("get_chip_catalog", { category: "library" })
        ).structuredContent as any
        const entry = catalog.entries.find(
            (e: any) => e.id === "memory/read-stage",
        )
        expect(entry.ports.map((p: any) => p.key)).toEqual(["dq", "clk", "q"])
        await callTool("start_session", {})
        const model =
            '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>'
        const pathToDrawing = join(dataDir, "two-pages.drawio")
        const original =
            '<mxfile><diagram id="first" name="First">' +
            model +
            '</diagram><diagram id="second" name="Second">' +
            model +
            "</diagram></mxfile>"
        writeFileSync(pathToDrawing, original)
        expect(
            (await callTool("load_diagram", { path: pathToDrawing })).isError,
        ).toBeFalsy()
        const args = {
            ...entry.call.arguments,
            bits: 16,
            count: 2,
            chain: { output_pin: "q", input_pin: "dq" },
        }
        expect((await callTool(entry.call.tool, args)).isError).toBe(true)
        const inserted = (
            await callTool(entry.call.tool, { ...args, page_id: "second" })
        ).structuredContent as any
        expect(inserted.instances).toHaveLength(2)
        expect(inserted.connections).toHaveLength(1)
        expect(inserted.verification).toMatchObject({
            ok: true,
            source: "session",
            pageId: "second",
            connections: [
                { from: { pin: "q", bits: 16 }, to: { pin: "dq", bits: 16 } },
            ],
        })
        const snap = (await callTool("inspect_circuit", { page_id: "second" }))
            .structuredContent as any
        expect(
            snap.wires.some((w: any) => w.id === inserted.connections[0]),
        ).toBe(true)
        expect(
            (await callTool("inspect_circuit", { page_id: "first" }))
                .structuredContent,
        ).toMatchObject({ modules: [] })
        expect(
            (
                await callTool("circuit_library", {
                    action: "capture",
                    ids: [inserted.instances[0].id],
                    name: "Shared",
                    module_id: "team/shared",
                    page_id: "second",
                    expected_revision: snap.revision,
                })
            ).structuredContent,
        ).toMatchObject({ added: 1 })
        const libPath = join(dataDir, "shared.chiplib.json")
        expect(
            (
                await callTool("circuit_library", {
                    action: "export",
                    module_id: "team/shared",
                    path: libPath,
                })
            ).structuredContent,
        ).toMatchObject({ path: libPath })
        expect(
            JSON.parse(readFileSync(libPath, "utf8")).modules[0].ports,
        ).toHaveLength(3)
        expect(
            (
                await callTool("circuit_library", {
                    action: "export",
                    module_id: "team/shared",
                    path: libPath,
                })
            ).isError,
        ).toBe(true)
        expect(
            (
                await callTool("export_diagram", {
                    path: pathToDrawing,
                    page_id: "second",
                    overwrite: true,
                })
            ).isError,
        ).toBe(true)
        expect(readFileSync(pathToDrawing, "utf8")).toBe(original)
        const updated = original.replace('name="First"', 'name="Hand edit"')
        writeFileSync(pathToDrawing, updated)
        expect(
            (
                await callTool("export_diagram", {
                    path: pathToDrawing,
                    overwrite: true,
                })
            ).isError,
        ).toBe(true)
        expect(readFileSync(pathToDrawing, "utf8")).toBe(updated)
        const copy = join(dataDir, "handoff-complete.drawio")
        expect(
            (await callTool("export_diagram", { path: copy })).isError,
        ).toBeFalsy()
        expect(readFileSync(copy, "utf8")).toContain("memory/read-stage")
    }, 30000)
})
