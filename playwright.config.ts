// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import { defineConfig } from "@playwright/test"

const port = Number(
    process.env.PLAYWRIGHT_TEST_PORT ?? (process.env.CI ? 24249 : 24252),
)
if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid Playwright test port")
const baseURL = "http://127.0.0.1:" + port

export default defineConfig({
    testDir: "./tests/e2e",
    fullyParallel: true,
    timeout: 90_000,
    expect: { timeout: 12_000 },
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: process.env.CI ? 1 : undefined,
    reporter: process.env.CI ? [["list"], ["html"]] : "html",
    webServer: {
        command: process.env.CI
            ? "node node_modules/next/dist/bin/next start -H 127.0.0.1 -p " +
              port
            : "npm run dev -- --hostname 127.0.0.1 --port " + port,
        url: baseURL + "/en",
        reuseExistingServer: !process.env.CI,
        timeout: 120 * 1000,
    },
    use: {
        baseURL,
        trace: "on-first-retry",
    },
    projects: [
        {
            name: "chromium",
            use: { browserName: "chromium" },
        },
    ],
})
