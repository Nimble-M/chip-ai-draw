import { deflateRaw } from "pako"
import {
    type DevicePatch,
    type DeviceType,
    deviceTypes,
    type Side,
} from "./circuit-schema.ts"

export type DeviceConfig = Required<DevicePatch>
export type Pin = {
    key: string
    name: string
    direction: "in" | "out" | "inout"
    role: "data" | "clock" | "reset" | "set" | "enable" | "select" | "junction"
    bits: number
    side: Side
    position: number
}
const single = [1] as const
const variadic = Array.from({ length: 15 }, (_, i) => i + 2)
const arbitrary = Array.from({ length: 33 }, (_, i) => i)
export function deviceDefinition(type: DeviceType) {
    const sequential = type === "DFF" || type === "REGISTER"
    const junction = type === "JUNCTION"
    const generic = type === "BLOCK"
    const inputCounts = generic
        ? arbitrary
        : junction
          ? [0]
          : type === "MUX"
            ? [2, 4, 8, 16]
            : sequential || type === "BUF" || type === "NOT"
              ? single
              : variadic
    return {
        type,
        inputCounts,
        outputCounts: generic ? arbitrary : junction ? [0] : single,
        controls: sequential
            ? type === "REGISTER"
                ? ["reset", "set", "enable", "invertedOutput"]
                : ["reset", "set", "invertedOutput"]
            : [],
        individualPins: generic,
        defaultInputs: generic ? 2 : inputCounts[0],
        defaultOutputs: junction ? 0 : 1,
    }
}
export const deviceCatalog = deviceTypes.map(deviceDefinition)

export function deviceConfig(
    patch: DevicePatch,
    previous?: DeviceConfig,
): DeviceConfig {
    const type = patch.type ?? previous?.type
    if (!type) throw new Error("请选择器件类型 (config.type)")
    const def = deviceDefinition(type)
    const inherited = (key: "reset" | "set" | "enable" | "invertedOutput") =>
        def.controls.includes(key) && !!previous?.[key]
    const result = {
        type,
        inputs:
            previous && def.inputCounts.some((n) => n === previous.inputs)
                ? previous.inputs
                : def.defaultInputs,
        outputs:
            previous && def.outputCounts.some((n) => n === previous.outputs)
                ? previous.outputs
                : def.defaultOutputs,
        bits: previous?.bits ?? 1,
        reset: inherited("reset"),
        set: inherited("set"),
        enable: inherited("enable"),
        invertedOutput: inherited("invertedOutput"),
        ...patch,
    }
    if (
        !def.inputCounts.some((n) => n === result.inputs) ||
        !def.outputCounts.some((n) => n === result.outputs)
    )
        throw new Error(
            `${type} 数据端口数无效。允许的输入数 ${def.inputCounts.join("/")}, 输出数 ${def.outputCounts.join("/")}`,
        )
    if (type === "BLOCK" && !result.inputs && !result.outputs)
        throw new Error("BLOCK 至少需要一个端口")
    for (const key of ["reset", "set", "enable", "invertedOutput"] as const)
        if (patch[key] !== undefined && !def.controls.includes(key))
            throw new Error(
                `${type} 不支持 ${key}；支持的选项为 ${def.controls.join(", ") || "无"}`,
            )
    return result
}
export function devicePins(c: DeviceConfig): Pin[] {
    const pins: Pin[] = []
    const add = (
        key: string,
        name: string,
        direction: Pin["direction"],
        role: Pin["role"],
        side: Side,
        position: number,
        bits = c.bits,
    ) => pins.push({ key, name, direction, role, side, position, bits })
    if (c.type === "JUNCTION") return []
    if (c.type === "DFF" || c.type === "REGISTER") {
        add("d", "D", "in", "data", "left", 0.3)
        add("clk", "CLK", "in", "clock", "left", 0.72, 1)
        add("q", "Q", "out", "data", "right", 0.3)
        if (c.invertedOutput) add("qn", "Q̅", "out", "data", "right", 0.72)
        if (c.set) add("set", "SET", "in", "set", "top", 0.5, 1)
        if (c.reset)
            add("rst", "RST", "in", "reset", "bottom", c.enable ? 0.33 : 0.5, 1)
        if (c.enable)
            add("en", "EN", "in", "enable", "bottom", c.reset ? 0.67 : 0.5, 1)
        return pins
    }
    for (let i = 0; i < c.inputs; i++) {
        const frac = (i + 0.5) / c.inputs
        if (c.type === "MUX") add("d" + i, "D" + i, "in", "data", "left", frac)
        else add("in" + (i + 1), "I" + (i + 1), "in", "data", "left", frac)
    }
    for (let i = 0; i < c.outputs; i++)
        add(
            c.type === "MUX" ? "y" : "out" + (i + 1),
            c.outputs === 1 ? "Y" : "O" + (i + 1),
            "out",
            "data",
            "right",
            (i + 0.5) / c.outputs,
        )
    if (c.type === "MUX") {
        const selectors = Math.log2(c.inputs)
        for (let i = 0; i < selectors; i++)
            add(
                "s" + i,
                "S" + i,
                "in",
                "select",
                "bottom",
                (selectors - i) / (selectors + 1),
                1,
            )
    }
    return pins
}
// Native draw.io stencil with leads but no permanent lettering. Port names
// are separate editable cells and scale with their actual terminal positions.
const muxStencils = new Map<number, string>()
function muxStencil(inputs: number) {
    const cached = muxStencils.get(inputs)
    if (cached) return cached
    const segment = (x1: number, y1: number, x2: number, y2: number) =>
        `<move x="${x1}" y="${y1}"/><line x="${x2}" y="${y2}"/>`
    const leads = [segment(88, 50, 100, 50)]
    for (let i = 0; i < inputs; i++) {
        const y = (100 * (i + 0.5)) / inputs
        leads.push(segment(0, y, 12, y))
    }
    const selectors = Math.log2(inputs)
    for (let i = 0; i < selectors; i++) {
        const x = (100 * (selectors - i)) / (selectors + 1)
        leads.push(segment(x, 100 - ((x - 12) * 16) / 76, x, 100))
    }
    const xml = `<shape name="MUX" w="100" h="100" aspect="variable" strokewidth="inherit"><foreground><path><move x="12" y="0"/><line x="88" y="16"/><line x="88" y="84"/><line x="12" y="100"/><close/></path><fillstroke/><path>${leads.join("")}</path><stroke/></foreground></shape>`
    const shape =
        "stencil(" +
        btoa(String.fromCharCode(...deflateRaw(encodeURIComponent(xml)))) +
        ")"
    muxStencils.set(inputs, shape)
    return shape
}
export function deviceSymbol(c: DeviceConfig): Record<string, string> {
    if (c.type === "JUNCTION") return { shape: "ellipse" }
    if (["DFF", "REGISTER", "BLOCK"].includes(c.type))
        return { shape: "rectangle" }
    if (c.type === "MUX") return { shape: muxStencil(c.inputs) }
    if (c.type === "NOT" || c.type === "BUF")
        return {
            shape: "mxgraph.electrical.logic_gates.buffer2",
            negating: c.type === "NOT" ? "1" : "0",
        }
    const op = (
        {
            AND: "and",
            NAND: "and",
            OR: "or",
            NOR: "or",
            XOR: "xor",
            XNOR: "xor",
        } as Record<string, string>
    )[c.type]
    return {
        shape: "mxgraph.electrical.logic_gates.logic_gate",
        operation: op,
        numInputs: String(c.inputs),
        negating: ["NAND", "NOR", "XNOR"].includes(c.type) ? "1" : "0",
        negSize: "0.15",
    }
}
