# 可编程电路库

电路库是独立的 `.chiplib.json` 文件。一个文件可装多个模块或版本。接收者可以在桌面工作台或 MCP 中导入同一文件。已放入图中的器件、边界端口和导线保存在 `.drawio` 本身，交付图纸后仍可编辑。

## 库、模块与版本

在「芯片绘图 → 模块库」可管理整个工作台的收藏。最初的「我的收藏」包含升级前保存的模块。超过单库容量的旧收藏会分成多个库。

| 界面中的数量 | 计数规则 |
| --- | --- |
| 库 | 可创建多个有名称的库，每个库有独立标识。总数取决于可用磁盘空间和浏览器配额。 |
| 模块 | 在当前库内按模块标识去重。总览对所有库去重，同一模块可属于多个库。 |
| 版本 | 由模块标识与三段式版本共同确定。每库最多 256 个版本，导出的 JSON 最大 4 MiB。只有一个版本时，一个库可容纳 256 个不同模块。 |

在「管理库」新建、重命名或删除库。「导入库文件」支持多选，逐文件列出成功数和失败原因。具名库文件按库标识合并，旧版文件按文件名分库。同一版本内容相同可以重复导入，内容冲突会拒绝整个输入文件。可在「管理当前模块版本」把版本加入其他库，也可仅移除它在当前库的收藏。删除收藏后，已插入的图元仍保存在图中。

![可搜索、拖动的原生电路模板](chip-module-gallery.png)

## 从画布保存模块

1. 在画布框选需要的部分，然后打开「芯片绘图 → 模块库」并选择目标库。也可在「电路 → 我的电路库」操作，其中「电路对象」支持单个实例。
2. 展开「我的电路库」，填写名称和用途。需要团队共用时，在「模块标识与版本」填写稳定的标识，如 `memory/read-stage`，以及版本，如 `1.0.0`。
3. 点击「将选区保存为模块」。单个已有模块保留原有公开端口。普通选区会收集内部连线，把未接和跨出选区的端口引到新边界。器件位置、参数、标签、旋转、常用配色和手工折点随模块保存。如果选区含普通形状、注释、架构图或阵列，则保存为可编辑的图形分组，包含所选分组的子图元和内部连线，最多 4096 个图元。跨出图形选区的连线会略过。
4. 只需分享这部分时，点击「直接导出选区为库文件」，无需先加入收藏。插入时可以搜索图形卡片、查看缩略图并拖到画布。版本下拉框可精确选定旧版本。未指定版本时按三段数字取最新版，例如 `1.10.0` 高于 `1.2.0`。参数化电路还可指定位宽。原有插入按钮、器件双击和画布点选入口均可使用。每次插入生成独立实例，保留插入时的版本。
5. 用「导出此模块」分享指定版本，或用「导出整个库」打包收藏。在另一台设备的「我的电路库 → 导入库文件」打开即可。重复导入相同内容会复用已安装版本。同一标识和版本的不同内容会提示提高版本号。

### 同一台电脑上共享
桌面工作台、内置 Copilot 和外部 MCP 共用同一系统用户的本地目录，默认是 `~/.chip-ai-draw/mcp/circuit-libraries`。在桌面「模块库」可查看实际路径。工作台保存后，已启动的 MCP 下次调用即可读取；MCP 写入的库会自动出现在工作台。模块内容变更时使用新的三段式版本号，既有图纸中的实例保留原版本。

如需指定位置，请给桌面进程和 MCP 进程都设置 `CHIP_DRAW_LIBRARY_DIR` 为同一目录的绝对路径后重启。它优先于 `DRAWIO_DATA_DIR`；只设置后者时会使用其 `circuit-libraries` 子目录。仅设置 `DRAWIO_DATA_DIR=off` 时为进程内临时库。不同系统账户、容器与 WSL 默认各有自己的主目录。使用跨环境共享位置时，两端需要可读写同一物理目录且该文件系统支持硬链接。普通网页使用当前浏览器的 IndexedDB。旧桌面收藏在打开工作台时迁入本地库，出现版本冲突时可以在模块库中导出原库，修正版本后重新导入。

### 合并团队成员的库
1. 在「模块库 → 导入库文件」一次选中多份 `.chiplib.json`。具名库按库标识识别，同名显示名称也可属于不同库。
2. 展开「合并多个库」，勾选来源，选择已有目标库或填写新库名称，点击「合并所选库」。合并覆盖所选库的全部模块版本，来源库会保留。
3. 在合并后的库中浏览、调用或导出整个团队库。相同的模块标识、版本和内容只保留一份；同标识、同版本的不同内容会在导入时被拒绝，请贡献者提高版本号。超出单库容量时，合并整体取消。合并是当次快照，之后可再次合并以收录新版本。

Agent 使用 `circuit_library` 的 `list` 查看所有库，用 `{"action":"merge","source_collection_ids":["team/io","team/dram"],"collection_id":"team/shared","collection_name":"团队库"}` 合并。用 `get_chip_catalog` 查找模块，再用 `place_circuit_module` 明确指定模块 ID 和版本。两端共享收藏，图纸仍由各自的会话管理。

## 内置助手与外部 MCP

调用 `circuit_library` 的 `list` 可查看库标识、模块数、版本数和成员。`create` 需要 `collection_id` 和 `collection_name`。指定 `collection_id` 可执行 `capture`、`add_module`、`export`；`export_selection` 直接导出选区。外部 MCP 的 `import`、`export` 和 `export_selection` 支持绝对文件路径 `path`。用 `get_chip_catalog` 查实际端口，再用 `place_circuit_module` 指定 `module_id`、`version` 和需要的位宽。图形分组可以放置和编辑，参数化电路可通过公开端口连线。

## 用脚本编写模块

随包的读数据寄存级可以直接导入，也可用任何能生成 JSON 的语言修改。示例中 `ff` 是内部 DFF，`self.dq`、`self.clk`、`self.q` 是实例的公开端口。两端都按稳定的 key 连接。`"$bits"` 引用实例化时选择的数据位宽，时钟始终为一位。[完整示例](../../examples/chip/read-stage.chiplib.json) · [JSON Schema](../circuit-library.schema.json)

以下 Python 脚本以随包示例为输入，生成团队使用的 32 位默认版本。

```python
import json
from pathlib import Path

lib = json.loads(Path("examples/chip/read-stage.chiplib.json").read_text(encoding="utf-8"))
stage = lib["modules"][0]
stage.update(id="team/read-stage", version="1.1.0", name="读数据级", defaultBits=32)
Path("team-read.chiplib.json").write_text(json.dumps(lib, ensure_ascii=False, indent=2), encoding="utf-8")
```

| 字段 | 用法 |
| --- | --- |
| `format`、`formatVersion` | 格式名为 `chip-ai-draw/circuit-library`。旧版单模块文件使用 `1`。具名库使用 `2` 并携带 `collection: {id, name}` |
| `id`、`version`、`name`、`description` | 模块标识、三段式数字版本、显示名、可搜索的功能描述 |
| `ports` | 公开端口的 key、方向、名称、角色、位宽，以及可选的边和边上位置 |
| `devices` | 内部局部 key、器件配置、位置、大小、旋转和端口显示选项。支持工作台的原生器件 |
| `groups` | 可选子模块。成员的 `parent` 引用局部组 key。每个子模块可有独立的边界端口 |
| `wires` | `from`、`to` 采用 `局部key.端口key`，可保留标签与所在容器坐标系的手工折点 |

导入时会检查完整文件、模块内引用、父子关系、公开端口、位宽和版本冲突。一批导入全部通过后生效。位宽可变的定义会用两个不同宽度检查数据端与固定控制端的连通性。

## 让 Agent 执行

可以直接说「在我的电路库找到读数据寄存级，放两个 16 位实例，把第一级的 Q 接到第二级的 DQ，然后核对实际导线」。内置助手使用当前聊天的目标页。MCP 首先调用 `start_session`；使用多页文件时先 `list_pages`，后续写操作带同一个 `page_id`。

| 用户意图 | 工具 |
| --- | --- |
| 找到可用器件、模块、阵列或架构 | `get_chip_catalog` 支持类别、查询词与分页，返回真实端口、默认参数和可执行调用 |
| 捕获、导入或分享模块 | `circuit_library`。MCP 的导入和导出可传绝对 `path`，程序也可传 JSON 字符串。导出到新的文件路径 |
| 放置或级联现成模块 | `place_circuit_module` 接受 `module_id`、`version`、`bits` 和 `count`，可用 `chain` 指定相邻实例的输出和输入 |
| 混合搭建、修改某个器件或指定接线 | `edit_circuit` 支持批内别名，也可使用 `insert_library` 或内置 `insert_module` |
| 核验结果 | `inspect_circuit` 读实例、端口、网络及警告。`view:"summary"` 可分页查找对象，再用 `id` 读细节。阵列和架构用 `inspect_chip_diagram` |

```json
{
  "source": "library",
  "module_id": "memory/read-stage",
  "version": "1.0.0",
  "bits": 16,
  "count": 2,
  "chain": {"output_pin": "q", "input_pin": "dq"}
}
```

批量放置后，工具会从已提交的画布或 MCP 会话重新读取实际实例、位宽和连线两端，结果在 `verification` 字段。`ok` 为假时，可用 `inspect_circuit` 读取当前图，再修正已有实例。

阵列创建或修改后，`verification.sites` 读取图中原生点位的信号名和角色。已删除或省略的点会列在 `missingSiteKeys`，单次回执核对前 32 个请求点。较大映射可按 `array_id` 和 `site_keys` 分批检查。

架构图可用 `inspect_chip_architecture` 核对总线。每条 `connections[].statement` 将信号名、两个端点的名称与真实 ID、箭头方向放在一起。需要一个例子时，可直接引用 `verifiedExample.statement`。

### 带反馈和分支的自定义电路

[掩码写回级](../../examples/chip/masked-write.chiplib.json) 的内部有掩码反相器、写使能与门、反馈选择器和 D 触发器。数据位宽跟随实例，时钟、掩码和使能均为一位。可以让助手从自己的库中查找它，画三级 16 位流水线。需要从第一级额外采样时，可让助手画四个 32 位实例，主路 1 → 2 → 3，旁路 1 → 4。

实际验收用一份另取私有 ID 的团队库，在两个独立配置中分别导入。以下是助手实际保存并通过重开检查的文件。[配套团队库](../../examples/chip/verified/team-masked-write.chiplib.json) · [内置助手绘制的三级 16 位流水线](../../examples/chip/verified/masked-write-16bit-pipeline.drawio) · [外部 MCP 绘制的 32 位分支写回电路](../../examples/chip/verified/masked-write-32bit-branch.drawio) · [16 位电路预览](../../examples/chip/verified/masked-write-16bit-pipeline.png) · [32 位电路预览](../../examples/chip/verified/masked-write-32bit-branch.png)

在源码仓库目录中，有 Python 3.9 或更高版本时可运行 `python scripts/verify-masked-write-examples.py`。脚本直接沿两张图的原生引脚读取与门、反相器、选择器和触发器，在时钟上升沿比对寄存值。三级图遍历全部 64 种独立写使能和掩码组合，四实例图遍历全部 256 种组合。

对于只有一对数据输入和输出的模块，`place_circuit_module` 可直接接受 `data_paths: [[1,2,3],[1,4]]`。工作台从库定义中读取数据端口和位宽，公共路径只保留一根导线。有多个数据端口时使用 `links`。每条连接指定两个从 1 开始的实例编号和真实端口。例如 `{"from":1,"output_pin":"rd_data","to":4,"input_pin":"wr_data"}`。一次提交整张连接表，输入有多个驱动或位宽不匹配时整批退回。用 `inspect_circuit({"view":"connections"})` 可检查模块间逐条连线及警告。

修改已有图时携带检查返回的 `expected_revision`。出现冲突先重读目标页。导出整份多页图纸时省略页选择器；单页另存到新路径。完整文件需要覆盖时，显式传入 `overwrite:true`，接手后原文件有变化会要求重读。

对可用上下文较小的外部模型，可以在 MCP 的环境配置中设定 `CHIP_MCP_PROFILE=workbench`，仅加载芯片操作、选区、会话和文件交接工具。省略该变量可使用完整绘图工具集。真实模型回归脚本位于 `scripts/eval-chip-agent.mjs`，设置 `CHIP_EVAL_BASE_URL`、`CHIP_EVAL_MODEL`，按需设置 `CHIP_EVAL_API_KEY` 后运行 `node scripts/eval-chip-agent.mjs`。它在临时目录验证级联、TSV 映射和架构总线。

运行 `node scripts/eval-chip-agent.mjs complex` 可让外部模型从库中寻找一个新的私有模块，在四个 32 位实例之间布置主路与旁路。运行 `node scripts/eval-chip-copilot.mjs <桌面程序路径> complex` 会在真实桌面窗口导入同类模块，绘制三级 16 位反馈流水线，再通过文件菜单保存和重开。测试逐个比对原生器件、位宽、内部反馈线和级间端点。设置 `CHIP_EVAL_ARTIFACT_DIR` 可保留实际画出的图纸，`CHIP_EVAL_CUSTOM_FIXTURE` 可让两个独立配置导入同一份改过标识的掩码写回库。对较小模型需明确实例编号时，`CHIP_EVAL_LABELLED_TOPOLOGY=1` 会在提示里附上编号和走向。

工作台的发现工具、结构化回执和多轮评测参考了 MCP 的工具规范及面向 Agent 的工具设计实践。[MCP Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) · [Anthropic 工具设计与评测](https://www.anthropic.com/research/writing-tools-for-agents)
