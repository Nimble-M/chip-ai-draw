#!/usr/bin/env node
// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
/** Exercise the real packaged desktop app, using an isolated disposable profile. */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { _electron as electron, expect } from "@playwright/test"

const releaseVersion = JSON.parse(
    fs.readFileSync("package.json", "utf8"),
).version

const executablePath = path.resolve(
    process.argv[2] || "release/win-unpacked/Chip AI Draw.exe",
)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "chip-desktop-verify-"))
fs.writeFileSync(
    path.join(profile, "ai-models.json"),
    JSON.stringify({
        providers: [
            {
                name: "Desktop persistence probe",
                provider: "openai",
                models: ["desktop-test-model"],
                default: true,
            },
        ],
    }),
)
const output = path.resolve("release/desktop-verification")
fs.mkdirSync(output, { recursive: true })
let application
const checks = []
const record = (name) => {
    checks.push(name)
    console.log(`PASS ${name}`)
}
const env = {
    ...process.env,
    CHIP_DRAW_USER_DATA_DIR: profile,
    CHIP_DRAW_LIBRARY_DIR: path.join(profile, "libraries"),
    NEXT_TELEMETRY_DISABLED: "1",
}
delete env.ELECTRON_RUN_AS_NODE

async function launch() {
    const checkSandbox = process.env.CHIP_DRAW_VERIFY_SANDBOX === "1"
    application = await electron.launch({
        executablePath,
        env,
        timeout: 90000,
        chromiumSandbox: checkSandbox,
    })
    if (checkSandbox) {
        assert.equal(
            await application.evaluate(({ app }) =>
                app.commandLine.hasSwitch("no-sandbox"),
            ),
            false,
        )
    }
    await application.evaluate(({ dialog }) => {
        const original = dialog.showMessageBox
        dialog.showMessageBox = async (...args) =>
            args.at(-1)?.title === "关闭图纸"
                ? { response: 1, checkboxChecked: false }
                : original(...args)
    })
    const page = await application.firstWindow({ timeout: 90000 })
    await page.waitForURL(/127\.0\.0\.1/, { timeout: 60000 })
    const origin = new URL(page.url()).origin
    await page.goto(`${origin}/en`, { waitUntil: "domcontentloaded" })
    await expect(page.locator("iframe")).toBeVisible({ timeout: 60000 })
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 60000,
    })
    await page.locator("iframe").evaluate((el) => {
        const w = el.contentWindow
        const original = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (...args) {
            w.__chipTestUi = this
            return original.apply(this, args)
        }
    })
    return page
}
async function state(page) {
    return page.locator("iframe").evaluate((el) => {
        const ui = el.contentWindow.__chipTestUi
        if (!ui) return null
        const cells = Object.values(ui.editor.graph.model.cells)
        const group = cells.find((c) => c.value?.hasAttribute?.("chipSpec"))
        const first = cells.find(
            (c) => c.value?.getAttribute?.("chipKey") === "r1c1",
        )
        return {
            spec: group && JSON.parse(group.value.getAttribute("chipSpec")),
            count: cells.filter((c) => c.value?.hasAttribute?.("chipKey"))
                .length,
            firstX: first?.geometry?.x,
            firstStyle: first?.style,
        }
    })
}
async function openFile(page, name, xml) {
    await page
        .locator('input[type="file"][accept^=".drawio"]')
        .first()
        .setInputFiles({
            name,
            mimeType: "application/xml",
            buffer: Buffer.from(xml),
        })
}
async function viewportFits(page) {
    return page.locator("iframe").evaluate((el) => {
        const g = el.contentWindow.__chipTestUi.editor.graph
        const b = g.getGraphBounds(),
            c = g.container
        const x = b.x - c.scrollLeft,
            y = b.y - c.scrollTop
        return (
            x >= -4 &&
            y >= -4 &&
            x + b.width <= c.clientWidth + 4 &&
            y + b.height <= c.clientHeight + 4
        )
    })
}
function reply(toolName, input, id) {
    const events = [
        { type: "start", messageId: `message-${id}` },
        { type: "tool-input-start", toolCallId: id, toolName },
        { type: "tool-input-available", toolCallId: id, toolName, input },
        { type: "finish" },
    ]
    return (
        events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") +
        "data: [DONE]\n\n"
    )
}

try {
    let page = await launch()
    const identity = await application.evaluate(({ app }) => ({
        name: app.getName(),
        version: app.getVersion(),
        data: app.getPath("userData"),
        packaged: app.isPackaged,
        portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    }))
    assert.equal(identity.name, "Chip AI Draw")
    assert.equal(identity.version, releaseVersion)
    assert.equal(path.resolve(identity.data), path.resolve(profile))
    assert.equal(identity.packaged, true)
    if (executablePath.endsWith("-portable.exe"))
        assert.equal(
            path.resolve(identity.portableDir),
            path.dirname(executablePath),
        )
    assert.equal(
        await page.evaluate(() => window.electronAPI?.isElectron),
        true,
    )
    const models = await (
        await page.request.get(
            `${new URL(page.url()).origin}/api/server-models`,
        )
    ).json()
    assert.ok(models.models.some((m) => m.modelId === "desktop-test-model"))
    assert.match(await page.locator("iframe").getAttribute("src"), /offline=1/)
    record(
        "packaged native window, isolated profile and bundled offline editor",
    )

    const done = (id) =>
        [{ type: "start", messageId: id }, { type: "finish" }]
            .map((e) => "data: " + JSON.stringify(e) + "\n\n")
            .join("") + "data: [DONE]\n\n"
    const responses = [
        reply(
            "create_chip_array",
            {
                preset: "tsv",
                parameters: {
                    label: "HBM TSV desktop",
                    rows: 3,
                    columns: 4,
                    showLabels: true,
                    width: 42,
                    height: 24,
                    pitchX: 60,
                    pitchY: 60,
                },
            },
            "create",
        ),
        done("created"),
        reply(
            "inspect_chip_diagram",
            { array_id: "chip-array-1", site_keys: ["r1c1", "r3c4"] },
            "inspect",
        ),
        reply(
            "update_chip_array",
            {
                array_id: "chip-array-1",
                parameters: { pitchX: 78, omitted: ["r3c4"] },
            },
            "patch",
        ),
    ]
    const requests = []
    await page.route("**/api/chat", async (route) => {
        requests.push(route.request().postDataJSON())
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body: responses.shift() || done(`done-${requests.length}`),
        })
    })
    await page
        .getByTestId("chat-input")
        .fill("画一个 HBM TSV 阵列示意图，不需要真实尺寸")
    await page.getByTestId("chat-input").press("ControlOrMeta+Enter")
    await expect
        .poll(async () => (await state(page))?.count, { timeout: 30000 })
        .toBe(12)
    record("AI tool stream creates editable TSV schematic")
    await expect.poll(() => requests.length).toBe(2)
    const before = await state(page)
    await page
        .frameLocator("iframe")
        .getByText("TSV_1_1", { exact: true })
        .click()
    await page.keyboard.press("Shift+ArrowRight")
    await expect
        .poll(async () => (await state(page))?.firstX)
        .not.toBe(before.firstX)
    const moved = await state(page)
    await page
        .getByTestId("chat-input")
        .fill("检查当前阵列，把 pitch 改为78，删掉r3c4，保留手动移动")
    await page.getByTestId("chat-input").press("ControlOrMeta+Enter")
    await expect
        .poll(async () => (await state(page))?.spec?.pitchX, { timeout: 30000 })
        .toBe(78)
    assert.equal((await state(page)).count, 11)
    assert.equal((await state(page)).firstX, moved.firstX)
    await expect.poll(() => requests.length).toBe(5)
    record("manual native move and conversational inspect/patch preserve edits")

    const saved = path.join(profile, "desktop-hbm-tsv.drawio")
    // Only the test replaces the native save picker; production asks the user.
    await application.evaluate(({ dialog }, target) => {
        const original = dialog.showSaveDialog
        dialog.showSaveDialog = async () => {
            dialog.showSaveDialog = original
            return { canceled: false, filePath: target }
        }
    }, saved)
    await page.getByTestId("file-menu").click()
    await page.getByRole("button", { name: /^Save \.drawio/ }).click()
    await expect.poll(() => fs.existsSync(saved), { timeout: 30000 }).toBe(true)
    await expect
        .poll(() => fs.readFileSync(saved, "utf8").includes("<mxfile"), {
            timeout: 30000,
        })
        .toBe(true)
    const savedXml = fs.readFileSync(saved, "utf8")
    // Exercise the native menu and file IPC with an isolated picker result.
    await application.evaluate(({ dialog, Menu }, target) => {
        const open = dialog.showOpenDialog
        dialog.showOpenDialog = async () => {
            dialog.showOpenDialog = open
            return { canceled: false, filePaths: [target] }
        }
        const file = Menu.getApplicationMenu().items[0]
        file.submenu.items
            .find((item) => item.accelerator?.endsWith("+O"))
            .click()
    }, saved)
    await expect(page.getByTestId("diagram-title")).toContainText(
        path.basename(saved, ".drawio"),
    )
    await expect.poll(async () => (await state(page))?.spec?.pitchX).toBe(78)
    record("native file export and reopening retain chip parameters")

    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByLabel("Active array").selectOption("chip-array-1")
    await expect.poll(() => viewportFits(page), { timeout: 5000 }).toBe(true)
    await page.getByLabel("Horizontal pitch", { exact: true }).fill("84")
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await state(page))?.spec?.pitchX).toBe(84)
    assert.equal((await state(page)).firstX, moved.firstX)
    await expect.poll(() => viewportFits(page), { timeout: 5000 }).toBe(true)
    await page.screenshot({
        path: path.join(output, "desktop-workbench.png"),
        fullPage: true,
    })
    record("reopened file supports further parameter edits")

    await page.getByTestId("file-menu").click()
    const opening = application.waitForEvent("window")
    await page.getByRole("button", { name: /^New window/ }).click()
    const second = await opening
    await expect(second.getByTestId("diagram-title")).toBeVisible()
    await expect(second.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 30000,
    })
    assert.notEqual(
        new URL(second.url()).searchParams.get("session"),
        new URL(page.url()).searchParams.get("session"),
    )
    assert.equal(
        await application
            .browserWindow(second)
            .then((w) => w.evaluate((b) => b.isVisible())),
        true,
    )
    await second.close()
    record("File menu opens an independent native workspace window")

    await application.evaluate(({ Menu }) => {
        const help = Menu.getApplicationMenu().items.at(-1)
        help.submenu.items[0].click()
    })
    await expect.poll(() => application.windows().length).toBe(2)
    const manual = application.windows().find((w) => w !== page)
    await expect(
        manual.getByRole("heading", {
            name: /^Chip AI Draw( 使用说明)?$/,
        }),
    ).toBeVisible()
    await manual.screenshot({ path: path.join(output, "desktop-manual.png") })
    await manual.close()
    record("bundled manual opens offline in its own native window")

    await page.evaluate(() =>
        localStorage.setItem("chip-desktop-relaunch-check", "retained"),
    )
    await page.getByTestId("new-chat-button").click()
    const unsent = "Restore after a full desktop restart"
    await page
        .locator('[data-testid="chat-input"]:visible')
        .first()
        .fill(unsent)
    await expect
        .poll(() =>
            page.evaluate(async () => {
                if (
                    !(await indexedDB.databases()).some(
                        (db) => db.name === "chip-ai-draw-drafts",
                    )
                )
                    return []
                return new Promise((resolve, reject) => {
                    const open = indexedDB.open("chip-ai-draw-drafts", 1)
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        if (!db.objectStoreNames.contains("drafts")) {
                            db.close()
                            resolve([])
                            return
                        }
                        const req = db
                            .transaction("drafts")
                            .objectStore("drafts")
                            .getAll()
                        req.onsuccess = () =>
                            resolve(
                                req.result
                                    .filter((d) => d.id.startsWith("new/"))
                                    .map((d) => d.text),
                            )
                        req.onerror = () => reject(req.error)
                        db.close()
                    }
                })
            }),
        )
        .toContain(unsent)
    await page.request.get(`${new URL(page.url()).origin}/api/config`)
    await application.close()
    application = null
    page = await launch()
    assert.equal(
        await page.evaluate(() =>
            localStorage.getItem("chip-desktop-relaunch-check"),
        ),
        "retained",
    )
    await page
        .getByRole("button", { name: "Chat history", exact: true })
        .first()
        .click()
    const list = page.getByTestId("session-list")
    await expect(list).toBeVisible()
    const draft = page.getByTestId("recover-draft").filter({ hasText: unsent })
    await draft.click()
    const editor = page.locator('[data-testid="chat-input"]:visible').first()
    await expect(editor).toHaveValue(unsent)
    await editor.fill("")
    record(
        "unsent text survives a full exit and is recoverable from chat history",
    )
    const reopenedModels = await (
        await page.request.get(
            `${new URL(page.url()).origin}/api/server-models`,
        )
    ).json()
    assert.ok(
        reopenedModels.models.some((m) => m.modelId === "desktop-test-model"),
    )
    await openFile(page, "desktop-hbm-tsv.drawio", savedXml)
    await expect.poll(async () => (await state(page))?.spec?.pitchX).toBe(78)
    record("exit/relaunch preserves profile and saved file remains editable")

    for (const preset of ["pad-ring", "ubump"]) {
        const xml = fs.readFileSync(
            path.resolve(`examples/chip/${preset}.drawio`),
            "utf8",
        )
        await openFile(page, `${preset}.drawio`, xml)
        await expect
            .poll(async () => (await state(page))?.count, { timeout: 30000 })
            .toBeGreaterThan(0)
        record(`${preset} native diagram opens with parametric metadata`)
    }
    await openFile(
        page,
        "registered-sum.drawio",
        fs.readFileSync(
            path.resolve("examples/chip/registered-sum.drawio"),
            "utf8",
        ),
    )
    await expect(page.getByTestId("diagram-title")).toHaveText("registered-sum")
    if (!(await page.getByTestId("chip-panel").isVisible()))
        await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "Circuit", exact: true }).click()
    const selector = page.getByLabel("电路对象", { exact: true })
    const register = selector
        .locator("option")
        .filter({ hasText: "Sum register" })
    await expect(register).toHaveCount(1)
    await selector.selectOption(await register.getAttribute("value"))
    await page.getByLabel("模块数据位宽", { exact: true }).fill("8")
    await page.getByRole("button", { name: "应用模块修改" }).click()
    await expect
        .poll(() =>
            page.locator("iframe").evaluate((el) => {
                const cells = Object.values(
                    el.contentWindow.__chipTestUi.editor.graph.model.cells,
                )
                return cells
                    .find(
                        (c) =>
                            c.value?.getAttribute?.("chipTemplate") ===
                            "enabled-register",
                    )
                    ?.value.getAttribute("chipBits")
            }),
        )
        .toBe("8")
    record(
        "editable circuit example reopens and its register width changes in the desktop workbench",
    )

    const report = {
        date: new Date().toISOString(),
        platform: process.platform,
        arch: process.arch,
        launcher: path.basename(executablePath),
        identity: {
            name: identity.name,
            version: identity.version,
            packaged: identity.packaged,
        },
        passed: checks,
        failures: 0,
        aiTransport: "simulated SSE; no external model request",
        userDataIsolated: true,
        sandboxChecked: process.env.CHIP_DRAW_VERIFY_SANDBOX === "1",
    }
    fs.writeFileSync(
        path.join(output, "report.json"),
        JSON.stringify(report, null, 2),
    )
    console.log(`Desktop verification complete: ${checks.length} checks`)
} catch (error) {
    if (application) {
        const page = application.windows()[0]
        await page
            ?.screenshot({ path: path.join(output, "failure.png") })
            .catch(() => {})
    }
    throw error
} finally {
    try {
        await application?.close()
    } finally {
        fs.rmSync(profile, {
            recursive: true,
            force: true,
            maxRetries: 8,
            retryDelay: 200,
        })
    }
}
