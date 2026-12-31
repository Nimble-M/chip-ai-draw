import type { Readable, Writable } from "node:stream"
import { z } from "zod"

// The local endpoint implements the MCP stdio methods used by Chip AI Draw.
// Keep session state and request IDs scoped to one client connection.
const versions = [
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
    "2024-10-07",
]
type RequestId = number | string
type Params = Record<string, unknown>
export type ToolAnnotations = {
    title?: string
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
}
export type CallToolResult = {
    content: (
        | { type: "text"; text: string }
        | { type: "image"; data: string; mimeType: string }
    )[]
    isError?: boolean
    structuredContent?: unknown
}
export type ToolCallback<S extends z.ZodRawShape> = (
    input: z.output<z.ZodObject<S>>,
    context: { signal: AbortSignal },
) => CallToolResult | Promise<CallToolResult>
type Tool = {
    info: Params
    call: (input: Params, signal: AbortSignal) => Promise<CallToolResult>
}

function record(value: unknown): value is Params {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}
function validId(value: unknown): value is RequestId {
    return (
        typeof value === "string" ||
        (typeof value === "number" && Number.isSafeInteger(value))
    )
}
function failure(id: RequestId | null, code: number, message: string) {
    return { jsonrpc: "2.0", id, error: { code, message } }
}

export class StdioServer {
    private readonly tools = new Map<string, Tool>()
    private readonly prompts = new Map<
        string,
        { description: string; get: () => unknown }
    >()
    private readonly active = new Map<RequestId, AbortController>()
    private initialized = false

    constructor(
        private readonly serverInfo: { name: string; version: string },
        private readonly instructions: string,
    ) {}

    registerTool<S extends z.ZodRawShape>(
        name: string,
        config: {
            inputSchema: S
            title?: string
            description?: string
            annotations?: ToolAnnotations
        },
        handler: ToolCallback<S>,
    ) {
        if (this.tools.has(name)) throw new Error("Duplicate tool " + name)
        const schema = z.object(config.inputSchema)
        const inputSchema = z.toJSONSchema(schema, {
            target: "draft-7",
            io: "input",
        })
        this.tools.set(name, {
            info: {
                name,
                ...config,
                inputSchema,
                execution: { taskSupport: "forbidden" },
            },
            async call(args, signal) {
                const result = schema.safeParse(args)
                if (!result.success) {
                    const issue = result.error.issues[0]
                    const field = issue?.path.join(".") || "arguments"
                    return {
                        isError: true,
                        content: [
                            {
                                type: "text",
                                text:
                                    "Invalid " +
                                    field +
                                    ": " +
                                    (issue?.message ||
                                        "invalid tool arguments"),
                            },
                        ],
                    }
                }
                return handler(result.data, { signal })
            },
        })
    }

    registerPrompt(
        name: string,
        config: { description: string },
        get: () => unknown,
    ) {
        this.prompts.set(name, { ...config, get })
    }

    async handle(value: unknown) {
        if (
            !record(value) ||
            value.jsonrpc !== "2.0" ||
            typeof value.method !== "string"
        )
            return failure(null, -32600, "Invalid request")
        const { id, method, params = {} } = value
        if (id === undefined) {
            if (
                method === "notifications/cancelled" &&
                record(params) &&
                validId(params.requestId)
            )
                this.active.get(params.requestId)?.abort()
            return
        }
        if (!validId(id) || this.active.has(id))
            return failure(null, -32600, "Invalid or duplicate request id")
        if (!record(params)) return failure(id, -32602, "Invalid params")
        const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result })
        if (method === "ping") return reply({})
        if (method === "initialize") {
            if (this.initialized)
                return failure(id, -32600, "Already initialized")
            const version = params.protocolVersion
            if (
                typeof version !== "string" ||
                !record(params.clientInfo) ||
                !record(params.capabilities)
            )
                return failure(id, -32602, "Invalid initialization")
            this.initialized = true
            return reply({
                protocolVersion: versions.includes(version)
                    ? version
                    : versions[0],
                capabilities: { tools: {}, prompts: {} },
                serverInfo: this.serverInfo,
                instructions: this.instructions,
            })
        }
        if (!this.initialized)
            return failure(id, -32002, "Initialize the server first")
        switch (method) {
            case "tools/list":
                return reply({
                    tools: Array.from(this.tools.values(), (tool) => tool.info),
                })
            case "prompts/list":
                return reply({
                    prompts: Array.from(this.prompts, ([name, p]) => ({
                        name,
                        description: p.description,
                    })),
                })
            case "prompts/get": {
                const prompt =
                    typeof params.name === "string" &&
                    this.prompts.get(params.name)
                if (!prompt) return failure(id, -32602, "Unknown prompt")
                return reply(prompt.get())
            }
            case "tools/call": {
                const tool =
                    typeof params.name === "string" &&
                    this.tools.get(params.name)
                if (!tool) return failure(id, -32602, "Unknown tool")
                const args =
                    params.arguments === undefined ? {} : params.arguments
                if (!record(args))
                    return failure(id, -32602, "Invalid arguments")
                if (this.active.size >= 128)
                    return failure(id, -32000, "Too many requests in progress")
                const controller = new AbortController()
                this.active.set(id, controller)
                try {
                    const result = await tool.call(args, controller.signal)
                    if (!controller.signal.aborted) return reply(result)
                } catch {
                    if (!controller.signal.aborted)
                        return failure(id, -32603, "Tool execution failed")
                } finally {
                    this.active.delete(id)
                }
                return
            }
            default:
                return failure(id, -32601, "Method not found")
        }
    }

    // One UTF-8 JSON frame per line. Accumulate bytes rather than partial
    // strings so multi-byte text survives splits and memory stays bounded.
    listen(input: Readable, output: Writable, maxBytes = 64 * 1024 * 1024) {
        const send = (message: unknown) => {
            if (message === undefined || output.destroyed) return
            if (!output.write(JSON.stringify(message) + "\n")) input.pause()
        }
        output.on("drain", () => input.resume())
        let chunks: Buffer[] = []
        let size = 0
        const dispatch = (line: Buffer) => {
            let value: unknown
            try {
                value = JSON.parse(line.toString("utf8"))
            } catch {
                send(failure(null, -32700, "Parse error"))
                return
            }
            void this.handle(value)
                .then(send)
                .catch(() =>
                    send(
                        failure(
                            record(value) && validId(value.id)
                                ? value.id
                                : null,
                            -32603,
                            "Internal error",
                        ),
                    ),
                )
        }
        input.on("data", (chunk: Buffer | string) => {
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk
            let offset = 0
            while (offset < buf.length) {
                const end = buf.indexOf(10, offset)
                const part = buf.subarray(offset, end === -1 ? buf.length : end)
                size += part.length
                if (size <= maxBytes && part.length) chunks.push(part)
                if (end === -1) break
                if (size > maxBytes)
                    send(failure(null, -32600, "Request too large"))
                else if (size) dispatch(Buffer.concat(chunks, size))
                chunks = []
                size = 0
                offset = end + 1
            }
        })
        input.once("end", () => {
            for (const controller of this.active.values()) controller.abort()
        })
    }
}
