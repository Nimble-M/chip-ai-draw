import { PassThrough } from "node:stream"
import { setImmediate } from "node:timers/promises"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createExclusive } from "../src/exclusive.ts"
import { StdioServer } from "../src/stdio.ts"

const request = (
    method: string,
    params: object = {},
    id: number | string = 1,
) => ({ jsonrpc: "2.0", id, method, params })
const init = request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
})
const createServer = () =>
    new StdioServer({ name: "example", version: "1" }, "instructions")

describe("MCP over stdio", () => {
    it("negotiates supported revisions and rejects calls before initialization", async () => {
        const server = createServer()
        expect(await server.handle(request("tools/list"))).toMatchObject({
            error: { code: -32002 },
        })
        expect(
            await server.handle({
                ...init,
                params: { ...init.params, protocolVersion: "2024-11-05" },
            }),
        ).toMatchObject({ result: { protocolVersion: "2024-11-05" } })
        expect(await server.handle(request("unknown"))).toMatchObject({
            error: { code: -32601 },
        })
        expect(
            await server.handle({
                jsonrpc: "2.0",
                method: "notifications/initialized",
            }),
        ).toBeUndefined()
        expect(await server.handle(request("ping", {}, 0))).toEqual({
            jsonrpc: "2.0",
            id: 0,
            result: {},
        })
    })
    it("checks tool inputs and never invokes unknown tools", async () => {
        const server = createServer()
        const handler = vi.fn(() => ({ content: [] }))
        server.registerTool(
            "draw",
            { inputSchema: { name: z.string() } },
            handler,
        )
        await server.handle(init)
        expect(
            await server.handle(
                request("tools/call", {
                    name: "draw",
                    arguments: { name: false },
                }),
            ),
        ).toMatchObject({ result: { isError: true } })
        expect(
            await server.handle(request("tools/call", { name: "constructor" })),
        ).toMatchObject({ error: { code: -32602 } })
        expect(handler).not.toHaveBeenCalled()
        await server.handle(
            request("tools/call", { name: "draw", arguments: { name: "ok" } }),
        )
        expect(handler).toHaveBeenCalledOnce()
    })
    it("skips a cancelled write waiting behind another write", async () => {
        const server = createServer()
        const writes: string[] = []
        const gate = Promise.withResolvers<void>()
        server.registerTool(
            "draw",
            { inputSchema: { name: z.string() } },
            createExclusive()(async ({ name }: { name: string }) => {
                writes.push(name)
                await gate.promise
                return { content: [] }
            }),
        )
        await server.handle(init)
        const call = (name: string) =>
            server.handle(
                request(
                    "tools/call",
                    { name: "draw", arguments: { name } },
                    name,
                ),
            )
        const a = call("a")
        const b = call("b")
        expect(await call("b")).toMatchObject({ error: { code: -32600 } })
        await server.handle({
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId: "b" },
        })
        gate.resolve()
        expect(await a).toMatchObject({ id: "a", result: { content: [] } })
        expect(await b).toBeUndefined()
        await call("c")
        expect(writes).toEqual(["a", "c"])
    })
    it("recovers after invalid or oversized frames and handles split UTF-8", async () => {
        const input = new PassThrough(),
            output = new PassThrough()
        const server = createServer()
        let result = ""
        output.on("data", (part) => {
            result += part.toString()
        })
        server.listen(input, output, 256)
        input.write("broken\n" + "x".repeat(220))
        input.write("x".repeat(64) + "\n")
        const text = Buffer.from(
            JSON.stringify(request("ping", {}, "图纸")) + "\r\n",
        )
        for (const byte of text) input.write(Buffer.from([byte]))
        await setImmediate()
        input.end()
        const frames = result
            .trim()
            .split("\n")
            .map((s) => JSON.parse(s))
        expect(frames).toMatchObject([
            { error: { code: -32700 } },
            { error: { code: -32600 } },
            { id: "图纸", result: {} },
        ])
    })
})
