// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import { readFile, writeFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"
import { fixtureValue } from "../fixture-value"
import {
    getIframe,
    getIframeContent,
    openApp,
    openDrawioFile,
    sendMessage,
    waitForCompleteCount,
} from "./lib/fixtures"
import { sse } from "./lib/helpers"

test.use({ viewport: { width: 1600, height: 1000 } })
test.setTimeout(90000)

function reply(name: string, input: object, id = `chip-${Math.random()}`) {
    return sse([
        { type: "start", messageId: `message-${id}` },
        { type: "tool-input-start", toolCallId: id, toolName: name },
        { type: "tool-input-available", toolCallId: id, toolName: name, input },
        { type: "finish" },
    ])
}
async function ready(page: Page) {
    await openApp(page)
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 45000,
    })
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any
        const original = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (
            ...args: unknown[]
        ) {
            w.__chipTestUi = this
            return original.apply(this, args)
        }
    })
}
async function snapshot(page: Page) {
    return getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            ui = w.__chipTestUi
        if (!ui) return null
        const model = ui.editor.graph.model,
            group = model.getCell("chip-array-1"),
            first = model.getCell("chip-array-1-r1c1")
        const spec = group?.value?.getAttribute?.("chipSpec")
        return {
            spec: spec ? JSON.parse(spec) : null,
            first: first
                ? {
                      x: first.geometry.x,
                      y: first.geometry.y,
                      width: first.geometry.width,
                      style: first.style,
                      label: first.value?.getAttribute?.("label"),
                  }
                : null,
            count: Object.values(model.cells).filter((c: any) =>
                c.value?.hasAttribute?.("chipKey"),
            ).length,
            pageCount: ui.pages?.length ?? 1,
        }
    })
}
async function newSmallArray(page: Page) {
    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByTestId("chip-preset-tsv").click()
    await page.getByLabel("Rows", { exact: true }).fill("3")
    await page.getByLabel("Columns", { exact: true }).fill("4")
    await page.getByLabel("Horizontal pitch", { exact: true }).fill("60")
    await page.getByLabel("Vertical pitch", { exact: true }).fill("60")
    await page.getByLabel("Width / diameter", { exact: true }).fill("42")
    await page.getByLabel("Height / diameter", { exact: true }).fill("24")
    await page.getByLabel("Show site labels", { exact: true }).check()
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await snapshot(page))?.count).toBe(12)
    await expect(page.getByTestId("chip-panel").getByRole("alert")).toHaveCount(
        0,
    )
}

test("native array editing, parameter changes, one-step undo, and saving/reopening", async ({
    page,
}) => {
    await ready(page)
    await newSmallArray(page)
    const before = await snapshot(page)
    await getIframeContent(page).getByText("TSV_1_1", { exact: true }).click()
    await page.keyboard.press("Shift+ArrowRight")
    await expect
        .poll(async () => (await snapshot(page))?.first?.x)
        .not.toBe(fixtureValue(fixtureValue(before).first).x)
    const moved = await snapshot(page)
    await page.getByLabel("Horizontal pitch", { exact: true }).fill("75")
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(75)
    expect((await snapshot(page))?.first?.x).toBe(
        fixtureValue(fixtureValue(moved).first).x,
    )
    await getIframeContent(page).getByText("TSV_1_1", { exact: true }).click()
    await page.keyboard.press("ControlOrMeta+z")
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(60)
    await page.keyboard.press("ControlOrMeta+Shift+z")
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(75)

    // Use the application's real .drawio export, then its real Open File flow.
    await page.getByTestId("file-menu").click()
    await page.getByTestId("export-button").click()
    const dialog = page.getByRole("dialog")
    await dialog
        .getByRole("radio", { name: /draw\.io/i })
        .first()
        .click()
    await page.evaluate(() =>
        Reflect.deleteProperty(window, "showSaveFilePicker"),
    )
    const downloaded = page.waitForEvent("download")
    await dialog.getByRole("button", { name: "Export", exact: true }).click()
    const path = await (await downloaded).path()
    expect(path).toBeTruthy()
    const xml = await readFile(fixtureValue(path), "utf8")
    expect(xml).toContain("<mxfile")
    await openDrawioFile(page, "hbm-sites.drawio", xml)
    // The old and reopened documents share the same array ID and pitch.
    await expect(page.getByTestId("diagram-title")).toHaveText("hbm-sites")
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(75)
    await page.getByLabel("Active array").selectOption("chip-array-1")
    await expect(
        page.getByLabel("Horizontal pitch", { exact: true }),
    ).toHaveValue("75")
    await page.getByLabel("Horizontal pitch", { exact: true }).fill("80")
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(80)
    expect((await snapshot(page))?.count).toBe(12)
    await page.screenshot({
        path: test.info().outputPath("chip-array-workbench.png"),
        fullPage: true,
    })
})

test("AI creation → native move → AI inspection and patch, preserving all pages", async ({
    page,
}) => {
    const calls: any[] = []
    const responses = [
        reply("create_chip_array", {
            parameters: {
                label: "HBM TSV concept",
                rows: 3,
                columns: 4,
                showLabels: true,
                width: 42,
                height: 24,
                pitchX: 60,
                pitchY: 60,
            },
        }),
        sse([{ type: "start", messageId: "created" }, { type: "finish" }]),
        reply("inspect_chip_diagram", {}),
        reply("update_chip_array", {
            array_id: "chip-array-1",
            parameters: { pitchX: 78, omitted: ["r3c4"] },
        }),
    ]
    await page.route("**/api/chat", async (route) => {
        calls.push(route.request().postDataJSON())
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body:
                responses.shift() ||
                sse([{ type: "start", messageId: "end" }, { type: "finish" }]),
        })
    })
    await ready(page)
    const pages =
        '<mxfile><diagram id="p1" name="HBM"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram><diagram id="p2" name="Keep"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="keep" value="DO NOT REMOVE" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>'
    await openDrawioFile(page, "multiview.drawio", pages)
    await sendMessage(page, "画一个 HBM TSV 阵列示意图，不需要真实尺寸")
    await waitForCompleteCount(page, 1)
    await expect.poll(() => calls.length).toBe(2)
    await expect.poll(async () => (await snapshot(page))?.count).toBe(12)
    const beforeMove = (await snapshot(page))?.first
    if (!beforeMove) throw new Error("Missing first TSV before the manual move")
    await getIframeContent(page).getByText("TSV_1_1", { exact: true }).click()
    await page.keyboard.press("Shift+ArrowRight")
    // draw.io batches keyboard moves. Read the new location after it commits.
    await expect
        .poll(async () => (await snapshot(page))?.first?.x)
        .toBeGreaterThan(beforeMove.x)
    const moved = await snapshot(page)
    await sendMessage(
        page,
        "检查当前阵列，再把水平 pitch 改为 78，删掉 r3c4，保留我的移动",
    )
    await expect.poll(async () => (await snapshot(page))?.spec?.pitchX).toBe(78)
    const after = await snapshot(page)
    expect(after?.first?.x).toBe(fixtureValue(fixtureValue(moved).first).x)
    expect(after?.count).toBe(11)
    expect(after?.pageCount).toBe(2)
    await expect.poll(() => calls.length).toBe(5)
    expect(
        calls[3].messages.some((m: any) =>
            m.parts.some(
                (p: any) =>
                    p.type === "tool-inspect_chip_diagram" &&
                    typeof p.output === "string" &&
                    p.output.includes("chip-array-1"),
            ),
        ),
    ).toBe(true)
})

test("Pad rings, physical units and CSV signal corrections remain interactive", async ({
    page,
}) => {
    await ready(page)
    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByTestId("chip-preset-pad-ring").click()
    await page.getByLabel("Mode", { exact: true }).selectOption("physical")
    await page.getByLabel("Rows", { exact: true }).fill("4")
    await page.getByLabel("Columns", { exact: true }).fill("6")
    await page.getByTestId("chip-csv-input").setInputFiles({
        name: "pads.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
            "row,column,signal,role\n1,1,VDD,power\n1,2,VSS,ground\n",
        ),
    })
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await snapshot(page))?.count).toBe(16)
    await expect
        .poll(async () => (await snapshot(page))?.spec?.assignments.length)
        .toBe(2)
    await page.getByLabel("Physical units").selectOption("nm")
    await page.getByTestId("chip-apply").click()
    await expect.poll(async () => (await snapshot(page))?.spec.unit).toBe("nm")
    expect((await snapshot(page))?.spec?.pitchX).toBe(32000)
    await page.getByRole("button", { name: "Check", exact: true }).click()
    await page
        .getByRole("button", { name: "检查当前图纸", exact: true })
        .click()
    await expect(
        page.getByRole("status").filter({ hasText: "检查完成" }),
    ).toBeVisible()
})

test("an invalid parameter edit does not mutate the native drawing", async ({
    page,
}) => {
    await ready(page)
    await newSmallArray(page)
    await page.getByLabel("Keepouts").fill("1,1,99,99")
    await page.getByTestId("chip-apply").click()
    await expect(
        page.getByTestId("chip-panel").getByRole("alert"),
    ).toBeVisible()
    expect((await snapshot(page))?.count).toBe(12)
    expect((await snapshot(page))?.spec.keepouts).toEqual([])
})

test("HBM templates and legacy chiparch files use native containers, buses and editable labels", async ({
    page,
}) => {
    await ready(page)
    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "Blocks", exact: true }).click()
    await page.getByRole("button", { name: "HBM 子系统", exact: true }).click()
    await expect(
        getIframeContent(page).getByText("HBM Controller", { exact: true }),
    ).toBeVisible()
    await page
        .getByRole("button", { name: "稳定智能排列", exact: true })
        .click()
    await expect(
        page.getByRole("button", { name: "稳定智能排列", exact: true }),
    ).toBeEnabled()
    await expect(page.getByTestId("chip-panel").getByRole("alert")).toHaveCount(
        0,
    )
    await page.getByTestId("chiparch-input").setInputFiles({
        name: "legacy.chiparch.json",
        mimeType: "application/json",
        buffer: Buffer.from(
            JSON.stringify({
                title: "Legacy DRAM",
                categories: {},
                nodes: [
                    {
                        id: "bank0",
                        kind: "block",
                        text: "Legacy BANK 0",
                        x: 80,
                        y: 550,
                        width: 150,
                        height: 64,
                    },
                    {
                        id: "bus",
                        kind: "bus_h",
                        text: "Legacy Bus",
                        x: 80,
                        y: 690,
                        width: 400,
                        height: 28,
                    },
                ],
                edges: [
                    {
                        source: "bank0",
                        target: "bus",
                        direction: "both",
                        route: "orthogonal",
                    },
                ],
            }),
        ),
    })
    await expect
        .poll(() =>
            getIframe(page).evaluate((el) => {
                const w = (el as HTMLIFrameElement).contentWindow as any
                return Object.values(
                    w.__chipTestUi.editor.graph.model.cells,
                ).some(
                    (c: any) =>
                        c.value?.getAttribute?.("label") === "Legacy BANK 0",
                )
            }),
        )
        .toBe(true)
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any
        w.__chipTestUi.editor.graph.fit(24)
    })
    await expect(
        getIframeContent(page).getByText("Legacy BANK 0", { exact: true }),
    ).toBeVisible()
    await expect(
        getIframeContent(page).getByText("HBM Controller", { exact: true }),
    ).toBeVisible()
    await page.screenshot({
        path: test.info().outputPath("hbm-architecture-workbench.png"),
        fullPage: true,
    })
})

test("a 4096-site native array renders and remains parametrically editable", async ({
    page,
}) => {
    // Rendering the full-page benchmark image can dominate a cold software
    // renderer. Keep the actual creation and update deadlines at 30 s each.
    test.setTimeout(180_000)
    await ready(page)
    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByTestId("chip-preset-ubump").click()
    await page.getByLabel("Rows", { exact: true }).fill("64")
    await page.getByLabel("Columns", { exact: true }).fill("64")
    const start = Date.now()
    await page.getByTestId("chip-apply").click()
    await expect
        .poll(async () => (await snapshot(page))?.count, { timeout: 30000 })
        .toBe(4096)
    const createMs = Date.now() - start
    await page.getByLabel("Horizontal pitch", { exact: true }).fill("30")
    const updateStart = Date.now()
    await page.getByTestId("chip-apply").click()
    await expect
        .poll(async () => (await snapshot(page))?.spec?.pitchX, {
            timeout: 30000,
        })
        .toBe(30)
    expect((await snapshot(page))?.count).toBe(4096)
    const report = {
        sites: 4096,
        createMs,
        updateMs: Date.now() - updateStart,
        build: "Next.js development",
        viewport: "1600x1000",
    }
    await test.info().attach("browser-benchmark.json", {
        body: JSON.stringify(report),
        contentType: "application/json",
    })
    if (process.env.CHIP_BENCHMARK_REPORT)
        await writeFile(
            process.env.CHIP_BENCHMARK_REPORT,
            `${JSON.stringify(report, null, 2)}\n`,
        )
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any
        w.__chipTestUi.editor.graph.fit(24)
    })
    await page.waitForTimeout(3500)
    await page.screenshot({
        path: test.info().outputPath("ubump-4096-workbench.png"),
        fullPage: true,
    })
})

test("copied native ids and hidden labels still identify a selected microbump to the model", async ({
    page,
}) => {
    let selected: any
    await page.route("**/api/chat", async (route) => {
        const body = route.request().postDataJSON()
        selected = body.messages.filter((m: any) => m.role === "user").at(-1)
            ?.metadata?.selectedCells?.[0]
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body: reply("update_chip_array", {
                array_id: selected?.chip?.arrayId || "missing-selection",
                parameters: {
                    assignments: [{ row: 1, column: 1, role: "power" }],
                },
            }),
        })
    })
    await ready(page)
    const file = (await readFile("examples/chip/ubump.drawio", "utf8"))
        .replaceAll("chip-array-1", "opaque-native-group")
        .replaceAll('opaque-native-group-r1c1"', 'copied-site-id"')
    await openDrawioFile(page, "copied-ubumps.drawio", file)
    await expect
        .poll(() =>
            getIframe(page).evaluate((el) => {
                const w = (el as HTMLIFrameElement).contentWindow as any
                return !!w.__chipTestUi?.editor.graph.model.getCell(
                    "copied-site-id",
                )
            }),
        )
        .toBe(true)
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            g = w.__chipTestUi.editor.graph
        g.setSelectionCell(g.model.getCell("copied-site-id"))
    })
    await sendMessage(page, "把选中的微凸点标成电源，保留其他位置")
    await expect
        .poll(() => selected?.chip)
        .toMatchObject({
            arrayId: "opaque-native-group",
            siteKey: "r1c1",
            element: "ubump",
        })
    await expect
        .poll(() =>
            getIframe(page).evaluate((el) => {
                const w = (el as HTMLIFrameElement).contentWindow as any
                return w.__chipTestUi.editor.graph.model
                    .getCell("copied-site-id")
                    ?.value.getAttribute("chipRole")
            }),
        )
        .toBe("power")
})
