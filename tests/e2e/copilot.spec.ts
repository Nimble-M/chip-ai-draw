import { expect, test } from "@playwright/test"
import { openApp, sendMessage } from "./lib/fixtures"
import { createTextOnlyResponse, sse } from "./lib/helpers"

test("a separate chat can open during a reply, and a draft interrupts safely", async ({
    page,
    context,
}) => {
    test.setTimeout(85000)
    const calls: string[] = []
    let finish: () => void = () => {}
    const waiting = new Promise<void>((resolve) => {
        finish = resolve
    })
    await page.route("**/api/chat", async (route) => {
        const user = route.request().postDataJSON().messages.at(-1)
        calls.push(user.parts[0].text)
        const first = calls.length === 1
        if (first) await waiting
        const answer = first ? "obsolete response" : "second response"
        await route
            .fulfill({
                contentType: "text/event-stream",
                body: sse([
                    { type: "start", messageId: first ? "a" : "b" },
                    { type: "text-start", id: "t" },
                    { type: "text-delta", id: "t", delta: answer },
                    { type: "text-end", id: "t" },
                    { type: "finish", finishReason: "stop" },
                ]),
            })
            .catch(() => {})
    })
    await openApp(page, { path: "/en" })
    await sendMessage(page, "first")
    await expect.poll(() => calls.length).toBe(1)
    const next = context.waitForEvent("page")
    await page.getByTestId("parallel-chat").click()
    const other = await next
    await other.waitForLoadState("domcontentloaded")
    await expect(other.getByTestId("chat-input").first()).toBeEditable()
    await other.close()
    await page.bringToFront()
    const input = page.locator('[data-testid="chat-input"]:visible').first()
    await input.fill("follow-up")
    await page.getByTestId("interrupt-send").click()
    await expect(
        page.getByText("second response", { exact: true }),
    ).toBeVisible({ timeout: 8000 })
    finish()
    await expect(
        page.getByText("obsolete response", { exact: true }),
    ).toHaveCount(0)
    await sendMessage(page, "/compact")
    await expect(input).toHaveValue("")
    await expect(page.getByTestId("switch-chat")).toBeVisible()
    expect(calls).toEqual(["first", "follow-up"])
})
test("English array controls create a twelve-site TSV drawing", async ({
    page,
}) => {
    await openApp(page, { path: "/en" })
    await page.getByTestId("chip-workbench-toggle").click()
    await page.getByRole("button", { name: "TSV array", exact: true }).click()
    await page.getByLabel("Rows", { exact: true }).fill("3")
    await page.getByLabel("Columns", { exact: true }).fill("4")
    await page.getByRole("button", { name: "Create editable array" }).click()
    await expect(page.getByTestId("chip-apply")).toHaveText("Apply changes")
    await expect(page.getByTestId("chip-panel").getByRole("alert")).toHaveCount(
        0,
    )
})

test("chat history switches between saved conversations and restores their drafts", async ({
    page,
}) => {
    await page.route("**/api/chat", (route) =>
        route.fulfill({
            contentType: "text/event-stream",
            body: createTextOnlyResponse("Answer saved"),
        }),
    )
    await openApp(page, { path: "/en" })
    const input = page.locator('[data-testid="chat-input"]:visible').first()
    await sendMessage(page, "First chip design")
    await expect(page.getByText("Answer saved", { exact: true })).toBeVisible()
    await expect
        .poll(() => new URL(page.url()).searchParams.get("session"))
        .not.toBeNull()
    await input.fill("draft from first chat")
    await page.getByTestId("new-chat-button").click()
    await expect(input).toHaveValue("")
    await sendMessage(page, "Second chip design")
    await expect(page.getByText("Answer saved", { exact: true })).toBeVisible()
    await expect
        .poll(() => new URL(page.url()).searchParams.get("session"))
        .not.toBeNull()
    await input.fill("draft from second chat")
    for (const [title, draft] of [
        ["First chip design", "draft from first chat"],
        ["Second chip design", "draft from second chat"],
    ]) {
        await page.getByTestId("switch-chat").click()
        await page
            .getByTestId("session-list")
            .getByText(title, { exact: true })
            .click()
        await expect(input).toHaveValue(draft)
        await expect(
            page.getByTitle("Click to edit").getByText(title, { exact: true }),
        ).toBeVisible()
    }
})

test("editing an active prompt replaces it and ignores the interrupted answer", async ({
    page,
}) => {
    const requests: string[][] = []
    let resume = () => {}
    const gate = new Promise<void>((done) => {
        resume = done
    })
    await page.route("**/api/chat", async (route) => {
        const { messages } = route.request().postDataJSON()
        requests.push(
            messages.flatMap(
                (message: { role: string; parts: { text: string }[] }) =>
                    message.role === "user" ? [message.parts[0].text] : [],
            ),
        )
        const first = requests.length === 1
        if (first) await gate
        await route
            .fulfill({
                contentType: "text/event-stream",
                body: createTextOnlyResponse(
                    first ? "Stale answer" : "Edited answer",
                ),
            })
            .catch(() => {})
    })
    try {
        await openApp(page, { path: "/en" })
        await sendMessage(page, "Original spec")
        await expect.poll(() => requests.length).toBe(1)
        await page
            .getByTitle("Click to edit")
            .getByText("Original spec", { exact: true })
            .click()
        await page.locator("textarea:focus").fill("Updated spec")
        await page
            .getByRole("button", { name: "Stop & resend", exact: true })
            .click()
        await expect(
            page.getByText("Edited answer", { exact: true }),
        ).toBeVisible()
        expect(requests).toEqual([["Original spec"], ["Updated spec"]])
    } finally {
        resume()
    }
    await expect(page.getByText("Stale answer", { exact: true })).toHaveCount(0)
})

test("switching away from an active reply asks first and isolates late output", async ({
    page,
}) => {
    let unblock = () => {}
    const gate = new Promise<void>((resolve) => {
        unblock = resolve
    })
    let count = 0
    await page.route("**/api/chat", async (route) => {
        const first = ++count === 1
        if (!first) await gate
        await route
            .fulfill({
                contentType: "text/event-stream",
                body: createTextOnlyResponse(
                    first ? "Earlier answer" : "Late reply",
                ),
            })
            .catch(() => {})
    })
    try {
        await openApp(page, { path: "/en" })
        await sendMessage(page, "Earlier chat")
        await expect(
            page.getByText("Earlier answer", { exact: true }),
        ).toBeVisible()
        await page.getByTestId("new-chat-button").click()
        await expect(
            page.getByText("Earlier answer", { exact: true }),
        ).toHaveCount(0)
        await sendMessage(page, "Another question")
        await expect.poll(() => count).toBe(2)
        for (const stop of [false, true]) {
            await page.getByTestId("switch-chat").click()
            page.once("dialog", (dialog) =>
                stop ? dialog.accept() : dialog.dismiss(),
            )
            await page
                .getByTestId("session-list")
                .getByText("Earlier chat", { exact: true })
                .click()
            if (!stop)
                await expect(page.getByTestId("parallel-chat")).toBeVisible()
        }
        await expect(
            page.getByText("Earlier answer", { exact: true }),
        ).toBeVisible()
    } finally {
        unblock()
    }
    await expect(page.getByText("Late reply", { exact: true })).toHaveCount(0)
    await expect(
        page.getByText("Another question", { exact: true }),
    ).toHaveCount(0)
})

test("an unsent draft survives closing a tab and can be recovered once", async ({
    context,
    page,
}) => {
    await openApp(page, { path: "/en" })
    const text = "Unsent drawing instructions " + "wire ".repeat(8000)
    await page.getByTestId("chat-input").first().fill(text)
    await expect
        .poll(() =>
            page.evaluate(async () => {
                if (
                    !(await indexedDB.databases()).some(
                        (db) => db.name === "chip-ai-draw-drafts",
                    )
                )
                    return 0
                return new Promise<number>((resolve, reject) => {
                    const db = indexedDB.open("chip-ai-draw-drafts")
                    db.onerror = () => reject(db.error)
                    db.onsuccess = () => {
                        const req = db.result
                            .transaction("drafts")
                            .objectStore("drafts")
                            .getAll()
                        req.onsuccess = () =>
                            resolve(req.result[0]?.text.length ?? 0)
                        req.onerror = () => reject(req.error)
                        db.result.close()
                    }
                })
            }),
        )
        .toBe(text.length)
    await page.close()
    const tab = await context.newPage()
    await openApp(tab, { path: "/en" })
    await tab
        .getByRole("button", { name: "Chat history", exact: true })
        .first()
        .click()
    await tab.getByTestId("recover-draft").click()
    const editor = tab.getByTestId("chat-input").first()
    await expect(editor).toHaveValue(text)
    await editor.fill("")
    await tab.reload()
    await expect(editor).toHaveValue("")
    await tab
        .getByRole("button", { name: "Chat history", exact: true })
        .first()
        .click()
    await expect(tab.getByTestId("session-list")).toBeVisible()
    await expect(tab.getByTestId("recover-draft")).toHaveCount(0)
})
