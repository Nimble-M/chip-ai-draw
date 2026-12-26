import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, type Locator, type Page, test } from "@playwright/test"
import { fixtureValue } from "../fixture-value"
import { getIframe, openApp, openDrawioFile } from "./lib/fixtures"

test.use({ viewport: { width: 1600, height: 1000 } })
test.setTimeout(120000)
async function drag(page: Page, source: Locator, dx = 0, dy = 0) {
    await source.scrollIntoViewIfNeeded()
    const frame = page.frameLocator("iframe").first(),
        canvas = frame.locator(".geDiagramContainer").first()
    const a = await source.boundingBox(),
        b = await canvas.boundingBox()
    if (!a || !b) throw Error("Missing palette or canvas")
    const x = b.x + b.width * 0.55 + dx,
        y = b.y + b.height * 0.48 + dy
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2, {
        steps: 4,
    })
    await page.mouse.move(x, y, { steps: 22 })
    await page.mouse.move(x + 1, y + 1)
    const expected = await getIframe(page).evaluate(
        (el, pt) => {
            const f = el as HTMLIFrameElement,
                w = f.contentWindow as any,
                g = w.libTestUi?.editor.graph
            if (!g) return null
            const rect = f.getBoundingClientRect()
            const point = g.getPointForEvent(
                new w.MouseEvent("drop", {
                    clientX: pt.x - rect.left,
                    clientY: pt.y - rect.top,
                }),
                false,
            )
            return { x: Math.round(point.x), y: Math.round(point.y) }
        },
        { x: x + 1, y: y + 1 },
    )
    await page.mouse.up()
    return expected
}
async function open(page: Page) {
    await openApp(page)
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            orig = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (
            ...args: unknown[]
        ) {
            w.libTestUi = this
            return orig.apply(this, args)
        }
    })
    await page.getByTestId("chip-workbench-toggle").click()
}
async function cells(page: Page) {
    return getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).libTestUi
            ?.editor.graph
        return (Object.values(g?.model.cells ?? {}) as any[]).map((c) => ({
            id: c.id,
            kind: c.value?.getAttribute?.("chipKind"),
            node: c.value?.getAttribute?.("chipNodeKind"),
            version: c.value?.getAttribute?.("chipLibraryVersion"),
            x: c.geometry?.x,
            y: c.geometry?.y,
        }))
    })
}
test("drag native devices, built-ins, arrays and architecture across the frame", async ({
    page,
}) => {
    await open(page)
    const pane = page.getByTestId("chip-panel")
    await drag(page, pane.getByTestId("chip-preset-hbm-tsv"))
    await expect
        .poll(
            async () =>
                (await cells(page)).filter((c) => c.kind === "array").length,
        )
        .toBe(1)
    await pane.getByRole("button", { name: "Blocks" }).click()
    await drag(page, pane.getByRole("button", { name: "DRAM Bank" }), 70, 25)
    await expect
        .poll(async () => (await cells(page)).filter((c) => c.node).length)
        .toBeGreaterThan(3)
    await pane.getByRole("button", { name: "Circuit", exact: true }).click()
    const target = await drag(page, pane.getByLabel("选择 XOR 图形"), -80, 40)
    await expect
        .poll(
            async () =>
                (await cells(page)).filter((c) => c.kind === "device").length,
        )
        .toBe(1)
    expect(target).toBeTruthy()
    const device = fixtureValue(
        (await cells(page)).find((c) => c.kind === "device"),
    )
    expect(Math.abs(device.x - fixtureValue(target).x)).toBeLessThanOrEqual(10)
    expect(Math.abs(device.y - fixtureValue(target).y)).toBeLessThanOrEqual(10)
    await pane.getByText("插入电路模块", { exact: true }).click()
    const gallery = pane.getByRole("group", { name: "电路模板图形库" })
    await expect(gallery.locator("img").first()).toBeVisible()
    await drag(page, gallery.getByRole("button").first(), 20, -30)
    await expect
        .poll(
            async () =>
                (await cells(page)).filter((c) => c.kind === "module").length,
        )
        .toBeGreaterThan(0)
})
test("imports multiple named libraries, selects exact versions, copies membership and exports a portion through the global library panel", async ({
    page,
}) => {
    await open(page)
    const pane = page.getByTestId("chip-panel")
    await pane.getByRole("button", { name: "Library", exact: true }).click()
    const lib = page.getByTestId("circuit-library"),
        raw = JSON.parse(
            await readFile("examples/chip/read-stage.chiplib.json", "utf8"),
        )
    const module = raw.modules[0]
    const make = (id: string, versions: string[]) => ({
        name: id + ".chiplib.json",
        mimeType: "application/json",
        buffer: Buffer.from(
            JSON.stringify({
                ...raw,
                formatVersion: 2,
                collection: { id, name: id },
                modules: versions.map((version) => ({ ...module, version })),
            }),
        ),
    })
    await lib
        .getByLabel("导入电路库文件")
        .setInputFiles([
            make("pipeline", ["1.2.0", "1.10.0"]),
            make("timing", []),
        ])
    await expect(lib.getByRole("status")).toContainText("成功 2/2")
    await lib.getByLabel("当前模块库").selectOption("pipeline")
    await expect(lib.getByLabel("库模块", { exact: true })).toHaveValue(
        module.id + "@1.10.0",
    )
    await lib
        .getByLabel("库模块", { exact: true })
        .selectOption(module.id + "@1.2.0")
    await drag(
        page,
        lib
            .getByRole("group", { name: "库模块图形库" })
            .getByRole("button")
            .first(),
    )
    await expect
        .poll(async () => (await cells(page)).find((c) => c.version)?.version)
        .toBe("1.2.0")
    await lib.getByText("管理当前模块版本", { exact: true }).click()
    await lib.getByLabel("添加至其他库").selectOption("timing")
    await lib.getByRole("button", { name: "添加此版本到目标库" }).click()
    await lib.getByLabel("当前模块库").selectOption("timing")
    await expect(lib.getByLabel("库模块", { exact: true })).toHaveValue(
        module.id + "@1.2.0",
    )
    const download = page.waitForEvent("download")
    await lib.getByRole("button", { name: "导出整个库" }).click()
    const exported = JSON.parse(
        await readFile(fixtureValue(await (await download).path()), "utf8"),
    )
    expect(exported).toMatchObject({
        formatVersion: 2,
        collection: { id: "timing" },
        modules: [{ version: "1.2.0" }],
    })
    await lib.getByText("合并多个库", { exact: true }).click()
    await lib.getByLabel("合并后的库名称").fill("团队库")
    await lib.getByRole("checkbox", { name: /pipeline/ }).check()
    await lib.getByRole("checkbox", { name: /timing/ }).check()
    await lib.getByRole("button", { name: "合并所选库" }).click()
    await expect(lib.getByRole("status")).toContainText(
        "合并完成，新增 2 个版本",
    )
    await expect(
        lib.getByLabel("当前模块库").locator("option:checked"),
    ).toContainText("团队库")
    await expect(
        lib.getByLabel("库模块", { exact: true }).locator("option"),
    ).toHaveCount(2)
    await lib.getByLabel("合并目标").selectOption("timing")
    await lib.getByRole("checkbox", { name: /pipeline/ }).check()
    await lib.getByRole("button", { name: "合并所选库" }).click()
    await expect(lib.getByRole("status")).toContainText(
        "合并完成，新增 1 个版本",
    )
    const before = await page.evaluate(() => window.chipWorkspaceClose?.dirty())
    expect(before).toBe(true)
    const id = fixtureValue((await cells(page)).find((c) => c.version)).id
    await getIframe(page).evaluate((el, id) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).libTestUi
            .editor.graph
        g.setSelectionCell(g.model.getCell(id))
    }, id)
    await lib.getByLabel("新模块名称").fill("选区寄存级")
    const partial = page.waitForEvent("download")
    await lib.getByRole("button", { name: "直接导出选区为库文件" }).click()
    expect(
        JSON.parse(
            await readFile(fixtureValue(await (await partial).path()), "utf8"),
        ).modules[0].name,
    ).toBe("选区寄存级")
    await expect(lib.locator("summary").first()).toContainText(
        "1 个模块 · 2 个版本",
    )
})

test("external stdio MCP shares a versioned selection with a second installation", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chip-version-stdio-"))
    const req = createRequire(path.resolve("packages/mcp-server/package.json"))
    const { Client } = req("@modelcontextprotocol/sdk/client/index.js"),
        { StdioClientTransport } = req(
            "@modelcontextprotocol/sdk/client/stdio.js",
        )
    const clients: Array<{ close(): Promise<void> }> = []
    async function connect(folder: string) {
        const client = new Client({ name: "library-interop", version: "1" })
        clients.push(client)
        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [path.resolve("packages/mcp-server/dist/index.js")],
                env: {
                    ...process.env,
                    DRAWIO_DATA_DIR: path.join(dir, folder),
                    PORT: "0",
                    BROWSER: "none",
                },
                stderr: "pipe",
            }),
        )
        return async (name: string, args: object = {}) => {
            const result = await client.callTool({ name, arguments: args })
            expect(
                result.isError,
                JSON.stringify(result.content).slice(0, 500),
            ).toBeFalsy()
            return (
                result.structuredContent ??
                (() => {
                    try {
                        return JSON.parse(result.content[0].text)
                    } catch {
                        return result.content[0].text
                    }
                })()
            )
        }
    }
    try {
        const call = await connect("engineer-a"),
            base = JSON.parse(
                await readFile(
                    "examples/chip/masked-write.chiplib.json",
                    "utf8",
                ),
            )
        const definition = base.modules[0],
            file = path.join(dir, "logic.chiplib.json")
        await writeFile(
            file,
            JSON.stringify({
                ...base,
                formatVersion: 2,
                collection: { id: "team/logic", name: "Logic" },
                modules: ["1.2.0", "1.10.0"].map((version) => ({
                    ...definition,
                    version,
                })),
            }),
        )
        await call("circuit_library", { action: "import", path: file })
        const list = await call("circuit_library", { action: "list" })
        expect(
            list.collections.find((c: { id: string }) => c.id === "team/logic")
                .counts,
        ).toEqual({ modules: 1, versions: 2 })
        await call("start_session")
        const created = await call("place_circuit_module", {
            source: "library",
            module_id: definition.id,
            version: "1.2.0",
            bits: 16,
            count: 4,
            data_paths: [
                [1, 2, 3],
                [2, 4],
            ],
        })
        expect(created.verification.ok).toBe(true)
        const out = path.join(dir, "partial.chiplib.json")
        await call("circuit_library", {
            action: "export_selection",
            ids: [created.instances[0].id],
            module_id: "team/slice",
            version: "2.1.0",
            name: "Selected masked-write",
            path: out,
        })
        const captured = JSON.parse(await readFile(out, "utf8"))
        expect(captured.modules[0].wires.length).toBeGreaterThan(2)
        const guest = await connect("engineer-b")
        await guest("circuit_library", { action: "import", path: out })
        await guest("start_session")
        const placed = await guest("place_circuit_module", {
            source: "library",
            module_id: "team/slice",
            version: "2.1.0",
            bits: 32,
            count: 2,
        })
        expect(placed.verification).toMatchObject({ ok: true })
        expect(placed.instances.map((i: { bits: number }) => i.bits)).toEqual([
            32, 32,
        ])
    } finally {
        await Promise.all(clients.map((c) => c.close()))
        await rm(dir, { recursive: true, force: true })
    }
})
test("opens a saved file clean, detects live edits and clears the close prompt after native undo", async ({
    page,
}) => {
    await open(page)
    const sample = await readFile("examples/chip/registered-sum.drawio", "utf8")
    await openDrawioFile(page, "clean.drawio", sample)
    await expect(page.getByTestId("diagram-title")).toHaveText("clean")
    await expect
        .poll(() => page.evaluate(() => window.chipWorkspaceClose?.dirty()))
        .toBe(false)
    await page
        .getByTestId("chip-panel")
        .getByRole("button", { name: "Circuit", exact: true })
        .click()
    await drag(page, page.getByLabel("选择 XOR 图形"))
    await expect
        .poll(() => page.evaluate(() => window.chipWorkspaceClose?.dirty()))
        .toBe(true)
    await getIframe(page).evaluate((el) => {
        ;(el as HTMLIFrameElement).contentWindow?.focus()
    })
    await page.keyboard.press("Control+z")
    await expect
        .poll(() => page.evaluate(() => window.chipWorkspaceClose?.dirty()))
        .toBe(false)
})

test("upgrades the legacy browser store and isolates a conflicting file during multi-import", async ({
    page,
}) => {
    const sample = JSON.parse(
        await readFile("examples/chip/read-stage.chiplib.json", "utf8"),
    ).modules[0]
    await page.goto("/robots.txt")
    await page.evaluate(async (m) => {
        await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open("chip-ai-draw-circuit-library", 1)
            request.onupgradeneeded = () =>
                request.result
                    .createObjectStore("modules")
                    .add(m, m.id + "@" + m.version)
            request.onerror = () => reject(request.error)
            request.onsuccess = () => {
                request.result.close()
                resolve()
            }
        })
    }, sample)
    await open(page)
    await page
        .getByTestId("chip-panel")
        .getByRole("button", { name: "Library", exact: true })
        .click()
    const lib = page.getByTestId("circuit-library")
    await expect(lib.locator("summary").first()).toContainText(
        "1 个库 · 1 个模块 · 1 个版本",
    )
    const file = (id: string, modules: object[]) => ({
        name: id + ".chiplib.json",
        mimeType: "application/json",
        buffer: Buffer.from(
            JSON.stringify({
                format: "chip-ai-draw/circuit-library",
                formatVersion: 2,
                collection: { id, name: id },
                modules,
            }),
        ),
    })
    await lib.getByLabel("导入电路库文件").setInputFiles([
        file("bad", [
            { ...sample, id: "half-installed" },
            { ...sample, name: "different" },
        ]),
        file("extra", [{ ...sample, id: "extra-stage" }]),
    ])
    await expect(lib.getByRole("status")).toContainText("成功 1/2")
    await expect(lib.getByRole("status")).toContainText("bad.chiplib.json")
    await expect(lib.locator("summary").first()).toContainText(
        "2 个库 · 2 个模块 · 2 个版本",
    )
    await lib.getByLabel("当前模块库").selectOption("local/favorites")
    await expect(lib.getByLabel("库模块", { exact: true })).toHaveValue(
        sample.id + "@" + sample.version,
    )
})
