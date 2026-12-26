import { newArraySpec } from "./arrays.ts"
import {
    type ArrayPresetId,
    type ArraySpec,
    architectureSpecSchema,
} from "./schema.ts"

export const ARRAY_PRESETS: {
    id: ArrayPresetId
    name: string
    description: string
    parameters: ArraySpec
}[] = [
    {
        id: "hbm-tsv",
        name: "HBM TSV 分区",
        description: "带中间通道的 TSV 区域，适合早期结构讨论。",
        parameters: newArraySpec({
            label: "HBM TSV 区域示意",
            rows: 12,
            columns: 20,
            pitchX: 26,
            pitchY: 26,
            width: 11,
            height: 11,
            keepouts: [{ row: 1, column: 10, rows: 12, columns: 2 }],
        }),
    },
    {
        id: "tsv",
        name: "TSV 阵列",
        description: "规则二维阵列，可添加空缺、禁布区域和信号分区。",
        parameters: newArraySpec({ label: "TSV array", rows: 8, columns: 8 }),
    },
    {
        id: "pad-ring",
        name: "DRAM Pad ring",
        description: "围绕 Die 的四边 Pad，支持修改数量与编号。",
        parameters: newArraySpec({
            label: "DRAM Pad ring 示意",
            element: "pad",
            layout: "ring",
            rows: 12,
            columns: 18,
            shape: "rectangle",
            width: 18,
            height: 22,
            pitchX: 32,
            pitchY: 32,
        }),
    },
    {
        id: "ubump",
        name: "µbump map",
        description: "微凸点位置示意，支持错列、镜像和电源地着色。",
        parameters: newArraySpec({
            label: "HBM µbump map 示意",
            element: "ubump",
            rows: 12,
            columns: 16,
            layout: "staggered",
            pitchX: 26,
            pitchY: 26,
            width: 13,
            height: 13,
        }),
    },
    {
        id: "ball",
        name: "BGA / Ball map",
        description: "球栅阵列及角部缺口。",
        parameters: newArraySpec({
            label: "Ball map 示意",
            element: "ball",
            rows: 12,
            columns: 12,
            width: 18,
            height: 18,
            keepouts: [{ row: 1, column: 1, rows: 2, columns: 2 }],
        }),
    },
    {
        id: "via",
        name: "Via / Contact",
        description: "复用参数化规则绘制其他重复结构。",
        parameters: newArraySpec({
            label: "Via array 示意",
            element: "via",
            rows: 6,
            columns: 10,
            shape: "rounded",
        }),
    },
]
export function presetParameters(id: string): ArraySpec {
    return structuredClone(
        ARRAY_PRESETS.find((p) => p.id === id)?.parameters ??
            ARRAY_PRESETS[1].parameters,
    )
}

export function architecturePreset(id: string) {
    const categories = {
        控制: { fill: "#DCE8F8" },
        存储: { fill: "#DDEDE2" },
        接口: { fill: "#F6E5D0" },
    }
    if (id === "dram-bank")
        return architectureSpecSchema.parse({
            title: "DRAM Bank 功能示意",
            categories,
            nodes: [
                {
                    key: "bank",
                    text: "DRAM Bank · 功能示意",
                    kind: "container",
                    x: 80,
                    y: 60,
                    width: 720,
                    height: 450,
                },
                {
                    key: "row",
                    text: "Row decoder",
                    x: 110,
                    y: 142,
                    width: 110,
                    height: 210,
                    parent: "bank",
                    category: "控制",
                },
                {
                    key: "array",
                    text: "Memory cell array",
                    x: 270,
                    y: 130,
                    width: 320,
                    height: 180,
                    parent: "bank",
                    category: "存储",
                },
                {
                    key: "sa",
                    text: "Sense amplifiers",
                    x: 270,
                    y: 345,
                    width: 320,
                    height: 42,
                    parent: "bank",
                    category: "存储",
                },
                {
                    key: "column",
                    text: "Column decoder / I/O gating",
                    x: 270,
                    y: 425,
                    width: 320,
                    height: 50,
                    parent: "bank",
                    category: "控制",
                },
                {
                    key: "control",
                    text: "Command / Address",
                    x: 80,
                    y: 570,
                    width: 200,
                    height: 64,
                    category: "控制",
                },
                {
                    key: "data",
                    text: "Data I/O",
                    x: 420,
                    y: 570,
                    width: 170,
                    height: 64,
                    category: "接口",
                },
            ],
            edges: [
                { source: "control", target: "row", label: "Row address" },
                {
                    source: "control",
                    target: "column",
                    label: "Column address",
                },
                { source: "row", target: "array", label: "Wordlines" },
                {
                    source: "array",
                    target: "sa",
                    label: "Bitlines",
                    direction: "both",
                },
                { source: "sa", target: "column", direction: "both" },
                { source: "column", target: "data", direction: "both" },
            ],
        })
    if (id === "soc")
        return architectureSpecSchema.parse({
            title: "SoC + DRAM",
            categories,
            nodes: [
                { key: "cpu", text: "CPU", x: 80, y: 80, category: "控制" },
                { key: "dma", text: "DMA", x: 80, y: 210, category: "控制" },
                {
                    key: "acc",
                    text: "Accelerator",
                    x: 80,
                    y: 340,
                    category: "控制",
                },
                {
                    key: "bus",
                    text: "NoC / AXI",
                    kind: "bus_v",
                    x: 300,
                    y: 70,
                    width: 32,
                    height: 350,
                    category: "接口",
                },
                {
                    key: "ctrl",
                    text: "Memory controller",
                    x: 420,
                    y: 205,
                    width: 180,
                    category: "控制",
                },
                { key: "phy", text: "PHY", x: 670, y: 205, category: "接口" },
                { key: "dram", text: "DRAM", x: 890, y: 205, category: "存储" },
            ],
            edges: [
                { source: "cpu", target: "bus" },
                { source: "dma", target: "bus" },
                { source: "acc", target: "bus" },
                { source: "bus", target: "ctrl" },
                { source: "ctrl", target: "phy", direction: "both" },
                { source: "phy", target: "dram", direction: "both" },
            ],
        })
    return architectureSpecSchema.parse({
        title: "HBM 子系统功能示意",
        categories,
        nodes: [
            {
                key: "host",
                text: "Host / Accelerator",
                x: 60,
                y: 170,
                width: 180,
                height: 90,
                category: "控制",
            },
            {
                key: "mc",
                text: "HBM Controller",
                x: 310,
                y: 170,
                width: 180,
                height: 90,
                category: "控制",
            },
            {
                key: "phy",
                text: "HBM PHY",
                x: 560,
                y: 170,
                width: 150,
                height: 90,
                category: "接口",
            },
            {
                key: "stack",
                text: "HBM Stack · 逻辑功能示意",
                kind: "container",
                x: 790,
                y: 60,
                width: 610,
                height: 360,
            },
            {
                key: "logic",
                text: "Logic / Interface die",
                x: 820,
                y: 120,
                width: 540,
                height: 58,
                parent: "stack",
                category: "接口",
            },
            {
                key: "channels",
                text: "Channel interconnect",
                kind: "bus_h",
                x: 820,
                y: 225,
                width: 540,
                height: 26,
                parent: "stack",
                category: "接口",
            },
            ...Array.from({ length: 4 }, (_, i) => ({
                key: `channel${i}`,
                text: `Channel ${i}\nBank groups`,
                x: 820 + i * 138,
                y: 300,
                width: 122,
                height: 78,
                parent: "stack",
                category: "存储",
            })),
        ],
        edges: [
            { source: "host", target: "mc", direction: "both" },
            { source: "mc", target: "phy", direction: "both" },
            { source: "phy", target: "logic", direction: "both" },
            { source: "logic", target: "channels", direction: "both" },
            ...Array.from({ length: 4 }, (_, i) => ({
                source: "channels",
                target: `channel${i}`,
                direction: "both",
            })),
        ],
    })
}
