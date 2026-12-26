<!-- Modified for Chip AI Draw (2026). See MODIFICATIONS.md. -->
# Chip AI Draw

[English](../../README.md) · [可编辑示例](../../examples/chip/) · [发行页](https://github.com/Nimble-M/chip-ai-draw/releases)

绘制 HBM、DRAM 架构，生成 TSV、焊盘、微凸点等参数化阵列，连接数字电路并保存为可编辑的 `.drawio`。手工绘图无需模型密钥。

## 开始绘图

Windows x64 便携版打开 `ChipAIDraw.exe`，Linux x86-64 参见 [Linux 指南](../linux.md)。从源码运行时使用 Node.js 22.18+ 或 24，在根目录依次执行 `npm ci`、`npm run dev`，访问 <http://localhost:6002/zh>。

打开「芯片绘图」，选择「TSV 阵列」，设置 3 行 4 列，点击「生成可编辑阵列」。用「文件」保存整份图纸。重开后可再次调整间距和信号。

## 内置 Copilot

右侧「聊天记录」可搜索会话。空闲时点新对话可以共用当前图纸。生成中可继续输入、停止并发送、编辑最后一条提问或另开一个独立画布并行工作。切换历史会话前会提示停止当前回复。

输入 `/compact` 可精简后续请求携带的旧记录。上下文超限后重试长输入时，自备模型可能额外调用最多八次进行分段摘要，请核对关键数字和约束。远程模型可能接收提问、附件及图纸上下文。

- [芯片工作台](chip-workbench.md) · [数字电路](circuit-workbench.md) · [模块库](circuit-library.md)
- [Windows 使用说明](chip-desktop.md) · [MCP 接入](../../packages/mcp-server/README.md)
- [使用帮助 Skill](../../skills/chip-ai-draw-help/SKILL.md) · [绘图 Skill](../../skills/chip-ai-draw-drawing/SKILL.md)

本项目独立派生自 Next AI Draw.io。新增内容在有权授权的范围内采用 [MITNC-1.0](../../LICENSE)，上游保留 [Apache-2.0](../../LICENSES/Apache-2.0.txt)。详见 [NOTICE](../../NOTICE)。示意图不用于生产签核。
