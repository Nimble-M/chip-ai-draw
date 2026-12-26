// @vitest-environment node
import http from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import { waitForLocalServer } from "@/electron/main/server-readiness"

const servers: http.Server[] = []
async function serve(handler: http.RequestListener) {
    const server = http.createServer(handler)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("No port")
    return `http://127.0.0.1:${address.port}`
}
afterEach(async () => {
    await Promise.all(
        servers.splice(0).map(
            (server) =>
                new Promise<void>((resolve) => {
                    server.closeAllConnections()
                    server.close(() => resolve())
                }),
        ),
    )
})

describe("desktop readiness", () => {
    it("accepts a local locale redirect without following it", async () => {
        const url = await serve((_req, res) => {
            res.writeHead(307, { Location: "https://invalid.example/" })
            res.end()
        })
        await expect(
            waitForLocalServer(url, { timeoutMs: 500 }),
        ).resolves.toBeUndefined()
    })
    it("waits through startup errors until the server responds", async () => {
        let count = 0
        const url = await serve((_req, res) => {
            res.statusCode = ++count < 3 ? 503 : 200
            res.end()
        })
        await waitForLocalServer(url, { timeoutMs: 1000, intervalMs: 5 })
        expect(count).toBe(3)
    })
    it("bounds a probe whose connection never sends a response", async () => {
        const url = await serve(() => {})
        const before = Date.now()
        await expect(
            waitForLocalServer(url, {
                timeoutMs: 120,
                probeTimeoutMs: 30,
                intervalMs: 5,
            }),
        ).rejects.toThrow("未就绪")
        expect(Date.now() - before).toBeLessThan(1000)
    })
    it("reports the real child exit reason during an in-flight probe", async () => {
        const url = await serve(() => {})
        const controller = new AbortController()
        setTimeout(
            () => controller.abort(new Error("service exited: missing module")),
            20,
        )
        await expect(
            waitForLocalServer(url, {
                timeoutMs: 3000,
                signal: controller.signal,
            }),
        ).rejects.toThrow("service exited: missing module")
    })
})
