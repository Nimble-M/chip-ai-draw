#!/usr/bin/env node
// NSIS launchers do not forward the Node inspector pipe used by _electron.
// Launch the actual single-file EXE normally and inspect only its renderer.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { chromium, expect } from "@playwright/test"

const executable = path.resolve(process.argv[2] || "release/ChipAIDraw.exe")
const besideExecutable = process.argv[3] === "--beside-exe"
const profile = besideExecutable
    ? path.join(path.dirname(executable), "Chip AI Draw Data")
    : fs.mkdtempSync(
          path.join(process.argv[3] || os.tmpdir(), "chip-portable-launch-"),
      )
if (besideExecutable && fs.existsSync(profile))
    throw new Error(
        "Use a fresh, isolated copy of the EXE for the default profile check",
    )
const port = await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
        const port = server.address().port
        server.close(() => resolve(port))
    })
})
fs.mkdirSync("release/desktop-verification", { recursive: true })
const env = {
    ...process.env,
    CHIP_DRAW_USER_DATA_DIR: profile,
    NEXT_TELEMETRY_DISABLED: "1",
}
if (besideExecutable) delete env.CHIP_DRAW_USER_DATA_DIR
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(
    executable,
    ["--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`],
    {
        env,
        windowsHide: true,
        stdio: "ignore",
    },
)
let browser
try {
    const deadline = Date.now() + 90000
    while (Date.now() < deadline) {
        try {
            const response = await fetch(
                `http://127.0.0.1:${port}/json/version`,
            )
            if (response.ok) break
        } catch {
            // The portable launcher first extracts the application.
        }
        if (child.exitCode !== null)
            throw new Error(`Portable launcher exited early: ${child.exitCode}`)
        await new Promise((resolve) => setTimeout(resolve, 300))
    }
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        timeout: 10000,
    })
    const context = browser.contexts()[0]
    const page =
        context.pages().find((p) => p.url().includes("127.0.0.1")) ||
        context.pages()[0] ||
        (await context.waitForEvent("page", { timeout: 60000 }))
    await page.waitForURL(/127\.0\.0\.1/, { timeout: 60000 })
    await page.goto(new URL("/zh", page.url()).href, {
        waitUntil: "domcontentloaded",
    })
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 60000,
    })
    await expect(page.locator("iframe")).toBeVisible({ timeout: 60000 })
    const sample = await page.request.get(
        new URL("/examples/chip/registered-sum.drawio", page.url()).href,
    )
    assert.equal(sample.status(), 200)
    assert.equal(
        await sample.text(),
        fs.readFileSync("examples/chip/registered-sum.drawio", "utf8"),
    )
    if (!(await page.getByTestId("chip-panel").isVisible()))
        await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "电路", exact: true }).click()
    await expect(page.getByText("插入电路模块", { exact: true })).toBeVisible()
    const palette = page.getByRole("toolbar", { name: "器件图形库" })
    await expect(palette.locator('img[src^="data:image/svg+xml"]')).toHaveCount(
        13,
    )
    await palette
        .getByRole("button", { name: "选择 NAND 图形", exact: true })
        .dblclick()
    const instances = page.getByLabel("电路对象", { exact: true })
    await expect(
        instances.locator("option").filter({ hasText: "NAND1" }),
    ).toHaveCount(1)
    await page
        .getByRole("button", { name: "插入同款器件", exact: true })
        .click()
    await expect(
        instances.locator("option").filter({ hasText: "NAND2" }),
    ).toHaveCount(1)
    await expect(
        page.getByLabel("显示端口名", { exact: true }),
    ).not.toBeChecked()
    await page.getByText("插入电路模块", { exact: true }).click()
    const templates = page.getByLabel("模块模板", { exact: true })
    await expect(templates.locator("option")).toHaveCount(9)
    await templates.selectOption("read-pipeline")
    await page.getByRole("button", { name: "插入可编辑模块" }).click()
    await expect(
        page.getByRole("button", { name: "应用模块修改" }),
    ).toBeVisible()
    await expect(
        page.getByLabel("显示模块边框", { exact: true }),
    ).not.toBeChecked()
    await expect
        .poll(
            () =>
                page.evaluate(async () => {
                    if (
                        !(await indexedDB.databases()).some(
                            (db) =>
                                db.name === "next-ai-drawio" &&
                                db.version === 3,
                        )
                    )
                        return false
                    const req = indexedDB.open("next-ai-drawio")
                    const db = await new Promise((resolve, reject) => {
                        req.onsuccess = () => resolve(req.result)
                        req.onerror = () => reject(req.error)
                    })
                    try {
                        const query = db
                            .transaction("diagrams")
                            .objectStore("diagrams")
                            .getAll()
                        const drawings = await new Promise(
                            (resolve, reject) => {
                                query.onsuccess = () => resolve(query.result)
                                query.onerror = () => reject(query.error)
                            },
                        )
                        return drawings.some(
                            (d) =>
                                d.xml.includes("NAND2") &&
                                d.xml.includes("read-pipeline"),
                        )
                    } finally {
                        db.close()
                    }
                }),
            { timeout: 20000 },
        )
        .toBe(true)
    assert.equal(
        await page.evaluate(() => window.electronAPI?.isElectron),
        true,
    )
    assert.match(await page.locator("iframe").getAttribute("src"), /offline=1/)
    await page.screenshot({
        path: "release/desktop-verification/portable-launch.png",
        fullPage: true,
    })
    await page.close()
    await browser.close()
    browser = null
    const deadlineExit = Date.now() + 20000
    while (child.exitCode === null && Date.now() < deadlineExit)
        await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(child.exitCode, 0)
    assert.ok(fs.existsSync(path.join(profile, "chat-port.json")))
    const report = {
        date: new Date().toISOString(),
        launcher: path.basename(executable),
        defaultPortableProfile: besideExecutable,
        platform: process.platform,
        arch: process.arch,
        passed: [
            "actual single-file EXE self-extraction",
            "native desktop window with bundled offline draw.io",
            "circuit workbench and locally downloadable native example",
            "13 native palette previews with consecutive NAND1 and NAND2 placement",
            "nine templates and a frameless read pipeline persisted with the drawing in IndexedDB",
            "persistent profile outside extraction directory",
            "normal close exits portable launcher",
        ],
        failures: 0,
    }
    fs.writeFileSync(
        "release/desktop-verification/portable-launch-report.json",
        JSON.stringify(report, null, 2),
    )
    console.log(JSON.stringify(report, null, 2))
} finally {
    for (const context of browser?.contexts() || [])
        for (const page of context.pages()) await page.close().catch(() => {})
    await browser?.close()
    if (child.exitCode === null) child.kill()
    if (!besideExecutable)
        fs.rmSync(profile, {
            recursive: true,
            force: true,
            maxRetries: 8,
            retryDelay: 250,
        })
}
