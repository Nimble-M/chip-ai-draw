import type { ModelMessage } from "ai"
import { describe, expect, it } from "vitest"
import { compactChatContext } from "@/lib/chat-compaction"

describe("compacting model context", () => {
    const first: ModelMessage = {
        role: "user",
        content: "Use blue for control and keep banks numbered.",
    }
    const recent: ModelMessage = { role: "user", content: "Add a TSV array." }
    const call: ModelMessage = {
        role: "assistant",
        content: [
            {
                type: "tool-call",
                toolCallId: "t",
                toolName: "inspect_chip_diagram",
                input: {},
            },
        ],
    }
    const output: ModelMessage = {
        role: "tool",
        content: [
            {
                type: "tool-result",
                toolCallId: "t",
                toolName: "inspect_chip_diagram",
                output: { type: "text", value: "chip-array-1" },
            },
        ],
    }

    it("drops old diagram payloads while keeping a complete current tool turn", () => {
        const messages: ModelMessage[] = [
            first,
            { role: "assistant", content: "x".repeat(48_000) },
            recent,
            call,
            output,
        ]
        const result = compactChatContext(messages, {
            window: 16_000,
            outputTokens: 4096,
            system: "Draw",
        })
        expect(result.messages).toEqual([recent, call, output])
        expect(result.summary).toContain("keep banks numbered")
        expect(result.summary.length).toBeLessThan(800)
        expect(messages).toHaveLength(5)
    })

    it("compacts on demand and leaves a short conversation alone automatically", () => {
        const messages = [first, recent, call, output]
        const options = { window: 32_000, outputTokens: 4096, system: "Draw" }
        expect(compactChatContext(messages, options)).toEqual({
            messages,
            summary: "",
        })
        expect(
            compactChatContext(messages, { ...options, force: true }).messages,
        ).toEqual([recent, call, output])
    })
})
