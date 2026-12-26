import { describe, expect, it } from "vitest"
import type { z } from "zod"
import { chipPlacementTools } from "@/lib/chat-tools"
import { chipChatProfile } from "@/lib/chip-chat-profile"

describe("copilot native tool routing", () => {
    const prompt = "在电路库插入两个16位寄存级并核对实际导线"
    it("requires an explicit width on the placement tool for this turn only", () => {
        const profile = chipChatProfile(prompt)
        expect(profile?.width).toBe(16)
        const schema = chipPlacementTools(profile?.width).place_circuit_module
            .inputSchema as z.ZodObject
        expect(schema.safeParse({ module_id: "team/register" }).success).toBe(
            false,
        )
        expect(
            (
                chipPlacementTools().place_circuit_module
                    .inputSchema as z.ZodObject
            ).safeParse({
                module_id: "team/register",
            }).success,
        ).toBe(true)
        expect(
            chipChatProfile("将8位寄存器连接到16位器件")?.width,
        ).toBeUndefined()
        expect(chipChatProfile("draw a flowchart")).toBeUndefined()
    })
    it("exposes the linear connection contract for an explicit cascade and keeps branch tools for a tap", () => {
        const linear = chipChatProfile(
            "在电路库中画三级 16 位写回流水线，每一级接到下一级",
        )
        const branch = chipChatProfile("在电路库中用三级串联，再添加一条旁路")
        expect(linear?.straightCascade).toBe(true)
        expect(branch?.straightCascade).toBe(false)
        const schema = chipPlacementTools(
            linear?.width,
            linear?.straightCascade,
        ).place_circuit_module.inputSchema as z.ZodObject
        expect(schema.shape).not.toHaveProperty("data_paths")
        expect(schema.shape).not.toHaveProperty("expected_revision")
        expect(
            chipChatProfile("核对修订号后把电路库模块串联")?.straightCascade,
        ).toBe(false)
        expect(
            schema.safeParse({ module_id: "team/write", bits: 16, count: 3 })
                .success,
        ).toBe(false)
        expect(
            schema.safeParse({
                module_id: "team/write",
                bits: 16,
                count: 3,
                chain: { output_pin: "rd_data", input_pin: "wr_data" },
            }).success,
        ).toBe(true)
    })
    it("requests a readback after an explicitly requested check, then lets the model report or continue", () => {
        const part = {
            type: "tool-place_circuit_module",
            state: "output-available",
            output: JSON.stringify({ changed: true }),
        }
        const verificationAfter = (p: typeof part) =>
            chipChatProfile(prompt, { role: "assistant", parts: [p] })?.verify
        expect(verificationAfter(part)).toBe("inspect_circuit")
        expect(
            verificationAfter({ ...part, type: "tool-inspect_circuit" }),
        ).toBeUndefined()
        expect(
            verificationAfter({
                ...part,
                output: JSON.stringify({ changed: false }),
            }),
        ).toBeUndefined()
        expect(
            chipChatProfile("插入两个寄存器", {
                role: "assistant",
                parts: [part],
            })?.verify,
        ).toBeUndefined()
    })
})
