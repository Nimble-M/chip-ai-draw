# Digital circuit workbench

Open the Chip workbench and select Circuit. Click a symbol to preview it, double-click to insert, or use 在画布上放置 to click a canvas location. 插入同款器件 repeats the current configuration. Numbering advances by default (U09 → U10). Disable it to reuse a label. New pin names and module frames are hidden until enabled. Select an existing instance on the canvas or in the object list to edit it. Drag between the visible pin markers to wire devices. [Editable registered-sum example](../../examples/chip/registered-sum.drawio)

![Half adder connected to an enabled register](../../public/registered-sum.png)

## Devices and wiring

AND, NAND, OR, NOR, XOR and XNOR accept 2–16 data inputs and one output. NOT and BUF have one input and one output. MUX accepts 2, 4, 8 or 16 data inputs and exposes one single-bit select pin for each address bit. DFF and REGISTER have D, CLK and Q, optional reset, set and complementary Q. REGISTER also supports an enable input. BLOCK supports 0–32 inputs and outputs each, with at least one pin. Set each custom pin's name, width and location under 端口属性 (Port properties).

Data buses support 1–1024 bits. A wire attaches to a specific native pin ID. Moving, resizing or rotating a device keeps its terminals attached. Decreasing the pin count or changing device type lists any occupied pins that would disappear. Reconnect or delete those wires explicitly before applying the change.

Connect multiple targets from one output in 导线与扇出 (Wiring and fan-out). Use a JUNCTION for a shared branch point. Wire crossings do not create connections. Warnings identify width mismatches, questionable drive directions and multiple drivers. Select sibling devices to align, distribute or arrange them in signal order. Selecting a module arranges its contents. Explicit bends and locked positions are preserved.

## Editable modules

插入电路模块 (Insert circuit module) provides nine editable designs, including a half adder, full adder, enabled register, 2-to-4 row predecoder, 4-to-1 column mux, masked write lane, two-stage read pipeline, byte parity tree and command gate. Automatic wires route around devices when they move. Select a source and several receivers to recommend compatible free pins, then confirm the fan-out. [Editable DRAM read path](../../examples/chip/dram-read-path.drawio) The adders operate on independent bit lanes when wider than one bit. The register uses a multiplexer and a D flip-flop with feedback. Boundary pins are the actual mapping points for internal and external wires. Updating a module's width patches inherited data widths in place. Labels, manual routes, added devices and deleted wires survive. To regenerate a pristine design, insert another instance. Copying a module gives its children and internal wires independent IDs.

## Chat and MCP

Ask the internal assistant to insert an eight-bit enabled register and connect an existing output to EN. External clients can call `inspect_circuit` with `catalog:true` and pass the returned page revision to `edit_circuit`. A batch can create, configure, wire, duplicate and arrange instances in one undoable change. For example, submit `{"operations":[{"op":"insert_module","template":"enabled-register","bits":8}]}`. A failed operation leaves the current diagram intact. The independent MCP preview and desktop exchange complete `.drawio` files. [MCP setup](../../packages/mcp-server/README.md)
