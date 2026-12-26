// End-to-end natural-language evaluation against a configured OpenAI-compatible
// model and the built MCP server. Only synthetic drawings enter these sessions.
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
    customMaskedLibrary,
    verifyMaskedDrawing,
} from "./eval-circuit-topology.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const require = createRequire(
    new URL("../packages/mcp-server/package.json", import.meta.url),
)
const { Client } = require("@modelcontextprotocol/sdk/client/index.js")
const {
    StdioClientTransport,
} = require("@modelcontextprotocol/sdk/client/stdio.js")
const base = process.env.CHIP_EVAL_BASE_URL,
    model = process.env.CHIP_EVAL_MODEL
if (!base || !model)
    throw new Error(
        "Set CHIP_EVAL_BASE_URL and CHIP_EVAL_MODEL to the evaluation provider.",
    )
const data = await fs.mkdtemp(path.join(os.tmpdir(), "chip-agent-eval-"))
const client = new Client({ name: "chip-workbench-evaluation", version: "1" })
const results = []
try {
    await client.connect(
        new StdioClientTransport({
            command: process.execPath,
            args: [
                process.env.CHIP_EVAL_SERVER ??
                    path.join(root, "packages/mcp-server/dist/index.js"),
            ],
            env: {
                ...process.env,
                DRAWIO_DATA_DIR: data,
                PORT: "0",
                BROWSER: "none",
            },
            stderr: "pipe",
        }),
    )
    const tools = (await client.listTools()).tools.map((t) => ({
        type: "function",
        function: {
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
        },
    }))
    const call = async (name, args = {}) => {
        const r = await client.callTool({ name, arguments: args })
        return {
            error: !!r.isError,
            text: r.content
                .filter((v) => v.type === "text")
                .map((v) => v.text)
                .join("\n"),
        }
    }
    await call("circuit_library", {
        action: "import",
        library: await fs.readFile(
            path.join(root, "examples/chip/read-stage.chiplib.json"),
            "utf8",
        ),
    }).then((r) => assert.equal(r.error, false, r.text))
    const wireKey = (label) =>
        String(label ?? "")
            .trim()
            .toLowerCase()
    const complex =
        process.argv[2] === "complex" ? await customMaskedLibrary() : null
    if (complex) {
        const imported = await call("circuit_library", {
            action: "import",
            library: JSON.stringify(complex),
        })
        assert.equal(imported.error, false, imported.text)
    }
    const tasks = [
        ...(complex
            ? [
                  {
                      id: "complex",
                      prompt:
                          "请在我的电路库里查找掩码写回级。在空白图上画一条三级 32 位写回流水线，再加一个同款 32 位旁路采样级，一共四个实例。主链按 RD_DATA 接下一级 WR_DATA。第一级的 RD_DATA 还要同时接到旁路级的 WR_DATA，第二级只驱动第三级。请完成实际接线并核对结果。" +
                          (process.env.CHIP_EVAL_LABELLED_TOPOLOGY === "1"
                              ? "图纸的实例编号为 1、2、3、4。主路 1 → 2 → 3，旁路 1 → 4。"
                              : ""),
                      verify: async (last, trace) => {
                          assert.ok(
                              trace.includes("get_chip_catalog"),
                              "expected discovery of the installed library",
                          )
                          const snapshot = JSON.parse(
                              (await call("inspect_circuit")).text,
                          )
                          assert.deepEqual(snapshot.warnings, [])
                          const drawing = path.join(
                              data,
                              "masked-write-32bit-branch.drawio",
                          )
                          const exported = await call("export_diagram", {
                              path: drawing,
                          })
                          assert.equal(exported.error, false, exported.text)
                          const first = verifyMaskedDrawing(
                              await fs.readFile(drawing, "utf8"),
                              complex.modules[0],
                              32,
                              "branch",
                          )
                          await call("start_session")
                          const loaded = await call("load_diagram", {
                              path: drawing,
                          })
                          assert.equal(loaded.error, false, loaded.text)
                          const reopened = path.join(
                              data,
                              "reopened-branch.drawio",
                          )
                          const second = await call("export_diagram", {
                              path: reopened,
                          })
                          assert.equal(second.error, false, second.text)
                          assert.deepEqual(
                              verifyMaskedDrawing(
                                  await fs.readFile(reopened, "utf8"),
                                  complex.modules[0],
                                  32,
                                  "branch",
                              ),
                              first,
                          )
                          if (process.env.CHIP_EVAL_ARTIFACT_DIR) {
                              await fs.mkdir(
                                  process.env.CHIP_EVAL_ARTIFACT_DIR,
                                  { recursive: true },
                              )
                              await fs.copyFile(
                                  drawing,
                                  path.join(
                                      process.env.CHIP_EVAL_ARTIFACT_DIR,
                                      path.basename(drawing),
                                  ),
                              )
                              await fs.writeFile(
                                  path.join(
                                      process.env.CHIP_EVAL_ARTIFACT_DIR,
                                      "external-" +
                                          complex.modules[0].id
                                              .split("/")
                                              .pop() +
                                          ".chiplib.json",
                                  ),
                                  JSON.stringify(complex, null, 2) + "\n",
                              )
                          }
                          return {
                              ...first,
                              reopened: true,
                              naturalAnswer:
                                  /32|三十二/.test(last) &&
                                  !/^\s*\{/.test(last),
                              answer: last.slice(0, 800),
                          }
                      },
                  },
              ]
            : []),
        {
            id: "library",
            prompt: "在我的电路库中找到能寄存读数据的模块，在当前空白画布上用它串联两级，每级数据宽度 16 位，第一级输出接到第二级的数据输入。完成后核对实际连接，再告诉我结果。",
            verify: async (last, trace) => {
                assert.ok(last.trim(), "model did not finish with an answer")
                assert.ok(trace.includes("inspect_circuit"))
                const data = JSON.parse((await call("inspect_circuit")).text)
                const stages = data.modules.filter(
                    (m) => m.libraryId === "memory/read-stage" && m.bits === 16,
                )
                assert.equal(stages.length, 2)
                assert.ok(
                    data.wires.some((w) =>
                        stages.some(
                            (a) =>
                                a.pins.some(
                                    (p) => p.key === "q" && p.id === w.source,
                                ) &&
                                stages.some(
                                    (b) =>
                                        b.id !== a.id &&
                                        b.pins.some(
                                            (p) =>
                                                p.key === "dq" &&
                                                p.id === w.target,
                                        ),
                                ),
                        ),
                    ),
                )
                assert.equal(data.warnings.length, 0)
            },
        },
        {
            id: "array",
            prompt: "在空白画布上用工作台生成三行四列 TSV 阵列，并把第二行第三列的信号名设为 VDD。核对该点实际保存的名字。",
            verify: async (last, _trace, _edges, seenSites) => {
                assert.ok(
                    last.includes("VDD"),
                    "missing verified VDD in answer",
                )
                assert.ok(
                    seenSites.has("r2c3=VDD"),
                    "model did not receive the saved signal and site together",
                )
                const snapshot = JSON.parse(
                    (await call("inspect_chip_diagram")).text,
                )
                assert.equal(snapshot.arrays.length, 1)
                const a = snapshot.arrays[0]
                assert.equal(a.parameters.rows, 3)
                assert.equal(a.parameters.columns, 4)
                const r = JSON.parse(
                    (
                        await call("inspect_chip_diagram", {
                            array_id: a.id,
                            site_keys: ["r2c3"],
                        })
                    ).text,
                )
                assert.equal(r.arrays[0].members[0].signal, "VDD")
            },
        },
        {
            id: "flowchart",
            prompt: "画一张审核流程图。左列从上到下为申请、修改，右边为审核。申请到审核标注提交，审核返回申请标注退回，申请到修改标注补件。请检查这三条连线的端口方向、重叠和文字位置。",
            verify: async () => {
                const result = JSON.parse(
                    (await call("inspect_chip_architecture")).text,
                )
                const endpoints = result.connections.map((e) => [
                    e.sourceLabel,
                    e.targetLabel,
                    e.label,
                ])
                for (const expected of [
                    ["申请", "审核", "提交"],
                    ["审核", "申请", "退回"],
                    ["申请", "修改", "补件"],
                ])
                    assert.ok(
                        endpoints.some((e) =>
                            e.every((v, i) => v === expected[i]),
                        ),
                        JSON.stringify(endpoints),
                    )
                assert.equal(result.routing.measuredEdges, 3)
                assert.deepEqual(result.routing.violations, [])
            },
        },
        {
            id: "architecture",
            prompt: "用工作台的 DRAM Bank 模板生成可编辑架构图。核对图中已经画出的总线，从中举一个真实的起点和终点。",
            verify: async (last, trace, seenEdges) => {
                assert.equal(
                    trace.filter(
                        (t) =>
                            t === "place_architecture_preset" ||
                            t === "create_chip_architecture",
                    ).length,
                    1,
                    "expected a single template",
                )
                assert.ok(
                    seenEdges.size > 0,
                    "model must see actual architecture connections",
                )
                const r = JSON.parse(
                    (await call("inspect_chip_architecture")).text,
                )
                assert.ok(r.routing.measuredEdges > 0)
                assert.deepEqual(
                    r.routing.violations,
                    [],
                    "architecture route geometry",
                )
                assert.ok(r.nodes.length >= 4)
                assert.ok(
                    r.connections.some(
                        (e) =>
                            seenEdges.has(e.source + "|" + e.target) &&
                            [e.sourceLabel, e.source].some(
                                (x) =>
                                    wireKey(x) &&
                                    wireKey(last).includes(wireKey(x)),
                            ) &&
                            [e.targetLabel, e.target].some(
                                (x) =>
                                    wireKey(x) &&
                                    wireKey(last).includes(wireKey(x)),
                            ),
                    ),
                    "final answer must identify an actual pair of endpoints",
                )
            },
        },
    ]
    for (const task of tasks.filter(
        (t) => !process.argv[2] || t.id === process.argv[2],
    )) {
        await call("start_session")
        const messages = [
            {
                role: "system",
                content:
                    client.getInstructions() +
                    "\nA fresh blank scratch preview is active. Carry out the user's task using the available tools. Use concise replies.",
            },
            { role: "user", content: task.prompt },
        ]
        const trace = [],
            seenEdges = new Set(),
            seenSites = new Set()
        let lastAnswer = ""
        for (let step = 0; step < 14; step++) {
            const response = await fetch(
                base.replace(/\/$/, "") + "/chat/completions",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        ...(process.env.CHIP_EVAL_API_KEY
                            ? {
                                  Authorization:
                                      "Bearer " + process.env.CHIP_EVAL_API_KEY,
                              }
                            : {}),
                    },
                    body: JSON.stringify({
                        model,
                        messages,
                        tools,
                        temperature: 0,
                        max_tokens: 2400,
                    }),
                    signal: AbortSignal.timeout(180000),
                },
            )
            if (!response.ok)
                throw new Error(
                    "Provider HTTP " +
                        response.status +
                        " " +
                        (await response.text()).slice(0, 400),
                )
            const choice = (await response.json()).choices[0],
                message = choice.message
            messages.push({
                role: "assistant",
                content: message.content ?? "",
                ...(message.tool_calls?.length
                    ? { tool_calls: message.tool_calls }
                    : {}),
            })
            if (!message.tool_calls?.length) {
                lastAnswer = message.content ?? ""
                console.log(
                    task.id,
                    "final",
                    choice.finish_reason,
                    (message.content ?? "").slice(0, 300),
                )
                break
            }
            for (const t of message.tool_calls) {
                let r
                try {
                    r = await call(
                        t.function.name,
                        JSON.parse(t.function.arguments),
                    )
                } catch (e) {
                    r = { error: true, text: String(e) }
                }
                if (
                    !r.error &&
                    [
                        "place_architecture_preset",
                        "inspect_chip_architecture",
                        "inspect_chip_diagram",
                    ].includes(t.function.name)
                ) {
                    for (const e of JSON.parse(r.text).connections ?? [])
                        if (e.source && e.target)
                            seenEdges.add(e.source + "|" + e.target)
                }
                if (
                    !r.error &&
                    [
                        "create_chip_array",
                        "update_chip_array",
                        "inspect_chip_diagram",
                    ].includes(t.function.name)
                ) {
                    const data = JSON.parse(r.text)
                    const sites =
                        data.verification?.sites ??
                        data.verifiedSites ??
                        data.arrays?.flatMap((a) => a.members ?? []) ??
                        []
                    for (const site of sites)
                        seenSites.add(site.key + "=" + site.signal)
                }
                trace.push(t.function.name + (r.error ? " (error)" : ""))
                console.log(
                    task.id,
                    t.function.name,
                    t.function.arguments.slice(0, 350),
                    r.error ? r.text.slice(0, 350) : "ok",
                )
                messages.push({
                    role: "tool",
                    tool_call_id: t.id,
                    name: t.function.name,
                    content: r.text.slice(0, 16000),
                })
            }
        }
        try {
            const drawing = await task.verify(
                lastAnswer,
                trace,
                seenEdges,
                seenSites,
            )
            results.push({
                task: task.id,
                passed: drawing ? drawing.naturalAnswer : true,
                trace,
                ...(drawing ? { drawing } : {}),
            })
        } catch (e) {
            results.push({
                task: task.id,
                passed: false,
                trace,
                reason: e.message,
            })
        }
    }
    console.log(JSON.stringify({ model, results }, null, 2))
    if (results.some((r) => !r.passed)) process.exitCode = 1
} finally {
    await client.close()
    await fs.rm(data, { recursive: true, force: true })
}
