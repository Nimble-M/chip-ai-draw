import { readFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"
import { fixtureValue } from "../fixture-value"
import { openApp, openDrawioFile, sendMessage } from "./lib/fixtures"
import { createTextOnlyResponse, sse } from "./lib/helpers"

const pageXml = (
    id: string,
    label: string,
    layer = '<mxCell id="1" parent="0"/>',
) =>
    '<diagram id="' +
    id +
    '" name="' +
    label +
    '"><mxGraphModel><root><mxCell id="0"/>' +
    layer +
    '<mxCell id="example" vertex="1" parent="1" value="' +
    label +
    '"><mxGeometry x="60" y="60" width="120" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram>'
const documentXml =
    "<mxfile>" +
    pageXml("a", "Control") +
    pageXml("b", "HBM", '<mxCell id="1" parent="0" visible="0"/>') +
    "</mxfile>"

async function ready(page: Page) {
    await openApp(page, { path: "/en" })
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0)
}

async function saveDrawing(page: Page) {
    // Restoring a saved chat can finish before draw.io accepts export commands.
    await expect(page.getByTestId("canvas-loading")).toHaveCount(0, {
        timeout: 60000,
    })
    await page.evaluate(() =>
        Reflect.deleteProperty(window, "showSaveFilePicker"),
    )
    await page.getByTestId("file-menu").click()
    const downloaded = page.waitForEvent("download")
    await page.getByRole("button", { name: /Save \.drawio/ }).click()
    const file = await downloaded
    return readFile(fixtureValue(await file.path()), "utf8")
}

test("file menu, scoped chip tool and isolated chats share the latest drawing", async ({
    page,
    context,
}) => {
    const requests: any[] = []
    await page.route("**/api/chat", async (route) => {
        const request = route.request().postDataJSON()
        requests.push(request)
        const body =
            requests.length === 1
                ? sse([
                      { type: "start", messageId: "create" },
                      {
                          type: "tool-input-start",
                          toolCallId: "create-tsv",
                          toolName: "create_chip_array",
                      },
                      {
                          type: "tool-input-available",
                          toolCallId: "create-tsv",
                          toolName: "create_chip_array",
                          input: {
                              preset: "tsv",
                              parameters: {
                                  rows: 2,
                                  columns: 2,
                                  label: "Visible TSV",
                              },
                          },
                      },
                      { type: "finish" },
                  ])
                : createTextOnlyResponse("I have added the shapes.")
        await route.fulfill({ contentType: "text/event-stream", body })
    })
    await ready(page)
    await openDrawioFile(page, "hbm-stack.drawio", documentXml)
    await expect(page.getByTestId("diagram-title")).toHaveText("hbm-stack")
    await page.getByTestId("ai-target-page").selectOption("b")
    await sendMessage(page, "Create a TSV array on this page.")
    const canvas = page.frameLocator("iframe")
    await expect(canvas.getByText("Visible TSV", { exact: true })).toBeVisible()
    await expect
        .poll(() => new URL(page.url()).searchParams.get("session"))
        .not.toBeNull()
    const firstChat = fixtureValue(
        new URL(page.url()).searchParams.get("session"),
    )
    expect(requests[0].pageName).toBe("HBM")
    const full = await saveDrawing(page)
    expect(full).toContain('id="a"')
    expect(full).toContain('id="b"')
    expect(full).toContain('chipKind="array"')
    expect(full).toContain('parent="chip-layer-1"')

    await page.getByTestId("ai-menu").click()
    await page.getByTestId("new-chat-on-diagram").click()
    await expect(
        page.getByText("Create a TSV array on this page.", { exact: true }),
    ).toHaveCount(0)
    await expect(canvas.getByText("Visible TSV", { exact: true })).toBeVisible()
    await sendMessage(page, "Add another array.")
    await expect(
        page.getByText(
            "The assistant returned text without changing the diagram.",
        ),
    ).toBeVisible()
    expect(
        requests[1].messages.filter((m: any) => m.role === "user"),
    ).toHaveLength(1)
    expect(requests[1].xml).toContain("Visible TSV")
    await expect
        .poll(() => new URL(page.url()).searchParams.get("session"))
        .not.toBeNull()
    const secondChat = new URL(page.url()).searchParams.get("session")
    expect(secondChat).not.toBe(firstChat)

    await page.getByTestId("file-menu").click()
    await page.getByRole("button", { name: /^New diagram/ }).click()
    await expect(page.getByTestId("diagram-title")).toHaveText(
        "Untitled diagram",
    )
    await expect(canvas.getByText("Visible TSV", { exact: true })).toHaveCount(
        0,
    )
    await page.getByTestId("file-menu").click()
    await page.getByRole("button", { name: "hbm-stack", exact: true }).click()
    await expect(
        page
            .getByTitle("Click to edit")
            .getByText("Add another array.", { exact: true }),
    ).toBeVisible()
    await page.goto("/en?session=" + firstChat)
    await expect(page.getByTestId("ai-target-page")).toHaveValue("b")
    await expect(canvas.getByText("Visible TSV", { exact: true })).toBeVisible()

    await page.getByTestId("file-menu").click()
    const opened = context.waitForEvent("page")
    await page.getByRole("button", { name: /^New window/ }).click()
    const newPage = await opened
    await expect(newPage.getByTestId("diagram-title")).toHaveText(
        "Untitled diagram",
    )
})

test("version 2 session data can be reopened as a shared drawing", async ({
    page,
}) => {
    await page.route("**/workspace-test-origin", (route) =>
        route.fulfill({ body: "seed" }),
    )
    await page.goto("/workspace-test-origin")
    await page.evaluate(async (xml) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open("next-ai-drawio", 2)
            req.onupgradeneeded = () => {
                req.result
                    .createObjectStore("sessions", { keyPath: "id" })
                    .createIndex("by-updated", "updatedAt")
            }
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
        })
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("sessions", "readwrite")
            tx.objectStore("sessions").put({
                id: "legacy",
                title: "Legacy file",
                createdAt: 1,
                updatedAt: 2,
                diagramXml: xml,
                xmlSnapshots: [],
                messages: [
                    {
                        id: "old",
                        role: "user",
                        parts: [{ type: "text", text: "Original prompt" }],
                    },
                ],
            })
            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error)
        })
        db.close()
    }, documentXml)
    await page.goto("/en?session=legacy")
    await expect(page.getByTestId("diagram-title")).toHaveText("Legacy file")
    await expect(
        page.getByText("Original prompt", { exact: true }),
    ).toBeVisible()
    await page.getByTestId("new-chat-button").click()
    await expect(
        page.getByText("Original prompt", { exact: true }),
    ).toHaveCount(0)
    const xml = await saveDrawing(page)
    expect(xml).toContain('name="Control"')
    expect(xml).toContain('name="HBM"')
})

test("Ctrl+S retains the selected file and exports use its actual name", async ({
    playwright,
    baseURL,
}) => {
    const context = await playwright.chromium.launchPersistentContext("", {
        baseURL,
    })
    try {
        const page = context.pages()[0]
        await ready(page)
        await openDrawioFile(page, "original.drawio", documentXml)
        await expect(page.getByTestId("diagram-title")).toHaveText("original")
        const filename = "控制器.rev2.drawio"
        let pickCount = 0
        await page.exposeFunction("recordFilePicker", () => ++pickCount)
        await page.evaluate((name) => {
            Object.defineProperty(window, "showSaveFilePicker", {
                configurable: true,
                value: async () => {
                    await (window as any).recordFilePicker()
                    const dir = await navigator.storage.getDirectory()
                    return dir.getFileHandle(name, { create: true })
                },
            })
        }, filename)
        async function contents() {
            return page
                .evaluate(async (name) => {
                    const dir = await navigator.storage.getDirectory()
                    const handle = await dir.getFileHandle(name)
                    return (await handle.getFile()).text()
                }, filename)
                .catch((error) => String(error))
        }
        await page.keyboard.press("Control+s")
        await expect.poll(contents).toContain('id="b"')
        await expect
            .poll(() => new URL(page.url()).searchParams.get("session"))
            .not.toBeNull()
        await page.addInitScript(() => {
            // A restored file already has a writable handle.
            Object.defineProperty(window, "showSaveFilePicker", {
                value: async () => {
                    await (window as any).recordFilePicker()
                    throw new DOMException("Unexpected picker", "AbortError")
                },
            })
        })
        await page.reload()
        await expect(page.getByTestId("diagram-title")).toHaveText("original")
        await expect(page.getByTestId("canvas-loading")).toHaveCount(0)
        // Replace the contents on disk to prove the restored document writes to its original handle.
        await page.evaluate(async (name) => {
            const handle = await (
                await navigator.storage.getDirectory()
            ).getFileHandle(name)
            const stream = await handle.createWritable()
            await stream.write("old contents")
            await stream.close()
        }, filename)
        await page.keyboard.press("Control+s")
        await expect.poll(contents).toContain('id="a"')
        expect(pickCount).toBe(1)
        for (const format of ["PNG", "SVG"]) {
            await page.keyboard.press("Control+Shift+s")
            const dialog = page.getByRole("dialog")
            await dialog
                .getByRole("radio", { name: new RegExp("^" + format) })
                .first()
                .click()
            await expect(dialog.getByRole("textbox")).toHaveValue("控制器.rev2")
            const download = page.waitForEvent("download")
            await dialog
                .getByRole("button", { name: "Export", exact: true })
                .click()
            expect((await download).suggestedFilename()).toBe(
                "控制器.rev2." + format.toLowerCase(),
            )
        }
    } finally {
        await context.close()
    }
})
