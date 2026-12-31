// Exercise the packaged desktop and an independently installed stdio MCP.
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { _electron as electron, expect } from "@playwright/test"

const [exe, server] = process.argv.slice(2)
const req = createRequire(path.resolve("packages/mcp-server/package.json"))
const { Client } = req("@modelcontextprotocol/sdk/client/index.js")
const { StdioClientTransport } = req(
    "@modelcontextprotocol/sdk/client/stdio.js",
)
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "chip-library-interop-"))
const useDataDir = process.argv.includes("--data-dir")
const shared = useDataDir
        ? path.join(temp, "sessions", "circuit-libraries")
        : path.join(temp, "libraries"),
    profile = path.join(temp, "profile")
await fs.mkdir(profile)
await fs.writeFile(
    path.join(profile, "ai-models.json"),
    JSON.stringify({
        providers: [
            {
                name: "Library fixture",
                provider: "openai",
                models: ["library-test-model"],
                default: true,
            },
        ],
    }),
)
const env = {
    ...process.env,
    CHIP_DRAW_LIBRARY_DIR: shared,
    CHIP_DRAW_USER_DATA_DIR: profile,
    DRAWIO_DATA_DIR: path.join(temp, "sessions"),
    NEXT_TELEMETRY_DISABLED: "1",
}
if (useDataDir) delete env.CHIP_DRAW_LIBRARY_DIR
delete env.ELECTRON_RUN_AS_NODE
const client = new Client({ name: "shared-library-test", version: "1" })
let app
const checks = []
function pass(name) {
    checks.push(name)
    console.log("PASS " + name)
}
const sample = JSON.parse(
    await fs.readFile("examples/chip/masked-write.chiplib.json", "utf8"),
)
const stage = sample.modules[0]
const file = (id, version) => ({
    ...sample,
    formatVersion: 2,
    collection: { id, name: id },
    modules: [{ ...stage, version }],
})
async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args })
    if (result.isError) throw Error(result.content[0]?.text)
    return result.structuredContent ?? result.content[0]?.text
}
try {
    await client.connect(
        new StdioClientTransport({
            command: process.execPath,
            args: [path.resolve(server)],
            env: { ...env, BROWSER: "none", PORT: "0" },
            stderr: "pipe",
        }),
    )
    app = await electron.launch({
        executablePath: path.resolve(exe),
        env,
        timeout: 90000,
    })
    await app.evaluate(({ dialog }) => {
        const original = dialog.showMessageBox
        dialog.showMessageBox = async (...args) =>
            args.at(-1)?.title === "关闭图纸"
                ? { response: 1 }
                : original(...args)
    })
    const page = await app.firstWindow()
    await page.waitForURL(/127\.0\.0\.1/, { timeout: 60000 })
    const workspaceUrl = new URL("/en", page.url()).href
    await page.route("**/bootstrap-library-fixture", (route) =>
        route.fulfill({ contentType: "text/html", body: "<html></html>" }),
    )
    await page.goto(new URL("/bootstrap-library-fixture", page.url()).href)
    const legacyModule = { ...stage, id: "legacy/old", version: "1.0.0" }
    const conflicting = { ...stage, id: "legacy/conflict", version: "1.0.0" }
    await call("circuit_library", {
        action: "import",
        library: JSON.stringify({
            ...file("mcp/existing", "1.0.0"),
            modules: [conflicting],
        }),
    })
    await page.evaluate(
        async ({ legacyModule, conflicting }) => {
            const request = (r) =>
                new Promise((resolve, reject) => {
                    r.onsuccess = () => resolve(r.result)
                    r.onerror = () => reject(r.error)
                })
            const database = "chip-ai-draw-circuit-library"
            await request(indexedDB.deleteDatabase(database))
            const r = indexedDB.open(database, 2)
            r.onupgradeneeded = () =>
                r.result.createObjectStore("collections", { keyPath: "id" })
            const db = await request(r)
            const tx = db.transaction("collections", "readwrite"),
                store = tx.objectStore("collections")
            store.put({ id: "local/favorites", name: "原有收藏", modules: [] })
            store.put({
                id: "legacy/mine",
                name: "旧工作台",
                modules: [legacyModule],
            })
            store.put({
                id: "legacy/conflicting",
                name: "待修复",
                modules: [{ ...conflicting, name: "different contents" }],
            })
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve
                tx.onerror = () => reject(tx.error)
            })
            db.close()
        },
        { legacyModule, conflicting },
    )
    await page.goto(workspaceUrl)
    const list = async () =>
        (await call("circuit_library", { action: "list" })).collections
    await expect
        .poll(
            async () =>
                (await list()).find((c) => c.id === "legacy/mine")?.entries[0]
                    .id,
            { timeout: 15000 },
        )
        .toBe("legacy/old")
    await expect
        .poll(
            async () =>
                (await list()).find((c) => c.id === "local/favorites").name,
            { timeout: 15000 },
        )
        .toBe("原有收藏")
    await call("circuit_library", {
        action: "remove",
        collection_id: "legacy/mine",
    })
    await page.reload()

    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 60000,
    })
    await page.getByTestId("chip-workbench-toggle").click()
    await page
        .getByTestId("chip-panel")
        .getByRole("button", { name: "Library", exact: true })
        .click()
    const lib = page.getByTestId("circuit-library")
    await expect(lib.getByText("本机模块库", { exact: false })).toContainText(
        shared,
    )
    await expect(
        lib.getByRole("alert").filter({ hasText: "待修复" }),
    ).toContainText("提高版本号")
    const recoveredFile = path.join(temp, "recovered.chiplib.json")
    await app.evaluate(
        ({ session }, f) =>
            session.defaultSession.once("will-download", (_e, item) =>
                item.setSavePath(f),
            ) && true,
        recoveredFile,
    )
    await lib.getByRole("button", { name: "导出原库" }).click()
    await expect
        .poll(
            () =>
                fs
                    .readFile(recoveredFile, "utf8")
                    .then(Boolean)
                    .catch(() => false),
            { timeout: 15000 },
        )
        .toBe(true)
    const recovered = JSON.parse(await fs.readFile(recoveredFile, "utf8"))
    assert.equal(recovered.modules[0].name, "different contents")
    assert.ok(!(await list()).some((c) => c.id === "legacy/mine"))
    pass(
        "v0.4 desktop libraries and renamed favorites migrate once, and conflicting originals can be exported",
    )
    await lib.getByLabel("导入电路库文件").setInputFiles({
        name: "design.chiplib.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(file("team/design", "1.0.0"))),
    })
    await expect(lib.getByRole("status")).toContainText("成功 1/1")
    const listed = await call("circuit_library", { action: "list" })
    assert.equal(
        listed.collections.find((c) => c.id === "team/design").entries[0]
            .version,
        "1.0.0",
    )
    await call("start_session")
    const placed = await call("place_circuit_module", {
        source: "library",
        module_id: stage.id,
        version: "1.0.0",
        bits: 32,
        count: 4,
        data_paths: [
            [1, 2, 3],
            [2, 4],
        ],
    })
    assert.equal(placed.verification.ok, true)
    assert.equal(placed.verification.connections.length, 3)
    pass(
        "running MCP places four GUI-saved 32-bit modules with three verified connections",
    )
    await call("circuit_library", {
        action: "import",
        library: JSON.stringify(file("team/peer", "1.1.0")),
    })
    const selector = lib.getByLabel("当前模块库")
    await expect(selector.locator('option[value="team/peer"]')).toHaveCount(1, {
        timeout: 15000,
    })
    await lib.getByText("合并多个库", { exact: true }).click()
    await lib.getByLabel("合并后的库名称").fill("团队汇总")
    await lib.getByRole("checkbox", { name: /team\/design/ }).check()
    await lib.getByRole("checkbox", { name: /team\/peer/ }).check()
    await lib.getByRole("button", { name: "合并所选库" }).click()
    await expect(lib.getByRole("status")).toContainText("新增 2 个版本")
    const merged = (
        await call("circuit_library", { action: "list" })
    ).collections.find((c) => c.name === "团队汇总")
    assert.deepEqual(merged.counts, { modules: 1, versions: 2 })
    pass(
        "desktop sees MCP changes without a reload, and GUI merge exposes both versions to MCP",
    )
    await page.locator("iframe").evaluate((el) => {
        const w = el.contentWindow
        const original = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (...args) {
            w.sharedLibraryTestEditor = this
            return original.apply(this, args)
        }
    })
    // Drive the normal Copilot tool stream and inspect the actual editor readback.
    let verified
    await page.route("**/api/chat", async (route) => {
        const messages = route.request().postDataJSON().messages
        const last = messages
            .flatMap((m) => m.parts)
            .filter((p) => p.type === "tool-place_circuit_module" && p.output)
            .at(-1)
        const events = [{ type: "start", messageId: "shared" }]
        if (!last) {
            const toolName = "place_circuit_module",
                toolCallId = "shared-place"
            events.push(
                { type: "tool-input-start", toolCallId, toolName },
                {
                    type: "tool-input-available",
                    toolCallId,
                    toolName,
                    input: {
                        source: "library",
                        module_id: stage.id,
                        version: "1.1.0",
                        bits: 16,
                        count: 2,
                        data_paths: [[1, 2]],
                    },
                },
            )
        } else verified = JSON.parse(last.output)
        events.push({ type: "finish" })
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body:
                events
                    .map((e) => "data: " + JSON.stringify(e) + "\n\n")
                    .join("") + "data: [DONE]\n\n",
        })
    })
    await page
        .getByTestId("chat-input")
        .fill("调用外部同事新增的 1.1.0 版本，绘制两个连接的 16 位模块。")
    await page.getByTestId("chat-input").press("ControlOrMeta+Enter")
    await expect
        .poll(() => verified?.verification?.ok, { timeout: 40000 })
        .toBe(true)
    assert.equal(verified.verification.source, "editor")
    assert.equal(verified.verification.connections.length, 1)
    pass(
        "built-in Copilot places the MCP-added exact version and verifies the connection on its canvas",
    )
    await call("circuit_library", {
        action: "remove",
        collection_id: "team/peer",
    })
    await expect(selector.locator('option[value="team/peer"]')).toHaveCount(0, {
        timeout: 15000,
    })
    assert.deepEqual(
        (
            await call("circuit_library", {
                action: "export",
                collection_id: merged.id,
            })
        ).library.modules
            .map((m) => m.version)
            .sort(),
        ["1.0.0", "1.1.0"],
    )
    pass(
        "removing a source updates the open GUI and keeps merged versions available",
    )
    await page.locator("iframe").evaluate((el, id) => {
        const graph = el.contentWindow.sharedLibraryTestEditor.editor.graph
        graph.setSelectionCell(graph.model.getCell(id))
    }, verified.instances[0].id)
    await lib.getByLabel("新模块名称").fill("桌面选区")
    await lib.getByText("模块标识与版本", { exact: true }).click()
    await lib.getByLabel("模块标识", { exact: true }).fill("team/selected")
    for (const version of ["2.0.0", "2.1.0"]) {
        await lib.getByLabel("模块版本", { exact: true }).fill(version)
        await lib.getByRole("button", { name: "将选区保存为模块" }).click()
        await expect
            .poll(async () =>
                (await list())
                    .find((c) => c.id === merged.id)
                    .entries.some(
                        (m) =>
                            m.id === "team/selected" && m.version === version,
                    ),
            )
            .toBe(true)
        const probe = await call("place_circuit_module", {
            source: "library",
            module_id: "team/selected",
            version,
            bits: 16,
        })
        assert.equal(probe.verification.ok, true)
    }
    pass(
        "two versions captured from the desktop canvas are immediately placeable from an existing MCP session",
    )
    await fs.mkdir("release/desktop-verification", { recursive: true })
    await fs.writeFile(
        useDataDir
            ? "release/desktop-verification/shared-data-dir.json"
            : "release/desktop-verification/shared-library.json",
        JSON.stringify({ checks }, null, 2),
    )
} finally {
    await client.close()
    if (app) await app.close()
    await fs.rm(temp, {
        force: true,
        recursive: true,
        maxRetries: 5,
        retryDelay: 300,
    })
}
