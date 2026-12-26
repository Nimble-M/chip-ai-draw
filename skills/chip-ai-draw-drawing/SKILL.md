---
name: chip-ai-draw-drawing
description: "Use Chip AI Draw MCP to create, inspect, edit, and export editable digital logic circuits, HBM or DRAM architecture, TSV, pad, microbump, and other parametric chip drawings. Apply when an external agent has access to the Chip AI Draw tools."
---

# Chip AI Draw 芯片绘图

桌面、内置助手和同一系统用户的本机 MCP 自动读写同一份模块库。团队库合并时先用 `circuit_library.list` 查出来源 ID，再调用 `circuit_library` 的 `merge`，传入 `source_collection_ids`、目标 `collection_id` 及新库的 `collection_name`。

用户提到自己的电路库时，先调用 `get_chip_catalog({"category":"library"})`。使用返回的模块 ID、版本和公开端口调用 `place_circuit_module`。两级以上的串联可一次传入 `count`、`bits` 和 `chain`，再调用 `inspect_circuit` 核对导线两端。用 `circuit_library` 的 `list` 查看具名库和版本。`capture` 将选区存入指定 `collection_id`，`export_selection` 直接分享选区，`add_module` 跨库收藏已安装版本。可导入或导出独立的 `.chiplib.json`。[电路库格式和完整示例](../../docs/cn/circuit-library.md)

1. 先用 `start_session` 打开独立会话，或传 `session_id` 恢复用户指定的会话。打开用户指定的本地 `.drawio` 时，先开新会话，再用 `load_diagram` 读取，避免覆盖另一个会话的画布。多页图先用 `list_pages`，后续显式传 `page_id`。用户说“选中对象”时读 `get_selection`，同时核对返回的页 ID。
2. 用 `get_drawing_guide` 的 `topic: "chips"` 取得与内置 Agent 共用的芯片工作流。使用 `create_chip_array` 的 `preset` 从 `hbm-tsv`、`tsv`、`pad-ring`、`ubump`、`ball`、`via` 开始，或传自定义 `parameters`。用 `place_architecture_preset` 的 `preset` 选择 `hbm`、`dram-bank` 或 `soc`。有实际尺寸才选物理模式。以结构示意交付推断的数量和相对间距。
3. 编辑前用 `inspect_chip_diagram` 读对象 ID、参数、页修订号和检查项。用选区的 `arrayId` 与 `siteKey` 识别阵列和点位。查询密集阵列中的特定点位时传 `array_id` 和 `site_keys`。用 `update_chip_array` 或 `edit_chip_architecture` 提交局部修改及 `expected_revision`。阵列参数保留手动调整，非空 `assignments` 按行列合并。传 `omitted` 或 `keepouts` 时，提供修改后的完整对应列表。遇到修订冲突时，重新检查目标页再修改。
4. 检查返回的 `changed` 和 `issues`，必要时再读目标对象或在预览检查。导出 `.drawio` 保留可编辑参数，按需另存 PNG 或 SVG。导出到用户指定位置，覆盖源文件前核对用户授权。

需要安装服务或配置宿主时，阅读 [MCP 接入说明](../../packages/mcp-server/README.md)。需要核对参数、CSV 或示意与实测的区别时，阅读 [芯片工作台说明](../../docs/cn/chip-workbench.md)。只问软件怎么用时，使用 [功能问答 Skill](../chip-ai-draw-help/SKILL.md)。

数字电路先用 `inspect_circuit` 查询实例、引脚和当前修订，`catalog:true` 可查器件约束与模块模板。用 `edit_circuit` 提交操作批次，已有对象携带检查得到的修订。按引脚 ID 或实例 ID 加稳定 pin key 连线。端口缩减遇到占用时向用户说明涉及的线；按其意图改接或删除。模块位宽用 `configure_module` 增量调整，保留内部手工编辑。[电路操作与示例](../../docs/cn/circuit-workbench.md)
