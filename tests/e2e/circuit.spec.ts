import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { fixtureValue } from "../fixture-value"
import { getIframe, openApp, openDrawioFile, sendMessage } from "./lib/fixtures"
import { sse } from "./lib/helpers"

test.use({ viewport: { width: 1600, height: 1000 } })
test.setTimeout(120000)
async function ready(page: Page) {
    await openApp(page)
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any
        const orig = w.EditorUi.prototype.updateActionStates
        w.EditorUi.prototype.updateActionStates = function (
            ...args: unknown[]
        ) {
            w.circuitUi = this
            return orig.apply(this, args)
        }
    })
    await openCircuitPanel(page)
}
async function openCircuitPanel(page: Page) {
    if (!(await page.getByTestId("chip-panel").isVisible()))
        await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "Circuit", exact: true }).click()
}
async function openCircuitFile(page: Page, name: string, xml: string) {
    await openDrawioFile(page, name, xml)
    await expect(page.getByTestId("diagram-title")).toHaveText(
        name.replace(/\.drawio$/i, ""),
    )
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0)
}
async function save(page: Page, format: "drawio" | "svg" | "png" = "drawio") {
    await page.getByTestId("file-menu").click()
    await page.getByTestId("export-button").click()
    const dlg = page.getByRole("dialog")
    await dlg
        .getByRole("radio", {
            name:
                format === "drawio"
                    ? /draw\.io/i
                    : format === "svg"
                      ? /^SVG/i
                      : /PNG/i,
        })
        .first()
        .click()
    // Test the download fallback. Workspace tests cover the native picker.
    await page.evaluate(() =>
        Reflect.deleteProperty(window, "showSaveFilePicker"),
    )
    const downloading = page.waitForEvent("download", { timeout: 15000 })
    await dlg.getByRole("button", { name: "Export", exact: true }).click()
    return readFile(fixtureValue(await (await downloading).path()))
}
async function native(page: Page) {
    return getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            g = w.circuitUi?.editor.graph
        const cells = Object.values(g?.model.cells ?? {}) as any[]
        const kind = (c: any) => c.value?.getAttribute?.("chipKind")
        return {
            devices: cells
                .filter((c) => kind(c) === "device")
                .map((c) => ({
                    id: c.id,
                    label: c.value.getAttribute("label"),
                    config: JSON.parse(c.value.getAttribute("chipConfig")),
                    parent: c.parent.id,
                })),
            modules: cells
                .filter((c) => kind(c) === "module")
                .map((c) => ({
                    id: c.id,
                    bits: Number(c.value.getAttribute("chipBits")),
                })),
            pins: cells
                .filter((c) => kind(c) === "pin")
                .map((c) => ({
                    id: c.id,
                    key: c.value.getAttribute("chipPin"),
                    parent: c.parent.id,
                    label: c.value.getAttribute("label"),
                })),
            wires: cells
                .filter((c) => c.edge)
                .map((c) => ({
                    id: c.id,
                    source: c.source?.id,
                    target: c.target?.id,
                    label: c.value?.getAttribute?.("label") ?? c.value,
                    style: c.style,
                })),
        }
    })
}
async function modelReply(
    page: Page,
    build: (add: (name: string, input: object) => void) => void,
) {
    const replies: string[] = []
    let serial = 0
    build((name: string, input: object) => {
        const id = "circuit-tool-" + ++serial
        replies.push(
            sse([
                { type: "start", messageId: id },
                { type: "tool-input-start", toolCallId: id, toolName: name },
                {
                    type: "tool-input-available",
                    toolCallId: id,
                    toolName: name,
                    input,
                },
                { type: "finish" },
            ]),
        )
    })
    await page.route("**/api/chat", (route) =>
        route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body:
                replies.shift() ??
                sse([{ type: "start", messageId: "done" }, { type: "finish" }]),
        }),
    )
}
test("workbench → stdio MCP → internal agent → native module copy, file and image export", async ({
    page,
}, info) => {
    await ready(page)
    await page.getByLabel("实例标签", { exact: true }).fill("U1")
    await page.getByRole("button", { name: "插入器件", exact: true }).click()
    await expect.poll(async () => (await native(page)).devices.length).toBe(1)
    const original = (await native(page)).devices[0].id
    const saved = (await save(page)).toString()
    const dir = await mkdtemp(path.join(tmpdir(), "circuit-e2e-"))
    const requireMcp = createRequire(
        path.resolve("packages/mcp-server/package.json"),
    )
    const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js"),
        { StdioClientTransport } = requireMcp(
            "@modelcontextprotocol/sdk/client/stdio.js",
        )
    const client = new Client({ name: "circuit-e2e", version: "1" })
    const call = async (name: string, args: object = {}) =>
        client.callTool({ name, arguments: args })
    const body = (result: any) => JSON.parse(result.content[0].text)
    try {
        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [path.resolve("packages/mcp-server/dist/index.js")],
                env: {
                    ...process.env,
                    DRAWIO_DATA_DIR: dir,
                    PORT: "0",
                    BROWSER: "none",
                },
                stderr: "pipe",
            }),
        )
        await call("start_session")
        expect(
            (await client.listTools()).tools.map((t: any) => t.name),
        ).toEqual(expect.arrayContaining(["inspect_circuit", "edit_circuit"]))
        expect((await call("load_diagram", { xml: saved })).isError).toBeFalsy()
        const before = body(await call("inspect_circuit", { catalog: true }))
        expect(before.devices[0]).toMatchObject({
            id: original,
            label: "U1",
            config: { type: "AND" },
        })
        expect(Object.keys(before.catalog.modules)).toContain(
            "enabled-register",
        )
        const invalid = await call("edit_circuit", {
            operations: [
                {
                    op: "configure",
                    id: original,
                    config: { type: "NOT", inputs: 2 },
                },
            ],
        })
        expect(invalid.isError).toBe(true)
        expect(invalid.content[0].text).toContain("NOT")
        const changed = body(
            await call("edit_circuit", {
                page_id: before.pageId,
                expected_revision: before.revision,
                screenshot: false,
                operations: [
                    {
                        op: "configure",
                        id: original,
                        config: { type: "NAND", inputs: 3 },
                        label: "U_MCP",
                        pins: [{ key: "in2", name: "ENABLE" }],
                    },
                ],
            }),
        )
        expect(changed.changed).toBe(true)
        expect(
            (
                await call("edit_circuit", {
                    expected_revision: before.revision,
                    operations: [
                        { op: "configure", id: original, label: "stale" },
                    ],
                })
            ).isError,
        ).toBe(true)
        const output = path.join(dir, "handoff.drawio")
        expect(
            (await call("export_diagram", { path: output, format: "drawio" }))
                .isError,
        ).toBeFalsy()
        await openDrawioFile(
            page,
            "handoff.drawio",
            await readFile(output, "utf8"),
        )
        await expect
            .poll(async () => (await native(page)).devices[0]?.label)
            .toBe("U_MCP")
        const responses = [
            ["inspect_circuit", {}],
            [
                "edit_circuit",
                {
                    operations: [
                        {
                            op: "insert_module",
                            template: "enabled-register",
                            bits: 1,
                            as: "@reg",
                        },
                        {
                            op: "connect",
                            source: { device: original, pin: "out1" },
                            target: { device: "@reg", pin: "d" },
                            label: "CAPTURE",
                        },
                    ],
                },
            ],
        ] as const
        await modelReply(page, (add) => {
            for (const [n, args] of responses) add(n, args)
        })
        await sendMessage(
            page,
            "检查当前电路，插入带使能寄存器，将 U_MCP 输出接到 D",
        )
        await expect
            .poll(async () => (await native(page)).modules.length)
            .toBe(1)
        await openCircuitPanel(page)
        const base = await native(page)
        expect(base.wires).toHaveLength(7)
        const mod = base.modules[0].id,
            ff = fixtureValue(base.devices.find((d) => d.config.type === "DFF"))
        await page.getByLabel("电路对象", { exact: true }).selectOption(mod)
        await page.getByLabel("模块数据位宽", { exact: true }).fill("8")
        await page.getByRole("button", { name: "应用模块修改" }).click()
        await expect
            .poll(async () => (await native(page)).modules[0]?.bits)
            .toBe(8)
        await page.getByLabel("电路对象", { exact: true }).selectOption(ff.id)
        await page.getByLabel("实例标签", { exact: true }).fill("FF_HAND")
        await page.getByRole("button", { name: "应用器件修改" }).click()
        await expect
            .poll(async () =>
                (await native(page)).devices.some((d) => d.label === "FF_HAND"),
            )
            .toBe(true)
        // Change a real internal wire and a device position before copying the entire group.
        const inner = fixtureValue(
            base.wires.find(
                (w) =>
                    w.target ===
                    fixtureValue(
                        base.pins.find(
                            (p) => p.parent === ff.id && p.key === "clk",
                        ),
                    ).id,
            ),
        )
        await getIframe(page).evaluate(
            (el, { ff, wire }) => {
                const w = (el as HTMLIFrameElement).contentWindow as any,
                    g = w.circuitUi.editor.graph
                g.moveCells([g.model.getCell(ff)], 23, 15)
                g.cellLabelChanged(g.model.getCell(wire), "CLK_HAND")
            },
            { ff: ff.id, wire: inner.id },
        )
        await page.getByLabel("电路对象", { exact: true }).selectOption(mod)
        await page.getByRole("button", { name: "复制选定实例" }).click()
        await expect
            .poll(async () => (await native(page)).modules.length)
            .toBe(2)
        const clone = fixtureValue(
            (await native(page)).modules.find((m) => m.id !== mod),
        )
        await page
            .getByLabel("电路对象", { exact: true })
            .selectOption(clone.id)
        await page.getByLabel("模块数据位宽", { exact: true }).fill("16")
        await page.getByRole("button", { name: "应用模块修改" }).click()
        await expect
            .poll(
                async () =>
                    (await native(page)).modules.find((m) => m.id === clone.id)
                        ?.bits,
            )
            .toBe(16)
        const final = await native(page)
        expect(final.modules.find((m) => m.id === mod)?.bits).toBe(8)
        expect(final.wires.filter((w) => w.label === "CLK_HAND")).toHaveLength(
            2,
        )
        expect(final.wires.every((w) => w.source && w.target)).toBe(true)
        const xml = (await save(page)).toString()
        await openCircuitFile(page, "resumed.drawio", xml)
        await expect
            .poll(async () => (await native(page)).wires)
            .toEqual(final.wires)
        await openCircuitPanel(page)
        await page
            .getByLabel("电路对象", { exact: true })
            .selectOption(original)
        await page.getByLabel("实例标签", { exact: true }).fill("REOPENED")
        await page.getByRole("button", { name: "应用器件修改" }).click()
        await expect
            .poll(
                async () =>
                    (await native(page)).devices.find((d) => d.id === original)
                        ?.label,
            )
            .toBe("REOPENED")
        const svg = await save(page, "svg")
        expect(svg.toString()).toContain("FF_HAND")
        expect(svg.toString()).toContain("CAPTURE")
        const png = await save(page, "png")
        expect(png.subarray(1, 4).toString()).toBe("PNG")
        expect(png.readUInt32BE(16)).toBeGreaterThan(400)
        await writeFile(info.outputPath("circuit.svg"), svg)
        await writeFile(info.outputPath("circuit.png"), png)
    } finally {
        await client.close()
        await rm(dir, { recursive: true, force: true })
    }
})

async function pointOnPin(page: Page, id: string) {
    const iframe = await getIframe(page).boundingBox()
    const p = await getIframe(page).evaluate((el, id) => {
        const graph = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const state = graph.view.getState(graph.model.getCell(id)),
            bounds = state.shape.node.getBoundingClientRect()
        return {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
        }
    }, id)
    return { x: fixtureValue(iframe).x + p.x, y: fixtureValue(iframe).y + p.y }
}
test("mouse connects real pin centers; native flip, rotate, resize, clipboard and undo keep terminals", async ({
    page,
}) => {
    await ready(page)
    await page.getByRole("button", { name: "插入器件", exact: true }).click()
    await expect.poll(async () => (await native(page)).devices.length).toBe(1)
    await page.getByRole("button", { name: "新建其他器件" }).click()
    await page.getByLabel("器件类型", { exact: true }).selectOption("DFF")
    await page.getByLabel("实例标签", { exact: true }).fill("FF")
    await page.getByRole("button", { name: "插入器件", exact: true }).click()
    await expect.poll(async () => (await native(page)).devices.length).toBe(2)
    const data = await native(page),
        [gate, ff] = data.devices
    const from = fixtureValue(
            data.pins.find((p) => p.parent === gate.id && p.key === "out1"),
        ).id,
        to = fixtureValue(
            data.pins.find((p) => p.parent === ff.id && p.key === "d"),
        ).id
    const a = await pointOnPin(page, from),
        b = await pointOnPin(page, to)
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 22 })
    await page.mouse.up()
    await expect
        .poll(async () =>
            (await native(page)).wires.map((w) => [w.source, w.target]),
        )
        .toEqual([[from, to]])
    expect((await native(page)).wires[0].style).toContain("orthogonalEdgeStyle")
    const geometry = await getIframe(page).evaluate(
        (el, { owner, port }) => {
            const win = (el as HTMLIFrameElement).contentWindow as any,
                ui = win.circuitUi,
                g = ui.editor.graph,
                device = g.model.getCell(owner),
                pin = g.model.getCell(port)
            const delta = () => {
                const v = g.view.getState(device),
                    p = g.view.getState(pin)
                return {
                    x: (p.getCenterX() - v.getCenterX()) / g.view.scale,
                    y: (p.getCenterY() - v.getCenterY()) / g.view.scale,
                }
            }
            const initial = delta()
            g.flipCells([device], true)
            const mirror = delta()
            g.rotateCell(device, 90)
            const rotated = delta()
            const box = device.geometry.clone()
            box.width += 40
            box.height += 20
            g.resizeCell(device, box)
            g.moveCells([device], 20, 30)
            const resized = delta()
            return {
                initial,
                mirror,
                rotated,
                resized,
                width: device.geometry.width,
            }
        },
        { owner: gate.id, port: from },
    )
    expect(geometry.initial.x).toBeGreaterThan(25)
    expect(geometry.mirror.x).toBeCloseTo(-geometry.initial.x, 0)
    expect(geometry.rotated.x).toBeCloseTo(0, 0)
    expect(geometry.rotated.y).toBeCloseTo(-geometry.initial.x, 0)
    expect(geometry.resized.y).toBeCloseTo(-geometry.width / 2, 0)
    expect((await native(page)).wires[0]).toMatchObject({
        source: from,
        target: to,
    })
    await page.getByLabel("电路对象", { exact: true }).selectOption(gate.id)
    await page.getByLabel("数据输入数", { exact: true }).selectOption("3")
    await page.getByRole("button", { name: "应用器件修改" }).click()
    await expect
        .poll(async () => (await native(page)).devices[0].config.inputs)
        .toBe(3)
    await getIframe(page).evaluate((el) => {
        const ui = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
        ui.actions.get("undo").funct()
    })
    await expect
        .poll(async () => (await native(page)).devices[0].config.inputs)
        .toBe(2)
    await getIframe(page).evaluate((el) => {
        const ui = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
        ui.actions.get("redo").funct()
    })
    await expect
        .poll(async () => (await native(page)).devices[0].config.inputs)
        .toBe(3)
    await getIframe(page).evaluate((el) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            ui = w.circuitUi,
            g = ui.editor.graph
        g.selectAll()
        w.mxClipboard.copy(g)
        w.mxClipboard.paste(g)
    })
    const copies = await native(page)
    expect(copies.devices).toHaveLength(4)
    expect(copies.wires).toHaveLength(2)
    const cloned = fixtureValue(copies.wires.find((w) => w.source !== from))
    expect(cloned.source).toBeTruthy()
    expect(cloned.target).toBeTruthy()
    expect(cloned.target).not.toBe(to)
    expect(copies.pins.find((p) => p.id === cloned.source)?.key).toBe("out1")
    expect(copies.pins.find((p) => p.id === cloned.target)?.key).toBe("d")
})

test("lays out 96 gates on the selected page with all 88 wires, leaving an unselected device fixed", async ({
    page,
}, info) => {
    await ready(page)
    const operations: object[] = []
    for (let row = 0; row < 8; row++)
        for (let col = 0; col < 12; col++) {
            const key = "@u" + row + "_" + col
            operations.push({
                op: "create",
                as: key,
                showPinNames: true,
                config: { type: col % 2 ? "AND" : "BUF" },
                label: key.slice(1),
                x: 80 + (11 - col) * 150,
                y: 80 + row * 105,
            })
            if (col)
                operations.push({
                    op: "connect",
                    source: {
                        device: "@u" + row + "_" + (col - 1),
                        pin: "out1",
                    },
                    target: { device: key, pin: "in1" },
                })
        }
    operations.push({
        op: "create",
        config: { type: "NOT" },
        label: "OUTSIDE",
        x: 2150,
        y: 600,
    })
    await modelReply(page, (add) => add("edit_circuit", { operations }))
    const start = Date.now()
    await sendMessage(page, "放置八行门并连接各行")
    await expect
        .poll(async () => (await native(page)).devices.length, {
            timeout: 30000,
        })
        .toBe(97)
    const createMs = Date.now() - start
    const before = await native(page)
    expect(before.wires).toHaveLength(88)
    await openCircuitPanel(page)
    const getPositions = () =>
        getIframe(page).evaluate((el) => {
            const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
                .editor.graph
            const digits = Object.values(g.model.cells).filter(
                (c: any) => c.value?.getAttribute?.("chipKind") === "device",
            ) as any[]
            return Object.fromEntries(
                digits.map((c) => [
                    c.value.getAttribute("label"),
                    [c.geometry.x, c.geometry.y],
                ]),
            )
        })
    const positions = await getPositions()
    await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const devices = Object.values(g.model.cells).filter(
            (c: any) =>
                c.value?.getAttribute?.("chipKind") === "device" &&
                c.value.getAttribute("label") !== "OUTSIDE",
        )
        g.setSelectionCells(devices)
    })
    await page.getByText("选区整理", { exact: true }).click()
    const arranged = Date.now()
    await page.getByRole("button", { name: "按信号流排列" }).click()
    await expect
        .poll(
            async () => {
                const p = await getPositions()
                return p.u0_0[0] < p.u0_11[0]
            },
            { timeout: 15000 },
        )
        .toBe(true)
    const layoutMs = Date.now() - arranged
    expect((await getPositions()).OUTSIDE).toEqual(positions.OUTSIDE)
    expect(
        (await native(page)).wires.map((w) => [
            w.id,
            w.source,
            w.target,
            w.label,
        ]),
    ).toEqual(before.wires.map((w) => [w.id, w.source, w.target, w.label]))
    const zooms = await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const pin = Object.values(g.model.cells).find(
            (c: any) => c.value?.getAttribute?.("chipKind") === "pin",
        )
        return [0.75, 1, 1.5].map((scale) => {
            g.zoomTo(scale)
            const state = g.view.getState(pin)
            return {
                scale: g.view.scale,
                text: state.text.node.textContent,
                height: state.text.boundingBox.height,
            }
        })
    })
    for (const zoom of zooms) {
        expect(zoom.text).toBeTruthy()
        expect(zoom.height).toBeGreaterThanOrEqual(7)
    }
    console.log(
        "Circuit benchmark (ms)",
        JSON.stringify({ createMs, layoutMs, devices: 97, wires: 88, zooms }),
    )
    await info.attach("circuit-benchmark", {
        body: JSON.stringify({ createMs, layoutMs, zooms }),
        contentType: "application/json",
    })
})

test("opens the editable registered-sum example, edits its boundary mapping and exports the same symbols", async ({
    page,
}, info) => {
    await page.goto("/en/docs/circuit-workbench")
    const exampleDownload = page.waitForEvent("download")
    await page
        .getByRole("link", { name: "Editable registered-sum example" })
        .click()
    const example = await exampleDownload
    expect(example.suggestedFilename()).toBe("registered-sum.drawio")
    const downloadedPath = info.outputPath(example.suggestedFilename())
    await example.saveAs(downloadedPath)
    const xml = await readFile(downloadedPath, "utf8")
    expect(xml).toBe(
        await readFile("examples/chip/registered-sum.drawio", "utf8"),
    )
    await ready(page)
    await openCircuitFile(page, "registered-sum.drawio", xml)
    await expect.poll(async () => (await native(page)).modules.length).toBe(2)
    const graph = await native(page)
    expect(graph.wires).toHaveLength(13)
    const svg = await save(page, "svg"),
        png = await save(page, "png")
    for (const label of ["Half adder", "Sum register", "SUM", "CARRY", "CLK"])
        expect(svg.toString()).toContain(label)
    const svgSize = await page.evaluate((s) => {
        const el = new DOMParser().parseFromString(
            s,
            "image/svg+xml",
        ).documentElement
        return [
            parseFloat(el.getAttribute("width") ?? ""),
            parseFloat(el.getAttribute("height") ?? ""),
        ]
    }, svg.toString())
    const pngSize = [png.readUInt32BE(16), png.readUInt32BE(20)]
    expect(pngSize[0] / pngSize[1]).toBeCloseTo(svgSize[0] / svgSize[1], 1)
    await writeFile(info.outputPath("registered-sum.png"), png)
    await openCircuitPanel(page)
    const sum = fixtureValue(
            graph.pins.find(
                (p) => p.parent === graph.modules[0].id && p.key === "sum",
            ),
        ),
        carry = fixtureValue(
            graph.pins.find(
                (p) => p.parent === graph.modules[0].id && p.key === "carry",
            ),
        )
    const internal = fixtureValue(graph.wires.find((w) => w.target === sum.id))
    await page.getByText("导线与扇出", { exact: true }).click()
    await page.getByLabel("编辑导线", { exact: true }).selectOption(internal.id)
    await page.getByLabel("目标端口", { exact: true }).selectOption(carry.id)
    await page.getByRole("button", { name: "更新导线" }).click()
    await expect
        .poll(
            async () =>
                (await native(page)).wires.find((w) => w.id === internal.id)
                    ?.target,
        )
        .toBe(carry.id)
    await expect(page.getByText(/连接提示（/)).toBeVisible()
    const cloneId = await getIframe(page).evaluate((el, moduleId) => {
        const w = (el as HTMLIFrameElement).contentWindow as any,
            graph = w.circuitUi.editor.graph
        w.mxClipboard.copy(graph, [graph.model.getCell(moduleId)])
        return w.mxClipboard.paste(graph)[0].id as string
    }, graph.modules[0].id)
    expect(cloneId).not.toBe(graph.modules[0].id)
    const cloned = await native(page)
    const cloneOwners = new Set([
        cloneId,
        ...cloned.devices.filter((d) => d.parent === cloneId).map((d) => d.id),
    ])
    const clonePins = new Set(
        cloned.pins.filter((p) => cloneOwners.has(p.parent)).map((p) => p.id),
    )
    expect(
        cloned.wires.filter(
            (w) => clonePins.has(w.source) && clonePins.has(w.target),
        ),
    ).toHaveLength(6)
    expect(
        cloned.wires.filter(
            (w) => clonePins.has(w.source) !== clonePins.has(w.target),
        ),
    ).toHaveLength(0)
})

test("fan-out and batch width edits use named terminals; an occupied-pin reduction is recoverable", async ({
    page,
}) => {
    await ready(page)
    await modelReply(page, (add) =>
        add("edit_circuit", {
            operations: [
                {
                    op: "create",
                    config: { type: "BUF" },
                    as: "@src",
                    label: "SRC",
                },
                {
                    op: "create",
                    config: { type: "AND", inputs: 3 },
                    as: "@g",
                    label: "G",
                },
                {
                    op: "create",
                    config: { type: "BLOCK" },
                    as: "@b",
                    label: "B",
                },
            ],
        }),
    )
    await sendMessage(page, "放置三个器件")
    await expect.poll(async () => (await native(page)).devices.length).toBe(3)
    await openCircuitPanel(page)
    const data = await native(page),
        [src, gate, block] = data.devices
    const pin = (device: string, key: string) =>
        fixtureValue(
            data.pins.find((p) => p.parent === device && p.key === key),
        ).id
    const target1 = pin(gate.id, "in3"),
        target2 = pin(block.id, "in1")
    await page.getByText("导线与扇出", { exact: true }).click()
    await page
        .getByLabel("起始端口", { exact: true })
        .selectOption(pin(src.id, "out1"))
    await page
        .getByLabel("目标端口（可多选）", { exact: true })
        .selectOption([target1, target2])
    await page.getByLabel("信号名称", { exact: true }).fill("NET")
    await page.getByRole("button", { name: "连接端口", exact: true }).click()
    await expect.poll(async () => (await native(page)).wires.length).toBe(2)
    const wires = (await native(page)).wires,
        occupied = fixtureValue(wires.find((w) => w.target === target1))
    await page.getByLabel("电路对象", { exact: true }).selectOption(gate.id)
    await page.getByLabel("数据输入数", { exact: true }).selectOption("2")
    await page.getByRole("button", { name: "应用器件修改" }).click()
    await expect(
        page.getByTestId("chip-panel").getByRole("alert"),
    ).toContainText(occupied.id)
    expect((await native(page)).wires).toEqual(wires)
    await page.getByLabel("编辑导线", { exact: true }).selectOption(occupied.id)
    await page
        .getByLabel("目标端口", { exact: true })
        .selectOption(pin(gate.id, "in1"))
    await page.getByRole("button", { name: "更新导线" }).click()
    await expect
        .poll(
            async () =>
                (await native(page)).wires.find((w) => w.id === occupied.id)
                    ?.target,
        )
        .toBe(pin(gate.id, "in1"))
    await page.getByRole("button", { name: "应用器件修改" }).click()
    await expect
        .poll(
            async () =>
                (await native(page)).devices.find((d) => d.id === gate.id)
                    ?.config.inputs,
        )
        .toBe(2)
    await getIframe(page).evaluate(
        (el, { ids, edge }) => {
            const w = (el as HTMLIFrameElement).contentWindow as any,
                g = w.circuitUi.editor.graph
            const wire = g.model.getCell(edge),
                geo = wire.geometry.clone()
            geo.points = [new w.mxPoint(180, 170), new w.mxPoint(320, 170)]
            g.model.setGeometry(wire, geo)
            g.setSelectionCells(ids.map((id) => g.model.getCell(id)))
        },
        { ids: [src.id, gate.id, block.id], edge: occupied.id },
    )
    await page.getByLabel("选区数据位宽", { exact: true }).fill("8")
    await page.getByRole("button", { name: "应用到 3 个实例" }).click()
    await expect
        .poll(async () =>
            (await native(page)).devices.map((d) => d.config.bits),
        )
        .toEqual([8, 8, 8])
    const xml = (await save(page)).toString()
    await openCircuitFile(page, "fanout.drawio", xml)
    await expect
        .poll(async () => (await native(page)).wires.map((w) => w.source))
        .toEqual([pin(src.id, "out1"), pin(src.id, "out1")])
    expect(
        await getIframe(page).evaluate((el, id) => {
            const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
                .editor.graph
            return g.model
                .getCell(id)
                .geometry.points.map((p: any) => [p.x, p.y])
        }, occupied.id),
    ).toEqual([
        [180, 170],
        [320, 170],
    ])
    await openCircuitPanel(page)
    if (!(await page.getByLabel("编辑导线", { exact: true }).isVisible()))
        await page.getByText("导线与扇出", { exact: true }).click()
    await page.getByLabel("编辑导线", { exact: true }).selectOption(occupied.id)
    await page.getByRole("button", { name: "恢复自动避障" }).click()
    await expect(page.getByText("已恢复自动避障布线")).toBeVisible()
    await expect
        .poll(
            async () =>
                (await native(page)).wires.find((w) => w.id === occupied.id)
                    ?.style ?? "",
        )
        .toContain("chipAutoPath=")
    expect(await nativeIntersections(page)).toEqual([])
})

test("visual palette, continuous placement, numbering, pin names and native history survive 48 inserts", async ({
    page,
}, info) => {
    await ready(page)
    const palette = page.getByRole("toolbar", { name: "器件图形库" })
    await expect(palette.locator('img[src^="data:image/svg+xml"]')).toHaveCount(
        13,
    )
    await expect(page.getByAltText("当前器件预览")).toBeVisible()
    await palette
        .getByRole("button", { name: "选择 NAND 图形", exact: true })
        .dblclick()
    const count = async () => (await native(page)).devices.length
    await expect.poll(count).toBe(1)
    for (let i = 2; i <= 48; i++) {
        await page
            .getByRole("button", { name: "插入同款器件", exact: true })
            .click()
        await expect(
            page.getByLabel("电路对象", { exact: true }).locator("option"),
        ).toHaveCount(i + 1)
    }
    const d = await native(page)
    expect(d.devices.map((v) => v.label)).toEqual(
        Array.from({ length: 48 }, (_, i) => "NAND" + (i + 1)),
    )
    const geometry = await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const devices = (Object.values(g.model.cells) as any[]).filter(
            (c) => c.value?.getAttribute?.("chipKind") === "device",
        )
        const last = devices.at(-1),
            s = g.view.getState(last),
            r = g.container.getBoundingClientRect(),
            visual = s.shape.node.getBoundingClientRect()
        return {
            rows: new Set(devices.map((d) => d.geometry.y)).size,
            scale: g.view.scale,
            visible:
                visual.x + visual.width > r.x &&
                visual.x < r.right &&
                visual.y + visual.height > r.y &&
                visual.y < r.bottom,
            visiblePinText: last.children.some(
                (p: any) => g.view.getState(p)?.text != null,
            ),
        }
    })
    expect(geometry.rows).toBeGreaterThan(3)
    expect(geometry.scale).toBeGreaterThan(0.59)
    expect(geometry.visible).toBe(true)
    expect(geometry.visiblePinText).toBe(false)
    await page.getByLabel("自动递增编号", { exact: true }).uncheck()
    await page.getByLabel("实例标签", { exact: true }).fill("FIXED")
    await page.getByLabel("显示端口名", { exact: true }).check()
    for (const n of [49, 50]) {
        await page
            .getByRole("button", { name: "插入同款器件", exact: true })
            .click()
        await expect.poll(count).toBe(n)
    }
    expect(
        (await native(page)).devices.filter((d) => d.label === "FIXED"),
    ).toHaveLength(2)
    const f = await getIframe(page).boundingBox()
    await page.getByRole("button", { name: "在画布上放置" }).click()
    const before = await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const r = g.container.getBoundingClientRect()
        const x = r.x + r.width * 0.6,
            y = r.y + r.height * 0.55
        const p = g.getPointForEvent(
            new MouseEvent("click", { clientX: x, clientY: y }),
            false,
        )
        return { x, y, model: [p.x, p.y] }
    })
    await page.mouse.click(
        fixtureValue(f).x + before.x,
        fixtureValue(f).y + before.y,
    )
    await expect.poll(count).toBe(51)
    const last = await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
                .editor.graph,
            ds = (Object.values(g.model.cells) as any[]).filter(
                (c) => c.value?.getAttribute?.("chipKind") === "device",
            )
        const d = ds.at(-1)
        return {
            xy: [d.geometry.x, d.geometry.y],
            names: d.children.some((p: any) => !!g.view.getState(p)?.text),
        }
    })
    expect(Math.abs(last.xy[0] - before.model[0])).toBeLessThanOrEqual(10)
    expect(Math.abs(last.xy[1] - before.model[1])).toBeLessThanOrEqual(10)
    expect(last.names).toBe(true)
    const xml = await save(page)
    await openCircuitFile(page, "continuous-placement.drawio", xml.toString())
    await expect.poll(count).toBe(51)
    await info.attach("continuous-placement", {
        body: JSON.stringify(geometry),
        contentType: "application/json",
    })
})
async function nativeIntersections(page: Page) {
    return getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
                .editor.graph,
            all = Object.values(g.model.cells) as any[]
        g.view.validate()
        const bodies = all.filter(
            (c) =>
                c.value?.getAttribute?.("chipKind") === "device" &&
                c.value?.getAttribute("chipConfig")?.includes('"JUNCTION"') !==
                    true,
        )
        const hits: string[] = []
        for (const w of all.filter((c) => c.edge)) {
            const points = g.view.getState(w)?.absolutePoints ?? []
            for (let i = 1; i < points.length; i++) {
                const a = points[i - 1],
                    b = points[i]
                if (!a || !b) continue
                // draw.io rounds the first and last fixed terminal centers to a CSS pixel.
                const epsilon = i === 1 || i === points.length - 1 ? 0.51 : 0.05
                if (
                    Math.abs(a.x - b.x) > epsilon &&
                    Math.abs(a.y - b.y) > epsilon
                )
                    hits.push(w.id + ":diagonal")
                for (const body of bodies) {
                    const r = g.view.getState(body)
                    if (
                        !r ||
                        (i === 1 && body === w.source?.parent) ||
                        (i === points.length - 1 && body === w.target?.parent)
                    )
                        continue
                    const left = r.x + 1,
                        right = r.x + r.width - 1,
                        top = r.y + 1,
                        bottom = r.y + r.height - 1
                    if (
                        (Math.abs(a.x - b.x) <= epsilon &&
                            a.x > left &&
                            a.x < right &&
                            Math.max(Math.min(a.y, b.y), top) <
                                Math.min(Math.max(a.y, b.y), bottom)) ||
                        (Math.abs(a.y - b.y) <= epsilon &&
                            a.y > top &&
                            a.y < bottom &&
                            Math.max(Math.min(a.x, b.x), left) <
                                Math.min(Math.max(a.x, b.x), right))
                    )
                        hits.push(w.id + ":" + body.value.getAttribute("label"))
                }
            }
        }
        return hits
    })
}
test("all nine native module previews and wires clear bodies; a frame toggles without changing pins", async ({
    page,
}) => {
    await ready(page)
    await page.getByText("插入电路模块", { exact: true }).click()
    for (const [i, t] of [
        "half-adder",
        "full-adder",
        "enabled-register",
        "row-decoder-2to4",
        "column-select-4to1",
        "masked-write-lane",
        "read-pipeline",
        "byte-parity",
        "command-gate",
    ].entries()) {
        await page.getByLabel("模块模板", { exact: true }).selectOption(t)
        await expect(page.getByAltText("模块接线预览")).toBeVisible()
        await page.getByRole("button", { name: "插入可编辑模块" }).click()
        await expect
            .poll(async () => (await native(page)).modules.length)
            .toBe(i + 1)
        expect(await nativeIntersections(page), t).toEqual([])
    }
    const before = await native(page)
    await expect(
        page.getByLabel("显示模块边框", { exact: true }),
    ).not.toBeChecked()
    await page.getByLabel("显示模块边框", { exact: true }).check()
    await page.getByRole("button", { name: "应用模块修改" }).click()
    await expect
        .poll(() =>
            getIframe(page).evaluate((el) => {
                const g = ((el as HTMLIFrameElement).contentWindow as any)
                    .circuitUi.editor.graph
                return (Object.values(g.model.cells) as any[]).filter(
                    (c) => c.value?.getAttribute?.("chipFrame") === "1",
                ).length
            }),
        )
        .toBe(1)
    expect(
        (await native(page)).wires.map((w) => [w.id, w.source, w.target]),
    ).toEqual(before.wires.map((w) => [w.id, w.source, w.target]))
})
test("recommended selection fanout and page layout work, and native moves reroute a blocked wire in the same undo", async ({
    page,
}) => {
    await ready(page)
    await modelReply(page, (add) =>
        add("edit_circuit", {
            operations: [
                {
                    op: "create",
                    as: "@s",
                    config: { type: "BUF" },
                    label: "SRC",
                    x: 40,
                    y: 70,
                },
                {
                    op: "create",
                    as: "@a",
                    config: { type: "BUF" },
                    label: "A",
                    x: 650,
                    y: 70,
                },
                {
                    op: "create",
                    as: "@b",
                    config: { type: "BUF" },
                    label: "B",
                    x: 650,
                    y: 280,
                },
                {
                    op: "create",
                    config: { type: "BLOCK" },
                    label: "BLOCKER",
                    x: 330,
                    y: 380,
                },
            ],
        }),
    )
    await sendMessage(page, "建立四个可测试扇出的器件")
    await expect.poll(async () => (await native(page)).devices.length).toBe(4)
    await openCircuitPanel(page)
    await getIframe(page).evaluate((el) => {
        const g = ((el as HTMLIFrameElement).contentWindow as any).circuitUi
            .editor.graph
        const ds = (Object.values(g.model.cells) as any[]).filter((c) =>
            ["SRC", "A", "B"].includes(c.value?.getAttribute?.("label")),
        )
        g.setSelectionCells(ds)
    })
    await page.getByText("导线与扇出", { exact: true }).click()
    await page.getByRole("button", { name: "从选区推荐端点" }).click()
    await page.getByRole("button", { name: "连接端口", exact: true }).click()
    await expect.poll(async () => (await native(page)).wires.length).toBe(2)
    const w = await native(page),
        sid = fixtureValue(w.devices.find((d) => d.label === "SRC")).id
    expect(
        w.wires.every(
            (edge) => w.pins.find((p) => p.id === edge.source)?.parent === sid,
        ),
    ).toBe(true)
    const move = await getIframe(page).evaluate((el) => {
        const ui = ((el as HTMLIFrameElement).contentWindow as any).circuitUi,
            g = ui.editor.graph
        const c = (Object.values(g.model.cells) as any[]).find(
            (c) => c.value?.getAttribute?.("label") === "BLOCKER",
        )
        const all = () =>
            Object.values(g.model.cells)
                .filter((w: any) => w.edge)
                .map((w: any) => JSON.stringify(w.geometry.points))
        const before = all()
        g.moveCells([c], 0, -310)
        const after = all()
        return { before, after }
    })
    expect(move.after).not.toEqual(move.before)
    expect(await nativeIntersections(page)).toEqual([])
    await getIframe(page).evaluate((el) =>
        ((el as HTMLIFrameElement).contentWindow as any).circuitUi.actions
            .get("undo")
            .funct(),
    )
    await expect
        .poll(() =>
            getIframe(page).evaluate((el) => {
                const g = ((el as HTMLIFrameElement).contentWindow as any)
                    .circuitUi.editor.graph
                g.clearSelection()
                return Object.values(g.model.cells)
                    .filter((w: any) => w.edge)
                    .map((w: any) => JSON.stringify(w.geometry.points))
            }),
        )
        .toEqual(move.before)
    await page.getByText("选区整理", { exact: true }).click()
    await page.getByLabel("整理范围").selectOption("page")
    await page.getByRole("button", { name: "按信号流排列" }).click()
    await expect(page.getByText(/已移动 \d+ 个对象/)).toBeVisible()
    expect(await nativeIntersections(page)).toEqual([])
})

test("an unavailable history database still allows new circuits and file export, then saves when storage recovers", async ({
    page,
}) => {
    await page.addInitScript(() => {
        const win = window as typeof window & {
            storageProbe: { offline: boolean; attempts: number }
        }
        win.storageProbe = { offline: true, attempts: 0 }
        const open = IDBFactory.prototype.open
        IDBFactory.prototype.open = function (name, version) {
            if (name === "next-ai-drawio" && win.storageProbe.offline) {
                win.storageProbe.attempts++
                throw new DOMException("Cannot open database", "UnknownError")
            }
            return version === undefined
                ? open.call(this, name)
                : open.call(this, name, version)
        }
    })
    await ready(page)
    await page.getByRole("button", { name: "插入器件", exact: true }).click()
    const warning = page.getByText(/local database could not be opened/)
    await expect(warning).toBeVisible({ timeout: 10000 })
    const attempts = () =>
        page.evaluate(() => (window as any).storageProbe.attempts)
    const seen = await attempts()
    await page
        .getByRole("button", { name: "插入同款器件", exact: true })
        .click()
    await expect.poll(attempts, { timeout: 10000 }).toBeGreaterThan(seen)
    await expect(page.getByText(/storage is full/i)).toHaveCount(0)
    const exported = await save(page)
    expect(exported.toString()).toContain("AND2")
    await page.evaluate(() => {
        ;(window as any).storageProbe.offline = false
    })
    await page
        .getByRole("button", { name: "插入同款器件", exact: true })
        .click()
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
                    const opened = indexedDB.open("next-ai-drawio")
                    const db = await new Promise<IDBDatabase>(
                        (resolve, reject) => {
                            opened.onsuccess = () => resolve(opened.result)
                            opened.onerror = () => reject(opened.error)
                        },
                    )
                    try {
                        if (!db.objectStoreNames.contains("diagrams"))
                            return false
                        const request = db
                            .transaction("diagrams")
                            .objectStore("diagrams")
                            .getAll()
                        const documents = await new Promise<any[]>(
                            (resolve, reject) => {
                                request.onsuccess = () =>
                                    resolve(request.result)
                                request.onerror = () => reject(request.error)
                            },
                        )
                        return documents.some((d) => d.xml.includes("AND3"))
                    } finally {
                        db.close()
                    }
                }),
            { timeout: 12000 },
        )
        .toBe(true)
    await expect(warning).toHaveCount(0)
})

test("a second user imports a hand-built library and retains its instances and collection", async ({
    page,
    browser,
}) => {
    await ready(page)
    await page.getByLabel("实例标签", { exact: true }).fill("Hand gate")
    await page.getByRole("button", { name: "插入器件", exact: true }).click()
    await expect.poll(async () => (await native(page)).devices.length).toBe(1)
    const [originalGate] = (await native(page)).devices
    await page
        .getByLabel("电路对象", { exact: true })
        .selectOption(originalGate.id)
    const lib = page.getByTestId("circuit-library")
    await lib.locator("summary").first().click()
    await lib.getByLabel("新模块名称").fill("团队逻辑")
    await lib.getByLabel("模块用途").fill("共享的手工与门")
    await lib.getByText("模块标识与版本", { exact: true }).click()
    await lib.getByLabel("模块标识", { exact: true }).fill("team/gate")
    await lib.getByRole("button", { name: "将选区保存为模块" }).click()
    await expect(lib.getByRole("status")).toContainText("已将选区保存到库")
    const download = page.waitForEvent("download")
    await lib.getByRole("button", { name: "导出此模块" }).click()
    const file = await download,
        buffer = await readFile(fixtureValue(await file.path()))
    const module = JSON.parse(buffer.toString()).modules[0]
    expect(module).toMatchObject({ id: "team/gate", name: "团队逻辑" })
    const other = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        viewport: { width: 1600, height: 1000 },
    })
    try {
        const guest = await other.newPage()
        await ready(guest)
        const library = guest.getByTestId("circuit-library")
        await library.locator("summary").first().click()
        await expect(library.getByText(/我的电路库/)).toContainText(
            "0 个模块 · 0 个版本",
        )
        await library.getByLabel("导入电路库文件").setInputFiles({
            name: file.suggestedFilename(),
            mimeType: "application/json",
            buffer,
        })
        await expect(library.getByRole("status")).toContainText("已导入 1")
        await library.getByLabel("库模块位宽").fill("8")
        const insert = library.getByRole("button", { name: "插入库模块" })
        await insert.click()
        await expect
            .poll(async () => (await native(guest)).modules.length)
            .toBe(1)
        await insert.click()
        await expect
            .poll(async () => (await native(guest)).modules.length)
            .toBe(2)
        const snap = await native(guest)
        expect(new Set(snap.modules.map((m) => m.id)).size).toBe(2)
        expect(snap.devices.map((d) => [d.label, d.config.bits])).toEqual([
            [originalGate.label, 8],
            [originalGate.label, 8],
        ])
        const xml = (await save(guest)).toString()
        await guest.reload()
        await ready(guest)
        await expect(
            guest.getByTestId("circuit-library").locator("summary").first(),
        ).toContainText("1 个模块 · 1 个版本")
        await openCircuitFile(guest, "shared.drawio", xml)
        await expect
            .poll(async () => (await native(guest)).modules.length)
            .toBe(2)
    } finally {
        await other.close()
    }
})

test("copilot discovers the installed API, commits a cascade and reads its actual connection on the next turn", async ({
    page,
}) => {
    await ready(page)
    const lib = page.getByTestId("circuit-library")
    await lib.locator("summary").first().click()
    await lib
        .getByLabel("导入电路库文件")
        .setInputFiles(path.resolve("examples/chip/read-stage.chiplib.json"))
    await expect(lib.getByRole("status")).toContainText("已导入 1")
    const calls: string[] = []
    let confirmed = false,
        actualWire = ""
    await page.route("**/api/chat", async (route) => {
        const { messages } = route.request().postDataJSON()
        const last = messages
            .flatMap((m: any) => m.parts)
            .filter(
                (p: any) =>
                    typeof p.output === "string" && p.type.startsWith("tool-"),
            )
            .at(-1)
        let toolName = "",
            input: object = {}
        if (!last) {
            toolName = "get_chip_catalog"
            input = { category: "library" }
        } else if (last.type === "tool-get_chip_catalog") {
            const [entry] = JSON.parse(last.output).entries
            toolName = entry.call.tool
            input = {
                ...entry.call.arguments,
                count: 2,
                bits: 16,
                chain: { output_pin: "q", input_pin: "dq" },
            }
        } else if (last.type === "tool-place_circuit_module") {
            const v = JSON.parse(last.output)
            expect(v.verification).toMatchObject({
                source: "editor",
                ok: true,
                connections: [
                    {
                        from: { pin: "q", bits: 16 },
                        to: { pin: "dq", bits: 16 },
                    },
                ],
            })
            actualWire = v.connections[0]
            toolName = "inspect_circuit"
        } else if (last.type === "tool-inspect_circuit") {
            const v = JSON.parse(last.output)
            confirmed =
                v.wires.some((line: any) => line.id === actualWire) &&
                v.warnings.length === 0
        }
        calls.push(toolName || "answer")
        const id = "library-call-" + calls.length
        const events = toolName
            ? [
                  { type: "start", messageId: id },
                  { type: "tool-input-start", toolCallId: id, toolName },
                  {
                      type: "tool-input-available",
                      toolCallId: id,
                      toolName,
                      input,
                  },
                  { type: "finish" },
              ]
            : [
                  { type: "start", messageId: id },
                  { type: "text-start", id },
                  { type: "text-delta", id, delta: "核对完成" },
                  { type: "text-end", id },
                  { type: "finish" },
              ]
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body: sse(events as any),
        })
    })
    await sendMessage(
        page,
        "用我的电路库串联两个 16 位读数据寄存级，再核对实际导线。",
    )
    await expect.poll(() => confirmed, { timeout: 40000 }).toBe(true)
    expect(calls).toEqual([
        "get_chip_catalog",
        "place_circuit_module",
        "inspect_circuit",
        "answer",
    ])
    expect((await native(page)).wires.some((w) => w.id === actualWire)).toBe(
        true,
    )
})
