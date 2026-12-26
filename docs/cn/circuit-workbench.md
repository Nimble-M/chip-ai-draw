# 数字电路工作台

「我的电路库」可以保存画布选区、独立导出模块并分享。界面、程序化格式、内置助手与 MCP 用法见[可编程电路库](circuit-library.md)。

从仓库根目录运行 `bash scripts/run-chip-dev.sh`，打开 `http://localhost:6002/zh`，进入「芯片绘图 → 电路」。已安装 Node.js 22 和依赖的环境也可以直接运行 `npm run dev`。手工绘图可以离线使用。首次安装和构建见仓库 README。

在图形库单击 NAND 可预览外形，再把输入数设为 3。双击缩略图会立即插入；想指定位置，点「在画布上放置」再点画布，按 Esc 取消。「插入同款器件」会继续使用当前参数。自动放置会换行，并把新实例移入视野。默认生成 `NAND1`、`NAND2`……，自定义前缀 `U09` 会续为 `U10`。关闭「自动递增编号」即可重复使用相同标签。

两个可编辑示例可以直接下载，再用「文件 → 打开」查看内部器件及连线。[半加器与带使能寄存器](../../examples/chip/registered-sum.drawio) · [八位列选择与两级读流水线](../../examples/chip/dram-read-path.drawio)

![半加器连接到带使能寄存器的原生画布导出](../../public/registered-sum.png)

## 器件及引脚

| 器件 | 数据端口 | 控制端口与配置 |
| --- | --- | --- |
| AND、NAND、OR、NOR、XOR、XNOR | 2–16 入、1 出 | 使用 draw.io 原有门形，反相类型带输出气泡 |
| NOT、BUF | 1 入、1 出 | 原生缓冲器符号 |
| MUX | 2、4、8 或 16 入、1 出 | 对应 1–4 个独立的单比特选择引脚，S0 为最低位 |
| DFF、REGISTER | D、Q，可选 Q̅ | 上升沿 CLK，可选 RST、SET，REGISTER 还可启用 EN |
| BLOCK | 输入和输出各 0–32 个，至少有一个端口 | 每个引脚可单独设置名称、位宽、边和沿边位置 |
| JUNCTION | 一个可多次连接的双向节点 | 在分支处放置实心圆点，选择网络位宽 |

数据位宽范围为 1–1024。时钟、复位、置位、使能和 MUX 选择脚固定为一位。引脚可重命名，标准器件的位置随符号定义。新图默认隐藏端口文字，圆点和连通关系始终可用。打开「显示端口名」后，多位数据脚会标明总线范围，例如 `D [7:0]`。以前保存的图沿用原有显示设置。器件名称记录其功能，实例标签显示在画布上。DFF 和寄存器是带参数的功能符号。

端口列表显示实例内部稳定的 key。原生引脚图元的 ID 唯一标识这一实例的一只脚。移动、缩放、镜像、旋转和改名都保留该 ID。切换类型时只复用语义相同的 key，例如多输入门的 `in1` 和 `out1`。尝试移除已接线的引脚会列出引脚及导线 ID。先在「导线与扇出」中改接或明确删除受影响的导线，再重新应用。面板和工具都按一次提交记入撤销历史。

## 连线和局部整理

- 从输出圆点拖至输入圆点可以吸附接线。多选一个源和若干接收器，在「导线与扇出」点「从选区推荐端点」，核对起点、目标后点「连接端口」。推荐按方向、位宽、距离和占用情况选脚，也可手动指定。反馈显示实际连接数。
- 自动导线按正交路径避开器件。移动器件或整理布局后会重新走线，手动折点可继续编辑。旧图或手工走线可在「编辑导线」中选中后点「恢复自动避障」，替换这根线的折点。若器件或端口互相压住、无法引出导线，「连接提示」会标出问题。
- 分支使用共同的原生端口或 JUNCTION。仅有几何交叉的两根线各自独立。位宽冲突、驱动方向可疑和多个驱动会显示在「连接提示」中，便于核对专业表达。
- 框选或多选器件后，使用「选区整理」左对齐、顶对齐、水平／垂直等距或按信号流从左到右排列。「整理范围」可选自动、仅选区或当前图层。自动模式下，多选时整理选区，选中一个模块时整理其内部，单选器件或无选区时可整理同层。按钮反馈移动数。锁定对象保留位置。反馈环从现有顺序中选取排列起点，显式布线折点保留供继续调整。
- 「复制选定实例」复制实例、子图元和所选实例之间的导线，在右侧放置新副本。画布的复制、粘贴和撤销快捷键也可使用。多选后可以批量设置数据位宽。

## 模块与手工编辑

| 模板 | 外部引脚 | 内部结构 |
| --- | --- | --- |
| 半加器 `half-adder` | A、B → SUM、CARRY | XOR、AND |
| 全加器 `full-adder` | A、B、CIN → SUM、COUT | 两个 XOR、两个 AND、一个 OR |
| 带使能寄存器 `enabled-register` | D、EN、CLK → Q | MUX 与 DFF，Q 反馈到 MUX 的 D0 |
| 行地址预译码 `row-decoder-2to4` | A0、A1 → WL0…WL3 | 两个反相器和四个与门，A0 是低位 |
| 四选一列数据选择 `column-select-4to1` | D0…D3、S0、S1 → DQ | 三个 MUX 组成两级选择树，S0 是低位 |
| 掩码写入位片 `masked-write-lane` | D、MASK、WE、CLK → Q | 上升沿时，WE 有效且 MASK 为低才装入 |
| 两级读流水线 `read-pipeline` | DQ、CLK → RDATA | 两级同一时钟的 DFF |
| 字节偶校验 `byte-parity` | D0…D7 → PAR | 七个 XOR，输入有奇数个 1 时输出 1 |
| 命令片选门控 `command-gate` | CS_N、VALID、ACT、READ、WRITE → 三路使能 | 片选为低且 VALID 有效时放行相应命令 |

「插入电路模块」会显示实际接线预览。默认隐藏模块边框和端口文字，两项可以分别开启。边框隐藏时仍可通过「电路对象」选择整个模块。加法器默认一位，增大位宽得到并行的独立位片。带使能寄存器默认八位。模块边界引脚直接作为内外两侧导线的端点，可以在 GUI 或工具中改变映射。内部器件、样式、原生连线和折点可分别编辑。

这些存储器模板用于表达数字功能和连通关系。模板选择参考了公开的 HBM 行列访问、掩码与数据保护信号，逻辑门沿用编辑器的原生门形，MUX 以可编辑矢量模具绘制，以便单独控制端口文字。[Micron HBM2E 技术说明](https://tw.micron.com/content/dam/micron/global/public/products/technical-marketing-brief/micron-hbm2e-memory-wp.pdf) · [AMD HBM 控制器功能](https://docs.amd.com/r/en-US/pg276-axi-hbm/Features) · [draw.io 电路与逻辑图示例](https://www.drawio.com/docs/diagram-types/#circuit-and-logic-diagrams)

修改模块位宽只更新继承该参数的现存器件和数据引脚。手工改动的成员位宽、独立引脚位宽、重命名、移动、增加的器件、删除或改接的导线都保留。重新取得模板初始结构时，选择模板再插入一个新实例。模块副本使用独立 ID 和自身的内部连线。

## 内置助手和 MCP

例如向内置助手输入「插入一个 8 位带使能寄存器，把选中的门输出接到 EN，保留我已有的连线」。工具可读取同页的原生拓扑。外部 MCP 在自己的预览中工作。桌面与该预览之间，通过完整的 `.drawio` 文件按顺序交接。在实时 MCP 预览中手工编辑后，再调用工具会先读取画布现状。

1. 外部客户端先调用 `start_session`，需要时用 `load_diagram` 打开文件；多页图通过 `list_pages` 选择同一 `page_id`。
2. `inspect_circuit({"catalog":true})` 返回类型和模板约束、实例、引脚、导线端点、连通网络（ports、wires、drivers）、提示以及页修订号。用 `id` 可以只查一个实例、引脚或导线。
3. `edit_circuit` 接收一批顺序操作。下面是创建并连线的完整工具参数。已有图的读后写操作还应传入刚查询的 `expected_revision`。同批内可以用 `@名称` 引用前一步新建的实例。

```json
{
  "operations": [
    {"op":"create","as":"@gate","config":{"type":"NAND","inputs":3},"label":"U1"},
    {"op":"insert_module","as":"@reg","template":"enabled-register","bits":8},
    {"op":"connect","source":{"device":"@gate","pin":"out1"},"target":{"device":"@reg","pin":"en"},"label":"LOAD"}
  ]
}
```

`create` 与 `insert_module` 接受 `numbered` 和 `showPinNames`。工具显式传标签时默认原样使用，传 `numbered:true` 可按同层前缀续号。模块支持 `frame:true` 显示边框。对已有自动导线指定折点可改为手动，传 `points:[]` 可恢复自动避障。

`configure` 修改器件，`configure_module` 增量修改模块；`wire` 可修改端点、标签及折点，`delete_wire` 删除指定导线。端点可以直接传实际引脚 ID。`layout` 需要显式传入 `ids` 或 `module`，`duplicate` 会返回新旧 ID 映射。参数错误会指出出错的操作或字段，任何一步失败都保留原图。修订过期时重新检查再提交。在外部 MCP 中以 `export_diagram` 保存完整图纸时传 `path` 和 `format:"drawio"`。桌面重新打开即可继续编辑。

原生文件保存图元、端口、逻辑参数和端点映射。SVG、PNG 适合交付视图。原有普通电路符号照常打开，专用面板管理用本工作台新建的带语义器件。工作台验证范围为图形编辑与连通关系。

## 复现开发验证

Windows 从 WSL 或其他 UNC 共享目录启动时，程序会从原目录复制已有浏览器数据库到本机，再保存对话。原始资料保留，升级时关闭旧窗口并将新 EXE 放在原目录。正常浏览器版沿用该浏览器的站点存储。保存异常时，可先通过「文件 → 保存 .drawio」保存图纸。

在仓库根目录使用 Node.js 22。首次分别在根目录和 `packages/mcp-server` 安装依赖。跨入口测试会通过 stdio 启动实际构建的 MCP 服务；浏览器中的聊天请求使用固定工具调用流，可不带模型凭据重复执行。

```sh
npm ci
npm --prefix packages/mcp-server ci
npx playwright install chromium
npm --prefix packages/mcp-server run build
npm run check
npm test -- --run
npm --prefix packages/mcp-server test
npm run build
npx playwright test tests/e2e/circuit.spec.ts tests/e2e/chip-workbench.spec.ts --workers=2
npm --prefix packages/mcp-server run test:e2e
```

电路浏览器用例包含 GUI 与 MCP 文件交接、内置助手调用、真实鼠标吸附、原生镜像和旋转、复制粘贴、撤销重做、局部布局、SVG/PNG 导出与重新打开。中等规模用例会输出放置 97 个器件、连接 88 根线，以及整理其中 96 个器件所用的时间。实际模型验收可在工作台连接所用供应商，发送上面的寄存器示例，检查工具回执和画布端点。
