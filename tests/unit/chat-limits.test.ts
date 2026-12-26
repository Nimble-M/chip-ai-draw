// @vitest-environment node

import type { UIMessage } from "ai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { textTokens } from "@/lib/chat-compaction"
import { chatFetch, requestHistory } from "@/lib/chat-transport"
import { chunksForDigest, digestLongInput } from "@/lib/long-input"

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})
describe("Copilot resource bounds", () => {
    it("splits unicode without losing a single character", () => {
        const source = "🔋 TSV 阵列\n".repeat(5000)
        const pieces = chunksForDigest(source, 1500)
        expect(pieces.join("")).toBe(source)
        expect(
            pieces.every(
                (s) => textTokens(s) <= 1500 && !/[\uD800-\uDBFF]$/.test(s),
            ),
        ).toBe(true)
    })
    it("preserves tool pairs and full local messages across transport cuts", () => {
        const messages: UIMessage[] = [
            "user",
            "assistant",
            "user",
            "assistant",
        ].map((role, i) => ({
            role: role as "user" | "assistant",
            id: String(i),
            parts: [
                { type: "text", text: i === 1 ? "X".repeat(10000) : "goal" },
            ],
        }))
        const history = requestHistory(messages, 500)
        expect(history.trimmed).toBe(true)
        expect(history.messages.slice(-2)).toEqual(messages.slice(-2))
        expect(JSON.stringify(history)).toContain("goal")
        expect(JSON.stringify(messages).length).toBeGreaterThan(10000)
        expect(requestHistory(messages).messages).toBe(messages)
    })
    it("summarizes all chunks in order and never calls a model for small messages", async () => {
        const calls: string[] = []
        const signal = new AbortController().signal
        const summarize = async (chunk: string) => {
            calls.push(chunk)
            return "part " + calls.length
        }
        expect(await digestLongInput("OK", 6000, summarize, signal)).toBe("OK")
        expect(calls).toEqual([])
        const source = "A" + "1234567890\n".repeat(3700) + "Z"
        const result = await digestLongInput(source, 6000, summarize, signal)
        expect(calls.join("")).toBe(source)
        expect(result).toContain("part 2")
        expect(result.endsWith("Z")).toBe(true)
        await expect(
            digestLongInput("电".repeat(90000), 4000, summarize, signal),
        ).rejects.toThrow(/window/)
        expect(calls.join("")).toBe(source)
    })
    it("stops digest work when cancelled", async () => {
        const ctrl = new AbortController()
        const summarize = vi.fn(async () => {
            ctrl.abort()
            return "one"
        })
        await expect(
            digestLongInput("电".repeat(18000), 7000, summarize, ctrl.signal),
        ).rejects.toMatchObject({ name: "AbortError" })
        expect(summarize).toHaveBeenCalledTimes(1)
    })
    it("detects stalls despite heartbeat comments", async () => {
        vi.useFakeTimers()
        vi.stubGlobal(
            "fetch",
            async (_: unknown, init: RequestInit) =>
                new Response(
                    new ReadableStream({
                        start(c) {
                            c.enqueue(
                                new TextEncoder().encode(": keep-alive\n\n"),
                            )
                            init.signal?.addEventListener("abort", () =>
                                c.error(init.signal?.reason),
                            )
                        },
                    }),
                ),
        )
        const response = await chatFetch("http://localhost", {}, 100)
        const fail = expect(response.text()).rejects.toMatchObject({
            name: "TimeoutError",
        })
        await vi.advanceTimersByTimeAsync(101)
        await fail
    })
    it("preserves the user's abort reason", async () => {
        vi.stubGlobal(
            "fetch",
            async (_: unknown, init: RequestInit) =>
                new Promise((_, reject) =>
                    init.signal?.addEventListener("abort", () =>
                        reject(init.signal?.reason),
                    ),
                ),
        )
        const ctrl = new AbortController()
        const request = chatFetch(
            "http://localhost",
            { signal: ctrl.signal },
            2000,
        )
        ctrl.abort()
        await expect(request).rejects.toMatchObject({ name: "AbortError" })
    })
})
