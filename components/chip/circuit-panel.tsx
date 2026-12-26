"use client"

import {
    cloneElement,
    type ReactElement,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from "react"
import { placeCircuitOnCanvas } from "@/lib/drawio/editor-bridge"
import {
    type DeviceConfig,
    deviceConfig,
    deviceDefinition,
    devicePins,
    type Pin,
} from "@/packages/chip-core/circuit-devices.ts"
import {
    CircuitGraph,
    circuitSnapshot,
} from "@/packages/chip-core/circuit-graph.ts"
import {
    type CircuitOperation,
    type DevicePatch,
    type DeviceType,
    defaultModuleBits,
    deviceTypes,
    fixedModuleBits,
    type ModuleType,
    moduleCatalog,
    type PinEdit,
    type Side,
} from "@/packages/chip-core/circuit-schema.ts"
import { openPage } from "@/packages/chip-core/xml.ts"
import {
    CircuitLibraryPanel,
    type LibraryAction,
} from "./circuit-library-panel"
import { CircuitPreview, DevicePalette } from "./circuit-preview"
import { ModuleGallery } from "./module-gallery"

type Snapshot = ReturnType<typeof circuitSnapshot>
type Device = Snapshot["devices"][number]
type Module = Snapshot["modules"][number]
type Apply = (
    ops: CircuitOperation[],
    baseline?: Device | Module | Snapshot["wires"][number],
) => Promise<Record<string, unknown>[] | undefined>
const field =
    "mt-1 w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-xs"
const button =
    "rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-40"
const primary =
    "rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
function Field({
    title,
    children,
}: {
    title: string
    children: ReactElement<{ id?: string }>
}) {
    const id = useId()
    return (
        <div className="min-w-0">
            <label
                htmlFor={id}
                className="block text-[11px] text-muted-foreground"
            >
                {title}
            </label>
            {cloneElement(children, { id })}
        </div>
    )
}
const sideNames: Record<Side, string> = {
    left: "左",
    right: "右",
    top: "上",
    bottom: "下",
}
type EditablePin = Pick<
    Pin,
    "key" | "name" | "bits" | "direction" | "role" | "side" | "position"
>
function Pins({
    pins,
    edits,
    setEdits,
    free,
}: {
    pins: EditablePin[]
    edits: PinEdit[]
    setEdits: (v: PinEdit[]) => void
    free: boolean
}) {
    const update = (key: string, changes: Partial<PinEdit>) =>
        setEdits([
            ...edits.filter((p) => p.key !== key),
            { ...edits.find((p) => p.key === key), key, ...changes },
        ])
    return (
        <details className="rounded-md border border-border p-2">
            <summary className="cursor-pointer text-xs">
                端口属性（{pins.length}）
            </summary>
            <div className="mt-2 space-y-3">
                {pins.map((pin) => {
                    const p = {
                        ...pin,
                        ...edits.find((v) => v.key === pin.key),
                    }
                    return (
                        <div key={p.key}>
                            <Field
                                title={
                                    p.key +
                                    " · " +
                                    p.direction +
                                    " · " +
                                    p.role +
                                    " · " +
                                    p.bits +
                                    " bit"
                                }
                            >
                                <input
                                    aria-label={"端口名称 " + p.key}
                                    className={field}
                                    value={p.name}
                                    onChange={(e) =>
                                        update(p.key, { name: e.target.value })
                                    }
                                />
                            </Field>
                            {free && (
                                <div className="mt-1 grid grid-cols-3 gap-1">
                                    <Field title="位宽">
                                        <input
                                            aria-label={"端口位宽 " + p.key}
                                            className={field}
                                            type="number"
                                            disabled={p.role !== "data"}
                                            min={1}
                                            max={1024}
                                            value={p.bits}
                                            onChange={(e) =>
                                                update(p.key, {
                                                    bits: Number(
                                                        e.target.value,
                                                    ),
                                                })
                                            }
                                        />
                                    </Field>
                                    <Field title="边">
                                        <select
                                            aria-label={"端口边 " + p.key}
                                            className={field}
                                            value={p.side}
                                            onChange={(e) =>
                                                update(p.key, {
                                                    side: e.target
                                                        .value as Side,
                                                })
                                            }
                                        >
                                            {Object.entries(sideNames).map(
                                                ([k, v]) => (
                                                    <option key={k} value={k}>
                                                        {v}
                                                    </option>
                                                ),
                                            )}
                                        </select>
                                    </Field>
                                    <Field title="相对位置">
                                        <input
                                            aria-label={"端口位置 " + p.key}
                                            className={field}
                                            type="number"
                                            min={0}
                                            max={1}
                                            step={0.05}
                                            value={p.position}
                                            onChange={(e) =>
                                                update(p.key, {
                                                    position: Number(
                                                        e.target.value,
                                                    ),
                                                })
                                            }
                                        />
                                    </Field>
                                </div>
                            )}
                        </div>
                    )
                })}
            </div>
        </details>
    )
}
function DeviceForm({
    device,
    apply,
    onCreated,
    parent,
    numbered,
    setNumbered,
    defaultPins,
    setDefaultPins,
    parentOrigin,
}: {
    device?: Device
    apply: Apply
    onCreated: (id: string) => void
    parent?: string
    numbered: boolean
    setNumbered: (b: boolean) => void
    defaultPins: boolean
    setDefaultPins: (b: boolean) => void
    parentOrigin?: { x: number; y: number }
}) {
    const [config, setConfig] = useState<DeviceConfig>(
        device?.config ?? deviceConfig({ type: "AND" }),
    )
    const [name, setName] = useState(device?.name ?? ""),
        [label, setLabel] = useState(device?.label ?? "")
    const [rotation, setRotation] = useState(device?.rotation ?? 0),
        [mirrorX, setMirrorX] = useState(device?.mirrorX ?? false),
        [mirrorY, setMirrorY] = useState(device?.mirrorY ?? false)
    const [edits, setEdits] = useState<PinEdit[]>([])
    const [showPins, setShowPins] = useState(
        device?.showPinNames ?? defaultPins,
    )
    const [placing, setPlacing] = useState(false)
    const placement = useRef<(() => void) | null>(null)
    useEffect(
        () => () => {
            placement.current?.()
        },
        [],
    )
    const changeType = (type: DeviceType) => {
        if (type === config.type) return
        setConfig(deviceConfig({ type }, config))
        setEdits([])
        if (name === config.type) setName(type)
        if (!device || new RegExp("^" + config.type + "[0-9]*$").test(label))
            setLabel("")
    }
    const def = deviceDefinition(config.type)
    const pins = devicePins(config).map((p) => {
        const saved = device?.pins.find((s) => s.key === p.key)
        return saved
            ? {
                  ...p,
                  name: saved.name,
                  bits:
                      def.individualPins && !saved.inherited
                          ? saved.bits
                          : p.bits,
                  ...(def.individualPins
                      ? { side: saved.side, position: saved.position }
                      : {}),
              }
            : p
    })
    const insertionPins: PinEdit[] = device
        ? pins.map((p) => ({
              key: p.key,
              name: p.name,
              ...(def.individualPins
                  ? {
                        ...(device.pins.find((s) => s.key === p.key)
                            ?.inherited === false
                            ? { bits: p.bits }
                            : {}),
                        side: p.side,
                        position: p.position,
                    }
                  : {}),
              ...edits.find((edit) => edit.key === p.key),
          }))
        : edits
    const patch = (change: DevicePatch) => setConfig({ ...config, ...change })
    const submit = async (
        insert: boolean,
        position?: { x: number; y: number },
    ) => {
        const cfg: DevicePatch = {
            type: config.type,
            bits: config.bits,
            inputs: config.inputs,
            outputs: config.outputs,
        }
        for (const k of def.controls as (
            | "reset"
            | "set"
            | "enable"
            | "invertedOutput"
        )[])
            cfg[k] = config[k]
        if (!insert && device && config.bits === device.config.bits)
            delete cfg.bits
        const data = {
            config: cfg,
            name: name || undefined,
            label: label || (!insert && device ? "" : undefined),
            showPinNames: showPins,
            rotation,
            mirrorX,
            mirrorY,
            pins: edits,
        }
        const outcome = await apply(
            [
                !insert && device
                    ? { op: "configure", id: device.id, ...data }
                    : {
                          op: "create",
                          ...data,
                          config: { ...cfg, type: config.type },
                          numbered,
                          pins: insertionPins,
                          parent:
                              device?.parent && parentOrigin
                                  ? device.parent
                                  : parent,
                          ...position,
                      },
            ],
            !insert ? device : undefined,
        )
        if (insert && outcome?.[0]?.id) onCreated(String(outcome[0].id))
    }
    const controlNames: Record<string, string> = {
        reset: "复位 RST",
        set: "置位 SET",
        enable: "使能 EN",
        invertedOutput: "反相输出 Q̅",
    }
    return (
        <div className="space-y-2">
            <DevicePalette
                selected={config.type}
                onPick={changeType}
                onInsert={() => submit(true)}
                onDropType={async (t, x, y) => {
                    const pos = {
                        x: x - (parentOrigin?.x ?? 0),
                        y: y - (parentOrigin?.y ?? 0),
                    }
                    if (t === config.type) {
                        await submit(true, pos)
                        return
                    }
                    const r = await apply([
                        {
                            op: "create",
                            config: { type: t, bits: config.bits },
                            numbered,
                            showPinNames: showPins,
                            parent:
                                device?.parent && parentOrigin
                                    ? device.parent
                                    : parent,
                            ...pos,
                        },
                    ])
                    if (r?.[0]?.id) onCreated(String(r[0].id))
                }}
            />
            <p className="text-xs text-muted-foreground">
                单击符号预览，双击插入，也可直接拖到画布。选择「在画布上放置」可指定位置。
            </p>
            <Field title="器件类型">
                <select
                    className={field}
                    value={config.type}
                    onChange={(e) => changeType(e.target.value as DeviceType)}
                >
                    {deviceTypes.map((t) => (
                        <option key={t}>{t}</option>
                    ))}
                </select>
            </Field>
            <div
                className="rounded-md border border-border bg-white p-2"
                data-testid="circuit-live-preview"
            >
                <CircuitPreview
                    alt="当前器件预览"
                    operation={{
                        op: "create",
                        config: {
                            type: config.type,
                            inputs: config.inputs,
                            outputs: config.outputs,
                            bits: config.bits,
                            ...Object.fromEntries(
                                deviceDefinition(config.type).controls.map(
                                    (k) => [k, config[k as keyof DeviceConfig]],
                                ),
                            ),
                        },
                        label: label || config.type,
                        numbered: false,
                        rotation,
                        mirrorX,
                        mirrorY,
                        showPinNames: showPins,
                        pins: insertionPins,
                    }}
                />
            </div>
            <div className="grid grid-cols-2 gap-2">
                <Field title="器件名称">
                    <input
                        className={field}
                        value={name}
                        placeholder={config.type}
                        onChange={(e) => setName(e.target.value)}
                    />
                </Field>
                <Field title="实例标签">
                    <input
                        className={field}
                        value={label}
                        placeholder={config.type}
                        onChange={(e) => setLabel(e.target.value)}
                    />
                </Field>
            </div>
            <div className="grid grid-cols-3 gap-2">
                {(["inputs", "outputs"] as const).map((key) => (
                    <Field
                        key={key}
                        title={key === "inputs" ? "数据输入数" : "数据输出数"}
                    >
                        <select
                            className={field}
                            disabled={
                                (key === "inputs"
                                    ? def.inputCounts
                                    : def.outputCounts
                                ).length === 1
                            }
                            value={config[key]}
                            onChange={(e) => {
                                patch({ [key]: Number(e.target.value) })
                                setEdits(
                                    edits.filter((p) =>
                                        devicePins({
                                            ...config,
                                            [key]: Number(e.target.value),
                                        }).some((pin) => pin.key === p.key),
                                    ),
                                )
                            }}
                        >
                            {(key === "inputs"
                                ? def.inputCounts
                                : def.outputCounts
                            ).map((n) => (
                                <option key={n}>{n}</option>
                            ))}
                        </select>
                    </Field>
                ))}
                <Field title="数据位宽">
                    <input
                        className={field}
                        type="number"
                        min={1}
                        max={1024}
                        value={config.bits}
                        onChange={(e) =>
                            patch({ bits: Number(e.target.value) })
                        }
                    />
                </Field>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
                {def.controls.map((k) => (
                    <label key={k}>
                        <input
                            type="checkbox"
                            checked={Boolean(config[k as keyof DeviceConfig])}
                            onChange={(e) => patch({ [k]: e.target.checked })}
                        />{" "}
                        {controlNames[k]}
                    </label>
                ))}
            </div>
            <div className="flex items-end gap-3 text-xs">
                <Field title="旋转角度">
                    <input
                        className={field}
                        type="number"
                        min={-360}
                        max={360}
                        step={1}
                        value={rotation}
                        onChange={(e) => setRotation(Number(e.target.value))}
                    />
                </Field>
                <label className="shrink-0">
                    <input
                        type="checkbox"
                        checked={mirrorX}
                        onChange={(e) => setMirrorX(e.target.checked)}
                    />{" "}
                    水平镜像
                </label>
                <label className="shrink-0">
                    <input
                        type="checkbox"
                        checked={mirrorY}
                        onChange={(e) => setMirrorY(e.target.checked)}
                    />{" "}
                    垂直镜像
                </label>
            </div>
            {pins.length > 0 && (
                <Pins
                    pins={pins}
                    edits={edits}
                    setEdits={setEdits}
                    free={def.individualPins}
                />
            )}
            <div className="flex flex-wrap gap-3 text-xs">
                <label>
                    <input
                        type="checkbox"
                        checked={numbered}
                        onChange={(e) => setNumbered(e.target.checked)}
                    />{" "}
                    自动递增编号
                </label>
                <label>
                    <input
                        type="checkbox"
                        checked={showPins}
                        onChange={(e) => {
                            setShowPins(e.target.checked)
                            setDefaultPins(e.target.checked)
                        }}
                    />{" "}
                    显示端口名
                </label>
            </div>
            <div className="flex flex-wrap gap-2">
                <button
                    type="button"
                    className={primary}
                    onClick={() => submit(true)}
                >
                    {device ? "插入同款器件" : "插入器件"}
                </button>
                <button
                    type="button"
                    className={button}
                    onClick={() => {
                        if (placing) {
                            placement.current?.()
                            setPlacing(false)
                            return
                        }
                        placement.current = placeCircuitOnCanvas(
                            (x, y) => {
                                setPlacing(false)
                                void submit(true, {
                                    x: x - (parentOrigin?.x ?? 0),
                                    y: y - (parentOrigin?.y ?? 0),
                                })
                            },
                            () => setPlacing(false),
                        )
                        setPlacing(!!placement.current)
                    }}
                >
                    {placing ? "取消放置" : "在画布上放置"}
                </button>
                {device && (
                    <button
                        type="button"
                        className={button}
                        onClick={() => submit(false)}
                    >
                        应用器件修改
                    </button>
                )}
            </div>
            {placing && (
                <p className="text-xs" role="status">
                    点击画布放置器件。Esc 取消。
                </p>
            )}
        </div>
    )
}
function ModuleForm({ module, apply }: { module: Module; apply: Apply }) {
    const [bits, setBits] = useState(module.bits),
        [label, setLabel] = useState(module.label),
        [pins, setPins] = useState<PinEdit[]>([])
    const [frame, setFrame] = useState(module.frame),
        [showPins, setShowPins] = useState(module.showPinNames)
    return (
        <div className="space-y-2">
            <p className="text-xs">
                {module.libraryId
                    ? module.libraryId + "@" + module.libraryVersion
                    : moduleCatalog[module.template as ModuleType]}
            </p>
            <Field title="模块实例标签">
                <input
                    className={field}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                />
            </Field>
            <Field title="模块数据位宽">
                <input
                    className={field}
                    type="number"
                    min={1}
                    max={1024}
                    value={bits}
                    disabled={
                        module.parameterized === false ||
                        fixedModuleBits(module.template as ModuleType)
                    }
                    onChange={(e) => setBits(Number(e.target.value))}
                />
            </Field>
            <div className="flex flex-wrap gap-3 text-xs">
                <label>
                    <input
                        type="checkbox"
                        checked={frame}
                        onChange={(e) => setFrame(e.target.checked)}
                    />{" "}
                    显示模块边框
                </label>
                <label>
                    <input
                        type="checkbox"
                        checked={showPins}
                        onChange={(e) => setShowPins(e.target.checked)}
                    />{" "}
                    显示模块端口名
                </label>
            </div>
            <Pins pins={module.pins} free edits={pins} setEdits={setPins} />
            <button
                className={primary}
                type="button"
                onClick={() =>
                    apply(
                        [
                            {
                                op: "configure_module",
                                id: module.id,
                                frame,
                                showPinNames: showPins,
                                bits,
                                label,
                                pins,
                            },
                        ],
                        module,
                    )
                }
            >
                应用模块修改
            </button>
        </div>
    )
}
const modeLabels = {
    flow: "按信号流排列",
    "align-x": "左对齐",
    "align-y": "顶对齐",
    "distribute-x": "水平等距",
    "distribute-y": "垂直等距",
} as const
function Wiring({
    data,
    apply,
    selected,
    picked,
}: {
    data: Snapshot
    apply: Apply
    selected: string
    picked: string[]
}) {
    const [wireId, setWire] = useState(""),
        [source, setSource] = useState(""),
        [targets, setTargets] = useState<string[]>([]),
        [label, setLabel] = useState("")
    const wire = data.wires.find((w) => w.id === wireId)
    const [notice, setNotice] = useState("")
    const instances = [...data.devices, ...data.modules]
    const ownerOf = (id: string) =>
        instances.find((d) => d.id === id || d.pins.some((p) => p.id === id))
    const pickedOwners = [
        ...new Set(picked.map(ownerOf).filter((d) => d !== undefined)),
    ]
    const sourceOwner = ownerOf(source)
    const suggest = (chooseSource: boolean) => {
        const ordered = [...instances].sort((a, b) => a.x - b.x || a.y - b.y)
        const selectedInput =
            chooseSource && pickedOwners.length === 1
                ? (pickedOwners[0].pins.find(
                      (p) => p.direction === "in" && picked.includes(p.id),
                  ) ??
                  (pickedOwners[0].pins.every((p) => p.direction === "in")
                      ? pickedOwners[0].pins.find(
                            (p) =>
                                !data.wires.some(
                                    (w) =>
                                        w.source === p.id || w.target === p.id,
                                ),
                        )
                      : undefined))
                : undefined
        if (selectedInput) {
            const target = pickedOwners[0]
            const output = ordered
                .filter((d) => d.id !== target.id && d.parent === target.parent)
                .sort(
                    (a, b) =>
                        Math.hypot(a.x - target.x, a.y - target.y) -
                        Math.hypot(b.x - target.x, b.y - target.y),
                )
                .flatMap((d) => d.pins)
                .find(
                    (p) =>
                        p.direction !== "in" && p.bits === selectedInput.bits,
                )
            const free = !data.wires.some(
                (w) =>
                    w.source === selectedInput.id ||
                    w.target === selectedInput.id,
            )
            return {
                from: output?.id ?? "",
                to: free && output ? [selectedInput.id] : [],
            }
        }
        const origin = chooseSource
            ? (pickedOwners.find((d) =>
                  d.pins.some(
                      (p) => picked.includes(p.id) && p.direction !== "in",
                  ),
              ) ??
              pickedOwners[0] ??
              ordered.find((d) => !data.modules.some((m) => m.id === d.parent)))
            : sourceOwner
        const output = chooseSource
            ? (origin?.pins.find(
                  (p) => picked.includes(p.id) && p.direction !== "in",
              ) ??
              origin?.pins.find((p) => p.direction === "out") ??
              origin?.pins.find((p) => p.direction === "inout"))
            : origin?.pins.find((p) => p.id === source)
        if (!output || !origin) return { from: "", to: [] as string[] }
        const candidates = (
            pickedOwners.length > 1
                ? pickedOwners
                : ordered.filter((d) => d.parent === origin.parent)
        ).filter((d) => d.id !== origin.id)
        candidates.sort(
            (a, b) =>
                Math.hypot(a.x - origin.x, a.y - origin.y) -
                Math.hypot(b.x - origin.x, b.y - origin.y),
        )
        const to = candidates.flatMap((d) => {
            const free = d.pins.filter(
                (p) =>
                    p.direction !== "out" &&
                    p.bits === output.bits &&
                    !data.wires.some(
                        (w) => w.source === p.id || w.target === p.id,
                    ),
            )
            const pin =
                free.find((p) => picked.includes(p.id)) ??
                free.find((p) => p.role === "data") ??
                free[0]
            return pin ? [pin.id] : []
        })
        return {
            from: output.id,
            to: pickedOwners.length > 1 ? to : to.slice(0, 1),
        }
    }
    const preset = (chooseSource: boolean) => {
        const s = suggest(chooseSource)
        if (s.from) {
            setWire("")
            setSource(s.from)
            setTargets(s.to)
        }
        setNotice(
            s.to.length
                ? "已选择 " + s.to.length + " 个空闲目标端口，可核对后连接。"
                : "没有匹配的空闲端口。可手动指定端点。",
        )
    }
    useEffect(() => {
        if (wireId) return
        const s = suggest(true)
        if (s.from) {
            setSource(s.from)
            setTargets(s.to)
        }
    }, [picked.join("|"), instances.length, wireId])
    const connect = async () => {
        if (wire) {
            const r = await apply(
                [
                    {
                        op: "wire",
                        id: wire.id,
                        source: source !== wire.source ? source : undefined,
                        target:
                            targets[0] !== wire.target ? targets[0] : undefined,
                        label,
                    },
                ],
                wire,
            )
            if (r) setNotice("已更新导线")
            return
        }
        const dest = [...new Set(targets)].filter(
            (id) =>
                id !== source &&
                !data.wires.some(
                    (w) =>
                        (w.source === source && w.target === id) ||
                        (w.target === source && w.source === id),
                ),
        )
        if (!dest.length) {
            setNotice("所选端口已连接或相同")
            return
        }
        const r = await apply(
            dest.map((target) => ({ op: "connect", source, target, label })),
        )
        if (r) {
            setNotice("已连接 " + r.length + " 个目标端口")
            setTargets([])
        }
    }
    useEffect(() => {
        if (data.wires.some((w) => w.id === selected)) setWire(selected)
    }, [selected, data.wires])
    useEffect(() => {
        if (wire) {
            setSource(wire.source)
            setTargets([wire.target])
            setLabel(wire.label)
        } else setLabel("")
    }, [wire?.id, wire?.source, wire?.target, wire?.label])
    const options = [...data.devices, ...data.modules].map((d) => (
        <optgroup key={d.id} label={(d.label || d.id) + " · " + d.id.slice(-5)}>
            {d.pins.map((p) => (
                <option key={p.id} value={p.id}>
                    {d.label || "●"} / {p.name} · {p.direction} · {p.bits} bit
                </option>
            ))}
        </optgroup>
    ))
    return (
        <details
            open={wire ? true : undefined}
            className="space-y-2 border-t pt-2"
        >
            <summary className="cursor-pointer text-xs font-semibold">
                导线与扇出
            </summary>
            {!wire && (
                <button
                    type="button"
                    className={button}
                    onClick={() => preset(true)}
                >
                    从选区推荐端点
                </button>
            )}
            <Field title="编辑导线">
                <select
                    className={field}
                    value={wire?.id ?? ""}
                    onChange={(e) => setWire(e.target.value)}
                >
                    <option value="">新连接</option>
                    {data.wires.map((w) => (
                        <option key={w.id} value={w.id}>
                            {w.label || w.id}
                        </option>
                    ))}
                </select>
            </Field>
            <Field title="起始端口">
                <select
                    className={field}
                    value={source}
                    onChange={(e) => {
                        setSource(e.target.value)
                        if (!wire) setTargets([])
                    }}
                >
                    <option value="">选择端口</option>
                    {options}
                </select>
            </Field>
            {!wire && source && (
                <button
                    type="button"
                    className={button}
                    onClick={() => preset(false)}
                >
                    匹配空闲输入
                </button>
            )}
            <Field title={wire ? "目标端口" : "目标端口（可多选）"}>
                <select
                    multiple={!wire}
                    size={wire ? 1 : 4}
                    className={field}
                    value={wire ? (targets[0] ?? "") : targets}
                    onChange={(e) =>
                        setTargets(
                            Array.from(
                                e.target.selectedOptions,
                                (o) => o.value,
                            ),
                        )
                    }
                >
                    {options}
                </select>
            </Field>
            {!wire && (
                <p className="text-xs text-muted-foreground">
                    已选 {targets.length} 个目标。按 Ctrl / ⌘
                    可多选，也可从画布选区推荐。
                </p>
            )}
            <Field title="信号名称">
                <input
                    className={field}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                />
            </Field>
            <div className="flex flex-wrap gap-2">
                <button
                    className={button}
                    type="button"
                    disabled={!source || !targets.length}
                    onClick={connect}
                >
                    {wire ? "更新导线" : "连接端口"}
                </button>
                {wire && (
                    <>
                        <button
                            type="button"
                            className={button}
                            onClick={async () => {
                                if (
                                    await apply(
                                        [
                                            {
                                                op: "wire",
                                                id: wire.id,
                                                points: [],
                                            },
                                        ],
                                        wire,
                                    )
                                )
                                    setNotice("已恢复自动避障布线")
                            }}
                        >
                            恢复自动避障
                        </button>
                        <button
                            type="button"
                            className={button}
                            onClick={() =>
                                apply(
                                    [{ op: "delete_wire", id: wire.id }],
                                    wire,
                                )
                            }
                        >
                            删除此导线
                        </button>
                    </>
                )}
            </div>
            {notice && (
                <p role="status" className="text-xs">
                    {notice}
                </p>
            )}
        </details>
    )
}
export function CircuitPanel({
    xml,
    pageId,
    ids,
    disabled,
    apply,
    libraryAction,
}: {
    xml: string
    pageId: string | null
    ids: string[]
    disabled: boolean
    apply: Apply
    libraryAction: LibraryAction
}) {
    const data = useMemo<Snapshot>(() => {
        try {
            return circuitSnapshot(new CircuitGraph(openPage(xml, pageId).root))
        } catch {
            return {
                devices: [],
                modules: [],
                wires: [],
                nets: [],
                warnings: [],
            }
        }
    }, [xml, pageId])
    const [numbered, setNumbered] = useState(true),
        [defaultPins, setDefaultPins] = useState(false),
        [frame, setFrame] = useState(false),
        [modulePins, setModulePins] = useState(false)
    const [scope, setScope] = useState<"auto" | "page" | "selected">("auto"),
        [layoutNote, setLayoutNote] = useState("")
    const [id, setId] = useState(""),
        [parent, setParent] = useState(""),
        [template, setTemplate] = useState<ModuleType>("half-adder"),
        [bits, setBits] = useState(1)
    const instances = [...data.devices, ...data.modules]
    const owners = [
        ...new Set(
            ids
                .map(
                    (i) =>
                        instances.find(
                            (d) => d.id === i || d.pins.some((p) => p.id === i),
                        )?.id,
                )
                .filter((i): i is string => !!i),
        ),
    ]
    const picked = owners.join("|")
    useEffect(() => {
        if (picked) setId(picked.split("|")[0])
    }, [picked])
    const device = data.devices.find((d) => d.id === id),
        module = data.modules.find((m) => m.id === id)
    const [batchBits, setBatchBits] = useState(1)
    const targets = owners.length > 1 ? owners : device || module ? [id] : []
    const selectedGroup =
        scope === "auto" && owners.length <= 1 && module ? module : undefined
    let rootParent = device?.parent ?? module?.parent ?? instances[0]?.parent
    const ancestry = new Set<string>()
    while (rootParent && !ancestry.has(rootParent)) {
        ancestry.add(rootParent)
        const group = data.modules.find((m) => m.id === rootParent)
        if (!group) break
        rootParent = group.parent
    }
    const siblings =
        scope === "page"
            ? rootParent
            : (device?.parent ?? module?.parent ?? rootParent)
    const layoutIds =
        scope === "selected" || (scope === "auto" && owners.length > 1)
            ? owners
            : selectedGroup
              ? selectedGroup.members
              : instances.filter((d) => d.parent === siblings).map((d) => d.id)
    const location = data.modules.find(
        (m) => m.id === (device?.parent ?? parent),
    )
    const arrange = async (mode: keyof typeof modeLabels) => {
        const r = await apply([
            {
                op: "layout",
                mode,
                ...(selectedGroup
                    ? { module: selectedGroup.id }
                    : { ids: layoutIds }),
            },
        ])
        if (r)
            setLayoutNote(
                Number(r[0].moved) > 0
                    ? "已移动 " + r[0].moved + " 个对象"
                    : "当前位置已符合排列条件，或对象已锁定",
            )
    }
    return (
        <fieldset disabled={disabled} className="min-w-0 space-y-3">
            <CircuitLibraryPanel
                ids={ids.length ? ids : targets}
                run={libraryAction}
                insert={async (op) => {
                    const result = await apply([
                        { ...op, numbered, frame, showPinNames: modulePins },
                    ])
                    if (result?.[0]?.id) setId(String(result[0].id))
                }}
            />
            <Field title="电路对象">
                <select
                    className={field}
                    value={device || module ? id : ""}
                    onChange={(e) => setId(e.target.value)}
                >
                    <option value="">新器件</option>
                    {instances.map((d) => (
                        <option key={d.id} value={d.id}>
                            {d.label || d.id} ·{" "}
                            {"config" in d ? d.config.type : "模块"} ·{" "}
                            {d.id.slice(-5)}
                        </option>
                    ))}
                </select>
            </Field>
            {!device && !module && data.modules.length > 0 && (
                <Field title="插入位置">
                    <select
                        className={field}
                        value={parent}
                        onChange={(e) => setParent(e.target.value)}
                    >
                        <option value="">当前图层</option>
                        {data.modules.map((m) => (
                            <option key={m.id} value={m.id}>
                                {m.label}
                            </option>
                        ))}
                    </select>
                </Field>
            )}
            {module ? (
                <ModuleForm
                    key={JSON.stringify(module)}
                    module={module}
                    apply={apply}
                />
            ) : (
                <DeviceForm
                    key={JSON.stringify(device) ?? "new"}
                    device={device}
                    parent={device ? location?.id : parent || undefined}
                    parentOrigin={location}
                    numbered={numbered}
                    setNumbered={setNumbered}
                    defaultPins={defaultPins}
                    setDefaultPins={setDefaultPins}
                    apply={apply}
                    onCreated={setId}
                />
            )}
            {targets.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className={button}
                        onClick={async () => {
                            const r = await apply([
                                { op: "duplicate", ids: targets },
                            ])
                            const copies = r?.[0]?.ids
                            if (Array.isArray(copies)) setId(String(copies[0]))
                        }}
                    >
                        复制选定实例
                    </button>
                    <button
                        type="button"
                        className={button}
                        onClick={() => setId("")}
                    >
                        新建其他器件
                    </button>
                </div>
            )}
            {owners.length > 1 && (
                <div className="flex items-end gap-2">
                    <Field title="选区数据位宽">
                        <input
                            className={field}
                            type="number"
                            min={1}
                            max={1024}
                            value={batchBits}
                            onChange={(e) =>
                                setBatchBits(Number(e.target.value))
                            }
                        />
                    </Field>
                    <button
                        className={button}
                        type="button"
                        onClick={() =>
                            apply(
                                owners.map((id) =>
                                    data.modules.some((m) => m.id === id)
                                        ? {
                                              op: "configure_module",
                                              id,
                                              bits: batchBits,
                                          }
                                        : {
                                              op: "configure",
                                              id,
                                              config: { bits: batchBits },
                                          },
                                ),
                            )
                        }
                    >
                        应用到 {owners.length} 个实例
                    </button>
                </div>
            )}
            <details className="space-y-2 border-t pt-2">
                <summary className="cursor-pointer text-xs font-semibold">
                    插入电路模块
                </summary>
                <ModuleGallery
                    label="电路模板"
                    active={template}
                    items={Object.entries(moduleCatalog).map(
                        ([id, description]) => ({
                            id,
                            title: description.split(" · ")[0],
                            description,
                            operation: {
                                op: "insert_module",
                                template: id as ModuleType,
                                bits:
                                    id === template
                                        ? bits
                                        : defaultModuleBits(id as ModuleType),
                                frame,
                                showPinNames: modulePins,
                                numbered,
                            },
                        }),
                    )}
                    select={(id) => {
                        setTemplate(id as ModuleType)
                        setBits(defaultModuleBits(id as ModuleType))
                    }}
                    drop={async (item, x, y) => {
                        if (item.operation.op !== "insert_module") return
                        const r = await apply([{ ...item.operation, x, y }])
                        if (r?.[0]?.id) setId(String(r[0].id))
                    }}
                />
                <Field title="模块模板">
                    <select
                        className={field}
                        value={template}
                        onChange={(e) => {
                            const t = e.target.value as ModuleType
                            setTemplate(t)
                            setBits(defaultModuleBits(t))
                        }}
                    >
                        {Object.entries(moduleCatalog).map(([key, desc]) => (
                            <option key={key} value={key}>
                                {desc.split(" · ")[0]}
                            </option>
                        ))}
                    </select>
                </Field>
                <div className="rounded-md border border-border bg-white p-2">
                    <CircuitPreview
                        alt="模块接线预览"
                        operation={{
                            op: "insert_module",
                            template,
                            bits,
                            frame,
                            showPinNames: modulePins,
                            numbered: false,
                        }}
                    />
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                    {moduleCatalog[template]}
                </p>
                <Field title="模板数据位宽">
                    <input
                        className={field}
                        type="number"
                        min={1}
                        max={1024}
                        value={bits}
                        disabled={fixedModuleBits(template)}
                        onChange={(e) => setBits(Number(e.target.value))}
                    />
                </Field>
                <div className="flex flex-wrap gap-3 text-xs">
                    <label>
                        <input
                            type="checkbox"
                            checked={frame}
                            onChange={(e) => setFrame(e.target.checked)}
                        />{" "}
                        插入时显示边框
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={modulePins}
                            onChange={(e) => setModulePins(e.target.checked)}
                        />{" "}
                        插入时显示端口名
                    </label>
                </div>
                <button
                    type="button"
                    className={button}
                    onClick={async () => {
                        const r = await apply([
                            {
                                op: "insert_module",
                                template,
                                bits,
                                frame,
                                showPinNames: modulePins,
                                numbered,
                            },
                        ])
                        if (r?.[0]?.id) setId(String(r[0].id))
                    }}
                >
                    插入可编辑模块
                </button>
            </details>
            <Wiring
                data={data}
                apply={apply}
                selected={ids[0] ?? ""}
                picked={ids.length ? ids : id ? [id] : []}
            />
            <details className="space-y-2 border-t pt-2">
                <summary className="cursor-pointer text-xs font-semibold">
                    选区整理
                </summary>
                <Field title="整理范围">
                    <select
                        className={field}
                        value={scope}
                        onChange={(e) => {
                            setScope(e.target.value as typeof scope)
                            setLayoutNote("")
                        }}
                    >
                        <option value="auto">
                            自动 · 选区、模块内部或同层器件
                        </option>
                        <option value="selected">仅画布多选</option>
                        <option value="page">当前图层</option>
                    </select>
                </Field>
                <p className="text-xs text-muted-foreground">
                    {selectedGroup
                        ? "模块内部"
                        : scope === "selected" || owners.length > 1
                          ? "画布选区"
                          : "同层器件"}{" "}
                    · {layoutIds.length} 个对象
                </p>
                <div className="flex flex-wrap gap-1">
                    {Object.entries(modeLabels).map(([mode, title]) => (
                        <button
                            type="button"
                            key={mode}
                            className={button}
                            disabled={
                                layoutIds.length <
                                (mode.startsWith("distribute") ? 3 : 2)
                            }
                            onClick={() =>
                                arrange(mode as keyof typeof modeLabels)
                            }
                        >
                            {title}
                        </button>
                    ))}
                </div>
                {layoutNote && (
                    <p role="status" className="text-xs">
                        {layoutNote}
                    </p>
                )}
            </details>
            {data.warnings.length > 0 && (
                <details className="text-xs text-amber-700">
                    <summary>连接提示（{data.warnings.length}）</summary>
                    {data.warnings.map((w) => (
                        <p key={w.id + w.message}>
                            {w.id} · {w.message}
                        </p>
                    ))}
                </details>
            )}
        </fieldset>
    )
}
