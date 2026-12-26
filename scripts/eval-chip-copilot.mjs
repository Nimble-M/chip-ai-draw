// Run a natural-language library task in the real packaged desktop UI.

import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { _electron as electron, expect } from "@playwright/test"
import {
    customMaskedLibrary,
    verifyMaskedDrawing,
} from "./eval-circuit-topology.mjs"

const base = process.env.CHIP_EVAL_BASE_URL,
    model = process.env.CHIP_EVAL_MODEL
if (!base || !model)
    throw new Error("Set CHIP_EVAL_BASE_URL and CHIP_EVAL_MODEL.")
const profile = await fs.mkdtemp(path.join(os.tmpdir(), "chip-copilot-eval-"))
const executablePath = path.resolve(
    process.argv[2] ?? "release/win-unpacked/Chip AI Draw.exe",
)
const complex =
    process.argv[3] === "complex" ? await customMaskedLibrary() : null
const definition = complex?.modules[0]
const stageCount = complex ? 3 : 2
let app
try {
    await fs.writeFile(
        path.join(profile, "ai-models.json"),
        JSON.stringify({
            providers: [
                {
                    name: "Workbench evaluation",
                    provider: "openai",
                    models: [model],
                    baseUrlEnv: "CHIP_EVAL_BASE_URL",
                    apiKeyEnv: "CHIP_EVAL_API_KEY",
                    default: true,
                },
            ],
        }),
    )
    const env = {
        ...process.env,
        CHIP_DRAW_USER_DATA_DIR: profile,
        CHIP_EVAL_API_KEY: process.env.CHIP_EVAL_API_KEY || "local-evaluation",
        AI_PROVIDER: "openai",
        AI_MODEL: model,
        TEMPERATURE: "0",
        OPENAI_BASE_URL: base,
        OPENAI_API_KEY: process.env.CHIP_EVAL_API_KEY || "local-evaluation",
        NEXT_TELEMETRY_DISABLED: "1",
    }
    delete env.ELECTRON_RUN_AS_NODE
    app = await electron.launch({ executablePath, env, timeout: 90000 })
    const page = await app.firstWindow({ timeout: 90000 })
    await page.waitForURL(/127\.0\.0\.1/, { timeout: 90000 })
    await page.goto(new URL("/en", page.url()).href, {
        waitUntil: "domcontentloaded",
    })
    await expect(page.locator("iframe")).toBeVisible({ timeout: 60000 })
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 60000,
    })
    let rounds = 0
    const outputs = new Map()
    page.on("request", (req) => {
        if (
            new URL(req.url()).pathname !== "/api/chat" ||
            req.method() !== "POST"
        )
            return
        rounds++
        for (const m of req.postDataJSON().messages)
            for (const p of m.parts ?? []) {
                if (p.type?.startsWith("tool-") && (p.output || p.errorText)) {
                    if (!outputs.has(p.toolCallId))
                        console.log(
                            "tool",
                            p.type,
                            JSON.stringify(p.input),
                            p.errorText ?? "ok",
                        )
                    outputs.set(p.toolCallId, {
                        name: p.type.slice(5),
                        readback:
                            typeof p.output === "string" &&
                            p.type === "tool-place_circuit_module"
                                ? JSON.parse(p.output).verification
                                : undefined,
                        error: p.errorText,
                    })
                }
            }
        console.log(
            "model request",
            rounds,
            [...outputs.values()]
                .map((row) => row.name + (row.error ? " (error)" : ""))
                .join(", "),
        )
    })
    await page.locator("iframe").evaluate((el) => {
        const w = el.contentWindow,
            orig = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (...args) {
            w.libraryEvalUi = this
            return orig.apply(this, args)
        }
    })
    if (!(await page.getByTestId("chip-panel").isVisible()))
        await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "电路", exact: true }).click()
    const library = page.getByTestId("circuit-library")
    await library.locator("summary").first().click()
    let contents
    if (complex) contents = Buffer.from(JSON.stringify(complex))
    else {
        const example = await page.request.get(
            new URL("/examples/chip/read-stage.chiplib.json", page.url()).href,
        )
        assert.equal(example.status(), 200)
        contents = await example.body()
    }
    await library.getByLabel("导入电路库文件").setInputFiles({
        name: complex
            ? "team-masked-write.chiplib.json"
            : "read-stage.chiplib.json",
        mimeType: "application/json",
        buffer: contents,
    })
    await expect(library.getByRole("status")).toContainText("已导入 1")
    const input = page.getByTestId("chat-input")
    await input.fill(
        complex
            ? "请在我的电路库里找到掩码写回级，在当前画布上画三级 16 位写回流水线。每一级的 RD_DATA 接到下一级的 WR_DATA。请核对实际的三级模块和两处级间连线后告诉我结果。"
            : "在我的电路库里找到读数据寄存级，放两个 16 位实例，把第一级输出接到第二级的数据输入。请核对画布上的实际连接后告诉我结果。",
    )
    await input.press("ControlOrMeta+Enter")
    const inspect = () =>
        page.locator("iframe").evaluate(
            (el, shape) => {
                const ui = el.contentWindow.libraryEvalUi
                const cells = Object.values(ui?.editor.graph.model.cells ?? {})
                const attr = (c, k) => c.value?.getAttribute?.(k)
                const stages = cells.filter(
                    (c) => attr(c, "chipLibraryId") === shape.moduleId,
                )
                const edges = cells.filter(
                    (c) =>
                        c.edge &&
                        attr(c.source ?? {}, "chipPin") === shape.out &&
                        attr(c.target ?? {}, "chipPin") === shape.input &&
                        stages.includes(c.source.parent) &&
                        stages.includes(c.target.parent) &&
                        c.source.parent !== c.target.parent,
                )
                return {
                    stages: stages.map((c) => ({
                        id: c.id,
                        bits: Number(attr(c, "chipBits")),
                    })),
                    connections: edges.map((c) => c.id),
                }
            },
            {
                moduleId: definition?.id ?? "memory/read-stage",
                out: complex ? "rd_data" : "q",
                input: complex ? "wr_data" : "dq",
            },
        )
    await expect
        .poll(
            async () => {
                const s = await inspect()
                return (
                    s.stages.length === stageCount &&
                    s.stages.every((x) => x.bits === 16) &&
                    s.connections.length === stageCount - 1 &&
                    [...outputs.values()].some(
                        (x) =>
                            !x.error &&
                            (x.name === "inspect_circuit" ||
                                (x.readback?.source === "editor" &&
                                    x.readback.ok &&
                                    x.readback.instances.every(
                                        (i) => i.bits === 16,
                                    ) &&
                                    s.connections.every((id) =>
                                        x.readback.connections.some(
                                            (c) => c.id === id,
                                        ),
                                    ))),
                    )
                )
            },
            {
                timeout: Number(process.env.CHIP_EVAL_TIMEOUT_MS || 180000),
                intervals: [500, 1000, 2000],
            },
        )
        .toBe(true)
    const answer = page.locator(".prose").last()
    await expect(answer).toContainText(/16/, { timeout: 60000 })
    await expect(
        page.getByRole("button", { name: /stop generation/i }),
    ).toHaveCount(0, { timeout: 120000 })
    const reply = await answer.innerText()
    assert.ok(
        reply.length > 12 &&
            !reply.includes("请核对画布上的实际连接后告诉我结果"),
        "expected the final model answer",
    )
    let drawing
    if (complex) {
        assert.ok(
            [...outputs.values()].some(
                (t) => t.name === "get_chip_catalog" && !t.error,
            ),
            "the assistant must discover the custom library",
        )
        const save = async (file) => {
            await app.evaluate(({ BrowserWindow }, destination) => {
                BrowserWindow.getAllWindows()[0].webContents.session.once(
                    "will-download",
                    (_event, item) => item.setSavePath(destination),
                )
            }, file)
            await page.getByTestId("file-menu").click()
            await page.getByRole("button", { name: /^Save \.drawio/ }).click()
            await expect
                .poll(
                    async () =>
                        (
                            await fs.readFile(file, "utf8").catch(() => "")
                        ).includes("</mxfile>"),
                    { timeout: 30000 },
                )
                .toBe(true)
            return verifyMaskedDrawing(
                await fs.readFile(file, "utf8"),
                definition,
                16,
                "chain",
            )
        }
        const file = path.join(profile, "masked-write-16bit-pipeline.drawio")
        drawing = await save(file)
        await app.evaluate(({ dialog, Menu }, saved) => {
            const old = dialog.showOpenDialog
            dialog.showOpenDialog = async () => {
                dialog.showOpenDialog = old
                return { canceled: false, filePaths: [saved] }
            }
            Menu.getApplicationMenu()
                .items[0].submenu.items.find((i) =>
                    i.accelerator?.endsWith("+O"),
                )
                .click()
        }, file)
        await expect(page.getByTestId("diagram-title")).toContainText(
            "masked-write-16bit-pipeline",
        )
        assert.deepEqual(
            await save(path.join(profile, "reopened.drawio")),
            drawing,
        )
        drawing.reopened = true
        if (process.env.CHIP_EVAL_ARTIFACT_DIR) {
            await fs.mkdir(process.env.CHIP_EVAL_ARTIFACT_DIR, {
                recursive: true,
            })
            await fs.copyFile(
                file,
                path.join(
                    process.env.CHIP_EVAL_ARTIFACT_DIR,
                    path.basename(file),
                ),
            )
            await fs.writeFile(
                path.join(
                    process.env.CHIP_EVAL_ARTIFACT_DIR,
                    "desktop-" +
                        definition.id.split("/").pop() +
                        ".chiplib.json",
                ),
                JSON.stringify(complex, null, 2) + "\n",
            )
        }
    }
    console.log(
        JSON.stringify({
            passed: true,
            drawing,
            answer: reply.slice(0, 700),
            model,
            rounds,
            tools: [...outputs.values()],
            canvas: await inspect(),
        }),
    )
} catch (err) {
    const active = app?.windows()[0]
    if (active) {
        console.error(
            (
                await active
                    .locator("body")
                    .innerText({ timeout: 2000 })
                    .catch(() => "The desktop window is unavailable.")
            ).slice(-2200),
        )
    }
    throw err
} finally {
    await app?.close()
    await fs.rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
    })
}
