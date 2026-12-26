import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { _electron as electron, expect } from "@playwright/test"

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chip-close-"))
const env = {
    ...process.env,
    CHIP_DRAW_USER_DATA_DIR: dir,
    NEXT_TELEMETRY_DISABLED: "1",
}
delete env.ELECTRON_RUN_AS_NODE
let app
try {
    app = await electron.launch({
        executablePath: path.resolve(process.argv[2]),
        env,
        timeout: 90000,
    })
    await app.evaluate(({ dialog }) => {
        const state = (globalThis.closeTest = {
            responses: [],
            paths: [],
            prompts: [],
            saves: 0,
        })
        const message = dialog.showMessageBox
        dialog.showMessageBox = async (...args) => {
            const opt = args.at(-1)
            if (!["关闭图纸", "图纸尚未关闭"].includes(opt.title))
                return message(...args)
            state.prompts.push(opt.title)
            return {
                response: state.responses.shift() ?? 2,
                checkboxChecked: false,
            }
        }
        dialog.showSaveDialog = async () => {
            state.saves++
            const filepath = state.paths.shift()
            return { canceled: !filepath, filePath: filepath }
        }
    })
    const checkpoint = () =>
        app.evaluate(() => ({
            prompts: globalThis.closeTest.prompts.length,
            saves: globalThis.closeTest.saves,
        }))
    async function responses(responses = [], paths = []) {
        await app.evaluate(
            (_, args) => {
                globalThis.closeTest.responses.push(...args.responses)
                globalThis.closeTest.paths.push(...args.paths)
            },
            { responses, paths },
        )
    }
    async function ready(page) {
        await page.waitForURL(/127\.0\.0\.1/, { timeout: 60000 })
        await page.waitForFunction(() => !!window.chipWorkspaceClose)
        await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
            timeout: 45000,
        })
    }
    async function newWindow(page) {
        const event = app.waitForEvent("window")
        await page.evaluate(() => window.electronAPI.newWorkspaceWindow())
        const win = await event
        await ready(win)
        return win
    }
    async function close(page) {
        const win = await app.browserWindow(page)
        await win.evaluate((w) => w.close())
    }
    async function draw(page) {
        await page.getByTestId("chip-workbench-toggle").click()
        await page.getByTestId("chip-preset-hbm-tsv").click()
        await page.getByTestId("chip-apply").click()
        await expect
            .poll(
                () => page.evaluate(() => window.chipWorkspaceClose.dirty()),
                { timeout: 10000 },
            )
            .toBe(true)
    }
    const first = await app.firstWindow()
    await ready(first)
    await expect
        .poll(() => first.evaluate(() => window.chipWorkspaceClose.dirty()))
        .toBe(false)
    const blank = await newWindow(first)
    await close(blank)
    await expect.poll(() => blank.isClosed()).toBe(true)
    assert.equal((await checkpoint()).prompts, 0)
    console.log("PASS clean window closes without a dialog")
    await draw(first)
    await responses([2])
    await close(first)
    await expect.poll(async () => (await checkpoint()).prompts).toBe(1)
    const origin = new URL(first.url()).origin
    assert.equal((await first.request.get(origin + "/api/config")).ok(), true)
    await responses([0], [null])
    await close(first)
    await expect.poll(async () => (await checkpoint()).saves).toBe(1)
    await expect
        .poll(() => first.evaluate(() => window.chipWorkspaceClose.dirty()))
        .toBe(true)
    await responses([0, 0], [path.join(dir, "missing-folder", "fail.drawio")])
    await close(first)
    await expect.poll(async () => (await checkpoint()).prompts).toBe(4)
    assert.equal(first.isClosed(), false)
    console.log(
        "PASS cancelling close, cancelling the file chooser and failed writes preserve edits",
    )
    const second = await newWindow(first)
    const pageXml = (id, name, label) =>
        `<diagram id="${id}" name="${name}"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="note" value="${label}" parent="1" vertex="1"><mxGeometry width="100" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram>`
    const xml =
        "<mxfile>" +
        pageXml("front", "Front", "Input") +
        pageXml("back", "Back", "Keep second page") +
        "</mxfile>"
    await second
        .locator('input[type="file"][accept^=".drawio"]')
        .first()
        .setInputFiles({
            name: "multipage.drawio",
            mimeType: "application/xml",
            buffer: Buffer.from(xml),
        })
    await expect(second.getByTestId("diagram-title")).toHaveText("multipage")
    await expect
        .poll(() => second.evaluate(() => window.chipWorkspaceClose.dirty()))
        .toBe(false)
    await draw(second)
    await responses([1, 2])
    await app.evaluate(({ app }) => app.quit())
    await expect.poll(async () => (await checkpoint()).prompts).toBe(6)
    assert.equal(first.isClosed(), false)
    assert.equal(second.isClosed(), false)
    assert.equal((await first.request.get(origin + "/api/config")).ok(), true)
    console.log(
        "PASS cancelling application quit retains both windows and the server",
    )
    const file = path.join(dir, "saved.drawio")
    await responses([0], [file])
    await close(second)
    await expect.poll(() => second.isClosed(), { timeout: 15000 }).toBe(true)
    const savedXml = await fs.readFile(file, "utf8")
    assert.match(savedXml, /chipSpec=/)
    assert.match(savedXml, /Keep second page/)
    assert.equal((savedXml.match(/<diagram\b/g) ?? []).length, 2)
    console.log(
        "PASS save and exit preserves both editable pages and the modified array",
    )
    await responses([1])
    const exit = app.waitForEvent("close", { timeout: 30000 })
    await close(first)
    await exit
    console.log("PASS discard exits the final dirty window")
} finally {
    await app?.evaluate(({ app }) => app.exit()).catch(() => {})
    await fs.rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 200,
    })
}
