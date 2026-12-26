// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import type { Page } from "@playwright/test"
import { SINGLE_BOX_XML } from "./fixtures/diagrams"
import {
    expect,
    getChatInput,
    getSendButton,
    openApp,
    openSettingsTab,
    sendMessage,
    sleep,
    test,
    waitForComplete,
} from "./lib/fixtures"
import { createMockSSEResponse } from "./lib/helpers"

/** Pick a language in the settings, then close them (they stay open while
 * the page mounts anew in the new language) */
async function pickLanguage(page: Page, name: string) {
    await openSettingsTab(page, "general")
    await page.locator("#language-select").click()
    await page.getByRole("option", { name, exact: true }).click()
    await expect(page.getByRole("listbox")).toHaveCount(0)
    await expect(async () => {
        await page.keyboard.press("Escape")
        await expect(page.getByRole("dialog")).toHaveCount(0, {
            timeout: 500,
        })
    }).toPass({ timeout: 10000 })
}

test.describe("Language Switching", () => {
    test("language persists on the next visit", async ({ page }) => {
        await openApp(page)

        await test.step("switch to Japanese", async () => {
            await pickLanguage(page, "日本語")
            await sleep(500)
        })

        await test.step("verify Japanese before leaving", async () => {
            await expect(getSendButton(page, "送信")).toBeVisible({
                timeout: 10000,
            })
        })

        await test.step("open /en and verify Japanese persists", async () => {
            await page.goto("/en", { waitUntil: "networkidle" })
            await expect(page).toHaveURL(/\/ja(\?|$)/, { timeout: 10000 })
            await expect(getSendButton(page, "送信")).toBeVisible({
                timeout: 10000,
            })
        })
    })

    test("Japanese locale URL works", async ({ page }) => {
        await openApp(page, { path: "/ja" })

        await expect(getSendButton(page, "送信")).toBeVisible({
            timeout: 10000,
        })
    })

    test("Chinese locale URL works", async ({ page }) => {
        await openApp(page, { path: "/zh" })

        await expect(getSendButton(page, "发送")).toBeVisible({
            timeout: 10000,
        })
    })

    test("a stale offer to switch without saving does nothing after a new turn starts", async ({
        page,
    }) => {
        await page.route("**/api/chat", (route) =>
            route.fulfill({
                status: 200,
                contentType: "text/event-stream",
                body: createMockSSEResponse(SINGLE_BOX_XML, "Drew the box."),
            }),
        )
        await openApp(page)
        await sendMessage(page, "Draw a box")
        await waitForComplete(page)
        // Storage is full: switching the language offers to go on unsaved
        await page.evaluate(() => {
            IDBObjectStore.prototype.put = () => {
                throw new DOMException("Storage is full", "QuotaExceededError")
            }
        })
        await pickLanguage(page, "日本語")
        const offer = page.getByRole("button", {
            name: "Continue without saving",
        })
        await expect(offer).toBeVisible({ timeout: 5000 })
        const stale = await offer.elementHandle()
        await sendMessage(page, "Make it red")
        // The offer is from before the turn and cannot authorize leaving it.
        await stale?.evaluate((button) => (button as HTMLButtonElement).click())
        await expect(
            page.getByText("Make it red", { exact: true }),
        ).toBeVisible()
        await expect(page).toHaveURL(/\/en(\?|$)/)
    })
})
