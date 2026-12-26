// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
"use client"

import { CheckCircle2, Cpu, FileUp, Layers, RefreshCw, X } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { useChatEngine } from "@/components/chat/chat-engine"
import { useDiagram } from "@/contexts/diagram-context"
import { useDictionary } from "@/hooks/use-dictionary"
import { browserCircuitLibrary } from "@/lib/circuit-library-store"
import { isSameDocument } from "@/lib/diagram-diff"
import {
    beginPaletteDrag,
    fitOpenedDiagram,
    revealCircuitObject,
} from "@/lib/drawio/editor-bridge"
import {
    CircuitGraph,
    circuitSnapshot,
} from "@/packages/chip-core/circuit-graph.ts"
import {
    ARRAY_PRESETS,
    type ArrayPatch,
    type ArraySpec,
    createArchitecture,
    executeChipTool,
    importChiparch,
    mergeArraySpec,
    newArraySpec,
    parseSiteCsv,
    presetParameters,
    readArraySpec,
    siteKey,
} from "@/packages/chip-core/index.ts"
import { runWorkbenchTool } from "@/packages/chip-core/workbench-tools.ts"
import {
    byId,
    cellId,
    elements,
    openPage,
    parentId,
    serialize,
} from "@/packages/chip-core/xml.ts"
import { useCanvasStore } from "@/stores/canvas-store"
import { useUiStore } from "@/stores/ui-store"
import {
    CircuitLibraryPanel,
    type LibraryAction,
} from "./circuit-library-panel"
import { CircuitPanel } from "./circuit-panel"

const control =
    "mt-1 w-full rounded-lg border border-border bg-background px-2.5 py-2 text-xs outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/10"
const secondary =
    "rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-40"
function Field({ title, children }: { title: string; children: ReactNode }) {
    return (
        <label className="block text-[11px] font-medium text-muted-foreground">
            {title}
            {children}
        </label>
    )
}

function arrayObjects(xml: string, pageId: string | null) {
    try {
        const { root } = openPage(xml, pageId)
        return elements(root)
            .filter((e) => e.getAttribute("chipKind") === "array")
            .map((e) => ({ id: cellId(e), spec: readArraySpec(e) }))
    } catch {
        return []
    }
}
function findSelectedArray(xml: string, pageId: string | null, ids: string[]) {
    try {
        const { root } = openPage(xml, pageId),
            map = byId(root)
        for (const id of ids) {
            let el = map.get(id)
            const seen = new Set<string>()
            while (el && !seen.has(cellId(el))) {
                seen.add(cellId(el))
                if (el.getAttribute("chipKind") === "array") return cellId(el)
                el = map.get(parentId(el))
            }
        }
    } catch {
        /* canvas not ready */
    }
    return null
}
function parseAreas(value: string): ArraySpec["keepouts"] {
    if (!value.trim()) return []
    return value
        .trim()
        .split(/[;\n]+/)
        .map((line) => {
            const nums = line
                .trim()
                .split(/[,，\s]+/)
                .map(Number)
            if (
                nums.length !== 4 ||
                nums.some((n) => !Number.isInteger(n) || n < 1)
            )
                throw new Error(
                    "禁布区域格式：起始行,起始列,行数,列数；每行一个区域",
                )
            return {
                row: nums[0],
                column: nums[1],
                rows: nums[2],
                columns: nums[3],
            }
        })
}
function parseKeys(value: string, spec: ArraySpec) {
    const keys = new Set<string>()
    for (const part of value.split(/[,，;\s]+/).filter(Boolean)) {
        const m = /^r(\d+)c(\d+)(?::r(\d+)c(\d+))?$/i.exec(part)
        if (!m) throw new Error("位置使用 r1c1，区域使用 r1c1:r2c4")
        const r1 = +m[1],
            c1 = +m[2],
            r2 = +(m[3] || m[1]),
            c2 = +(m[4] || m[2])
        if (
            Math.min(r1, r2, c1, c2) < 1 ||
            Math.max(r1, r2) > spec.rows ||
            Math.max(c1, c2) > spec.columns
        )
            throw new Error("位置超出当前阵列")
        for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
            for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++)
                keys.add(siteKey(r, c))
    }
    if (!keys.size) throw new Error("输入位置或先在画布中选择阵列元素")
    return [...keys]
}

export function ChipPanel({
    onClose,
    mobile,
}: {
    onClose: () => void
    mobile: boolean
}) {
    const { workbench: t, chipPanel: labels } = useDictionary()
    const {
        chartXML,
        chartXMLRef,
        fetchDiagramDocument,
        loadDiagram,
        isDrawioReady,
    } = useDiagram()
    const engine = useChatEngine()
    const pageId = useCanvasStore((s) => s.currentPageId),
        selection = useCanvasStore((s) => s.selection)
    const canvasBusy = useCanvasStore((s) => s.isBusy)
    const [tab, setTab] = useState<
        "array" | "architecture" | "circuit" | "library" | "check"
    >("array")
    const [activeId, setActiveId] = useState("")
    const [draft, setDraft] = useState<ArraySpec>(() =>
        newArraySpec(presetParameters("hbm-tsv")),
    )
    const [omittedText, setOmittedText] = useState("")
    const [areasText, setAreasText] = useState("1,10,12,2")
    const [preserve, setPreserve] = useState(true)
    const runningRef = useRef(false)
    const [busy, setBusy] = useState(false),
        [error, setError] = useState("")
    const [issues, setIssues] = useState<
        { code: string; message: string; severity: string }[] | null
    >(null)
    const [mappingKeys, setMappingKeys] = useState(""),
        [signal, setSignal] = useState("")
    const [role, setRole] = useState<
        "signal" | "power" | "ground" | "reserved" | "test"
    >("signal")
    const [namePattern, setNamePattern] = useState("BANK_{n:02d}")
    const [containerLayout, setContainerLayout] = useState("grid")
    const [categoryName, setCategoryName] = useState("")
    const [categoryFill, setCategoryFill] = useState("#DDEDE2")
    const importedSpecRef = useRef<string>("")
    const csvRef = useRef<HTMLInputElement>(null),
        importRef = useRef<HTMLInputElement>(null)
    const objects = useMemo(
        () => arrayObjects(chartXML, pageId),
        [chartXML, pageId],
    )
    const selectedIds = selection.map((s) => s.id)
    const selectedSignature = selectedIds.join("|")
    const selectedArray = useMemo(
        () => findSelectedArray(chartXML, pageId, selectedIds),
        [chartXML, pageId, selectedSignature],
    )
    const current = objects.find((o) => o.id === activeId)
    const currentSerialized = current ? JSON.stringify(current.spec) : ""
    const disabled =
        busy ||
        engine.isBusy ||
        engine.isLeaving ||
        canvasBusy ||
        !isDrawioReady

    const adopt = (spec: ArraySpec) => {
        setDraft(structuredClone(spec))
        setOmittedText(spec.omitted.join(", "))
        setAreasText(
            spec.keepouts
                .map((a) => `${a.row},${a.column},${a.rows},${a.columns}`)
                .join("\n"),
        )
        importedSpecRef.current = JSON.stringify(spec)
    }
    useEffect(() => {
        if (selectedArray) setActiveId(selectedArray)
    }, [selectedArray, selectedSignature])
    useEffect(() => {
        if (currentSerialized) adopt(JSON.parse(currentSerialized))
        else if (activeId) {
            setActiveId("")
            importedSpecRef.current = ""
        }
        setIssues(null)
    }, [activeId, currentSerialized, pageId])
    useEffect(() => {
        try {
            const { root } = openPage(chartXML, pageId),
                map = byId(root)
            const keys = selectedIds
                .map((id) => map.get(id)?.getAttribute("chipKey"))
                .filter(Boolean)
            if (keys.length) setMappingKeys(keys.join(", "))
        } catch {
            /* blank canvas */
        }
    }, [selectedSignature, pageId])

    const patch = <K extends keyof ArraySpec>(key: K, value: ArraySpec[K]) =>
        setDraft((previous) => ({ ...previous, [key]: value }))
    const run = async (
        operation: (
            xml: string,
            targetPage: string | null,
        ) =>
            | { xml: string; changed?: boolean; output?: string }
            | Promise<{ xml: string; changed?: boolean; output?: string }>,
        keepPlacementInView = false,
    ) => {
        if (disabled || runningRef.current) return
        runningRef.current = true
        setBusy(true)
        setError("")
        const diagramId = engine.getDiagramId()
        const targetPage = useCanvasStore.getState().currentPageId
        try {
            const xml = await fetchDiagramDocument()
            if (
                diagramId !== engine.getDiagramId() ||
                targetPage !== useCanvasStore.getState().currentPageId ||
                useCanvasStore.getState().isBusy
            )
                throw new Error("图纸或当前操作已切换，请重试")
            const pending = operation(xml, targetPage)
            const result = await pending
            if (
                result.changed !== false &&
                pending instanceof Promise &&
                !isSameDocument(xml, await fetchDiagramDocument())
            )
                throw new Error("画布在操作期间已更改，请重新读取后再插入。")
            if (
                diagramId !== engine.getDiagramId() ||
                targetPage !== useCanvasStore.getState().currentPageId
            )
                throw new Error("图纸已切换，请重试")
            if (result.changed !== false) {
                const failure = loadDiagram(result.xml, true, "commit", {
                    pageId: targetPage,
                    keepView: true,
                })
                if (failure) throw new Error(failure)
                useUiStore.getState().setHeroDismissed(true)
                // New objects can be outside the current view; opening a file
                // uses this same fit behavior. Parameter edits keep the view.
                const info = result.output ? JSON.parse(result.output) : null
                const inserted = info?.results?.findLast((r: { op: string }) =>
                    [
                        "create",
                        "insert_module",
                        "insert_library",
                        "duplicate",
                    ].includes(r.op),
                )
                if (inserted && !keepPlacementInView)
                    requestAnimationFrame(() => {
                        if (
                            !revealCircuitObject(
                                inserted.id ?? inserted.ids?.[0],
                            )
                        )
                            fitOpenedDiagram()
                    })
                else if (
                    !keepPlacementInView &&
                    (!result.output ||
                        info?.nodeIds ||
                        (info?.array_id && !activeId))
                )
                    requestAnimationFrame(fitOpenedDiagram)
            }
            if (result.output) {
                const info = JSON.parse(result.output)
                if (info.array_id) setActiveId(info.array_id)
                if (info.issues) setIssues(info.issues)
            }
            return result
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
            return undefined
        } finally {
            runningRef.current = false
            setBusy(false)
        }
    }
    const libraryAction: LibraryAction = async (args) => {
        if (args.action === "capture" || args.action === "export_selection")
            return (
                await run((xml, page) =>
                    runWorkbenchTool(
                        "circuit_library",
                        args,
                        xml,
                        page,
                        browserCircuitLibrary,
                    ),
                )
            )?.output
        return (
            await runWorkbenchTool(
                "circuit_library",
                args,
                "",
                null,
                browserCircuitLibrary,
            )
        ).output
    }
    const apply = (position?: { x: number; y: number }) =>
        run((xml, targetPage) => {
            const parameters = {
                ...draft,
                omitted: omittedText.split(/[,，\s]+/).filter(Boolean),
                keepouts: parseAreas(areasText),
            }
            if (!activeId || position)
                return executeChipTool(
                    "create_chip_array",
                    { parameters, ...position },
                    xml,
                    targetPage,
                )
            const live = arrayObjects(xml, targetPage).find(
                (a) => a.id === activeId,
            )
            if (!live) throw new Error("对象已删除，请重新选择")
            if (JSON.stringify(live.spec) !== importedSpecRef.current)
                throw new Error("阵列参数已由其他操作修改，请重新读取后编辑")
            const delta = Object.fromEntries(
                Object.entries(parameters).filter(
                    ([key, value]) =>
                        JSON.stringify(value) !==
                        JSON.stringify(live.spec[key as keyof ArraySpec]),
                ),
            ) as ArrayPatch
            if (delta.assignments?.length) {
                const oldAssignments = new Map(
                    live.spec.assignments.map((a) => [
                        siteKey(a.row, a.column),
                        a,
                    ]),
                )
                delta.assignments = delta.assignments.filter(
                    (a) =>
                        JSON.stringify(a) !==
                        JSON.stringify(
                            oldAssignments.get(siteKey(a.row, a.column)),
                        ),
                )
            }
            return executeChipTool(
                "update_chip_array",
                {
                    array_id: activeId,
                    parameters: delta,
                    preserve_manual_edits: preserve,
                },
                xml,
                targetPage,
            )
        }, !!position)
    const choosePreset = (id: string) => {
        setActiveId("")
        adopt(newArraySpec(presetParameters(id)))
        setError("")
        setIssues(null)
    }
    const changeMode = (mode: ArraySpec["mode"]) =>
        setDraft((previous) => mergeArraySpec(previous, { mode }))
    const numeric = (
        key:
            | "rows"
            | "columns"
            | "pitchX"
            | "pitchY"
            | "width"
            | "height"
            | "originX"
            | "originY"
            | "viewScale",
        title: string,
        min = 0,
    ) => (
        <Field title={title}>
            <input
                className={control}
                type="number"
                step={key === "rows" || key === "columns" ? 1 : "any"}
                min={min}
                aria-label={title}
                value={draft[key]}
                onChange={(e) => patch(key, Number(e.target.value))}
            />
        </Field>
    )
    const architectureAction = (action: string) =>
        run((xml, targetPage) =>
            executeChipTool(
                "edit_chip_architecture",
                {
                    action,
                    ids: selectedIds,
                    pattern: namePattern,
                    layout: containerLayout,
                    category: categoryName || undefined,
                    fill: categoryFill,
                },
                xml,
                targetPage,
            ),
        )

    return (
        <aside
            aria-label={labels.chipPanel}
            data-testid="chip-panel"
            className={
                "flex min-h-0 shrink-0 flex-col overflow-hidden border-border bg-card " +
                (mobile
                    ? "order-last h-[48%] border-t"
                    : "w-[clamp(220px,25vw,326px)] border-r")
            }
        >
            <header className="flex items-center gap-2 border-b border-border px-4 py-3">
                <Cpu className="size-5 text-blue-600" />
                <div className="flex-1">
                    <h2 className="text-sm font-semibold">
                        {labels.chipTitle}
                    </h2>
                    <p className="text-[10px] text-muted-foreground">
                        {labels.chipSubtitle}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg p-1.5 hover:bg-accent"
                    aria-label={labels.closeChip}
                >
                    <X className="size-4" />
                </button>
            </header>
            <button
                type="button"
                disabled={disabled}
                className={secondary + " m-2"}
                onClick={() => {
                    engine.setTargetPage(pageId ?? "")
                    engine.setInput(t.inspectPrompt)
                    useUiStore.getState().setMobileView("chat")
                    useUiStore.getState().focusComposer()
                }}
            >
                {t.inspect}
            </button>
            <nav
                className="flex gap-1 border-b border-border p-2"
                aria-label={labels.chipTools}
            >
                {(
                    [
                        ["array", labels.arrayTab],
                        ["architecture", labels.archTab],
                        ["circuit", labels.circuitTab],
                        ["library", labels.libraryTab],
                        ["check", labels.checkTab],
                    ] as const
                ).map(([id, title]) => (
                    <button
                        type="button"
                        key={id}
                        onClick={() => setTab(id)}
                        aria-pressed={tab === id}
                        className={`flex-1 rounded-lg px-2 py-2 text-xs ${tab === id ? "bg-blue-500/10 font-semibold text-blue-600" : "text-muted-foreground hover:bg-accent"}`}
                    >
                        {title}
                    </button>
                ))}
            </nav>
            <fieldset
                disabled={engine.isLeaving || !isDrawioReady}
                className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4"
            >
                {tab === "library" && (
                    <CircuitLibraryPanel
                        standalone
                        ids={selectedIds}
                        run={libraryAction}
                        insert={async (op) => {
                            await run(
                                (xml, page) =>
                                    runWorkbenchTool(
                                        "edit_circuit",
                                        { operations: [op] },
                                        xml,
                                        page,
                                        browserCircuitLibrary,
                                    ),
                                op.x !== undefined && op.y !== undefined,
                            )
                        }}
                    />
                )}
                {tab === "circuit" && (
                    <CircuitPanel
                        key={pageId}
                        xml={chartXML}
                        pageId={pageId}
                        ids={selectedIds}
                        disabled={disabled}
                        libraryAction={libraryAction}
                        apply={async (operations, baseline) => {
                            const r = await run(
                                (xml, targetPage) => {
                                    if (baseline) {
                                        const current = circuitSnapshot(
                                            new CircuitGraph(
                                                openPage(xml, targetPage).root,
                                            ),
                                            baseline.id,
                                        )
                                        const actual = [
                                            ...current.devices,
                                            ...current.modules,
                                            ...current.wires,
                                        ].find((e) => e.id === baseline.id)
                                        if (
                                            JSON.stringify(actual) !==
                                            JSON.stringify(baseline)
                                        )
                                            throw new Error(
                                                "对象已在画布上修改，请查看最新参数后重试",
                                            )
                                    }
                                    return runWorkbenchTool(
                                        "edit_circuit",
                                        { operations },
                                        xml,
                                        targetPage,
                                        browserCircuitLibrary,
                                    )
                                },
                                operations.some(
                                    (op) =>
                                        "x" in op &&
                                        op.x !== undefined &&
                                        "y" in op &&
                                        op.y !== undefined,
                                ),
                            )
                            return r?.output
                                ? JSON.parse(r.output).results
                                : undefined
                        }}
                    />
                )}
                {tab === "array" && (
                    <>
                        <div className="grid grid-cols-2 gap-2">
                            {ARRAY_PRESETS.map((preset) => (
                                <button
                                    type="button"
                                    key={preset.id}
                                    title={preset.description}
                                    disabled={disabled}
                                    draggable
                                    onDragStart={(e) =>
                                        beginPaletteDrag(
                                            e.nativeEvent,
                                            (x, y) =>
                                                void run(
                                                    (xml, page) =>
                                                        executeChipTool(
                                                            "create_chip_array",
                                                            {
                                                                preset: preset.id,
                                                                x,
                                                                y,
                                                            },
                                                            xml,
                                                            page,
                                                        ),
                                                    true,
                                                ),
                                        )
                                    }
                                    onClick={() => choosePreset(preset.id)}
                                    className={`${secondary} text-left`}
                                    data-testid={`chip-preset-${preset.id}`}
                                >
                                    <Layers className="mr-1.5 inline size-3.5 text-blue-500" />
                                    {preset.id === "tsv"
                                        ? labels.tsv
                                        : preset.id === "hbm-tsv"
                                          ? labels.hbm
                                          : preset.name}
                                </button>
                            ))}
                        </div>
                        <Field title={labels.currentArray}>
                            <select
                                aria-label={labels.currentArray}
                                className={control}
                                value={activeId}
                                onChange={(e) => setActiveId(e.target.value)}
                            >
                                <option value="">{labels.newArray}</option>
                                {objects.map((o) => (
                                    <option key={o.id} value={o.id}>
                                        {o.spec.label} · {o.id}
                                    </option>
                                ))}
                            </select>
                        </Field>
                        <Field title={labels.name}>
                            <input
                                className={control}
                                aria-label={labels.arrayName}
                                value={draft.label}
                                onChange={(e) => patch("label", e.target.value)}
                            />
                        </Field>
                        <div className="grid grid-cols-2 gap-3">
                            <Field title={labels.mode}>
                                <select
                                    aria-label={labels.mode}
                                    className={control}
                                    value={draft.mode}
                                    onChange={(e) =>
                                        changeMode(
                                            e.target.value as ArraySpec["mode"],
                                        )
                                    }
                                >
                                    <option value="schematic">
                                        {labels.schematic}
                                    </option>
                                    <option value="physical">
                                        {labels.physical}
                                    </option>
                                </select>
                            </Field>
                            <Field title={labels.layout}>
                                <select
                                    aria-label={labels.layout}
                                    className={control}
                                    value={draft.layout}
                                    onChange={(e) =>
                                        patch(
                                            "layout",
                                            e.target
                                                .value as ArraySpec["layout"],
                                        )
                                    }
                                >
                                    <option value="grid">{labels.grid}</option>
                                    <option value="staggered">
                                        {labels.stagger}
                                    </option>
                                    <option value="ring">{labels.ring}</option>
                                </select>
                            </Field>
                            <Field title={labels.type}>
                                <select
                                    aria-label={labels.type}
                                    className={control}
                                    value={draft.element}
                                    onChange={(e) =>
                                        patch(
                                            "element",
                                            e.target
                                                .value as ArraySpec["element"],
                                        )
                                    }
                                >
                                    {[
                                        "tsv",
                                        "pad",
                                        "ubump",
                                        "bump",
                                        "ball",
                                        "via",
                                        "contact",
                                    ].map((v) => (
                                        <option key={v} value={v}>
                                            {v === "ubump"
                                                ? "µbump"
                                                : v.toUpperCase()}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Field title={labels.shape}>
                                <select
                                    aria-label={labels.shape}
                                    className={control}
                                    value={draft.shape}
                                    onChange={(e) =>
                                        patch(
                                            "shape",
                                            e.target
                                                .value as ArraySpec["shape"],
                                        )
                                    }
                                >
                                    <option value="ellipse">
                                        {labels.oval}
                                    </option>
                                    <option value="rectangle">
                                        {labels.rectangle}
                                    </option>
                                    <option value="rounded">
                                        {labels.rounded}
                                    </option>
                                </select>
                            </Field>
                            {numeric("rows", labels.rows, 1)}
                            {numeric("columns", labels.columns, 1)}
                            {numeric("pitchX", labels.pitchX, 0.000001)}
                            {numeric("pitchY", labels.pitchY, 0.000001)}
                            {numeric("width", labels.width, 0.000001)}
                            {numeric("height", labels.height, 0.000001)}
                        </div>
                        {draft.mode === "schematic" ? (
                            <p className="rounded-lg bg-blue-500/5 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                                {labels.arrayHelp}
                            </p>
                        ) : (
                            <div className="grid grid-cols-2 gap-3">
                                <Field title={labels.unit}>
                                    <select
                                        aria-label={labels.physicalUnit}
                                        className={control}
                                        value={draft.unit}
                                        onChange={(e) =>
                                            setDraft((p) =>
                                                mergeArraySpec(p, {
                                                    unit: e.target
                                                        .value as ArraySpec["unit"],
                                                }),
                                            )
                                        }
                                    >
                                        <option value="um">µm</option>
                                        <option value="nm">nm</option>
                                        <option value="mm">mm</option>
                                    </select>
                                </Field>
                                <span className="self-end pb-2 text-[10px] text-muted-foreground">
                                    {labels.convert}
                                </span>
                                {numeric("originX", labels.originX, -1e9)}
                                {numeric("originY", labels.originY, -1e9)}
                                {numeric("viewScale", labels.scale, 0.000001)}
                                <p className="self-end pb-2 text-[10px] leading-4 text-muted-foreground">
                                    {labels.scaleNote}
                                </p>
                            </div>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                            <Field title={labels.rotation}>
                                <select
                                    aria-label={labels.rotation}
                                    className={control}
                                    value={draft.rotation}
                                    onChange={(e) =>
                                        patch(
                                            "rotation",
                                            Number(
                                                e.target.value,
                                            ) as ArraySpec["rotation"],
                                        )
                                    }
                                >
                                    {[0, 90, 180, 270].map((v) => (
                                        <option key={v} value={v}>
                                            {v}°
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Field title={labels.number}>
                                <select
                                    aria-label={labels.number}
                                    className={control}
                                    value={draft.numbering}
                                    onChange={(e) =>
                                        patch(
                                            "numbering",
                                            e.target
                                                .value as ArraySpec["numbering"],
                                        )
                                    }
                                >
                                    <option value="row-column">
                                        {labels.rowColumn}
                                    </option>
                                    <option value="sequential">
                                        {labels.sequence}
                                    </option>
                                    <option value="serpentine">
                                        {labels.snake}
                                    </option>
                                </select>
                            </Field>
                        </div>
                        <Field title={labels.prefix}>
                            <input
                                className={control}
                                aria-label={labels.prefix}
                                value={draft.prefix}
                                onChange={(e) =>
                                    patch("prefix", e.target.value)
                                }
                            />
                        </Field>
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                            {(
                                [
                                    ["mirrorX", labels.mirrorX],
                                    ["mirrorY", labels.mirrorY],
                                    ["showLabels", labels.labels],
                                    ["showCoordinates", labels.coords],
                                    ["showLegend", labels.legend],
                                ] as const
                            ).map(([key, title]) => (
                                <label
                                    key={key}
                                    className="flex items-center gap-2"
                                >
                                    <input
                                        type="checkbox"
                                        checked={draft[key]}
                                        onChange={(e) =>
                                            patch(key, e.target.checked)
                                        }
                                    />
                                    {title}
                                </label>
                            ))}
                        </div>
                        <Field title={labels.missingHelp}>
                            <input
                                className={control}
                                aria-label={labels.missing}
                                value={omittedText}
                                onChange={(e) => setOmittedText(e.target.value)}
                            />
                        </Field>
                        <Field title={labels.keepHelp}>
                            <textarea
                                className={`${control} min-h-16 font-mono`}
                                aria-label={labels.keep}
                                value={areasText}
                                onChange={(e) => setAreasText(e.target.value)}
                                placeholder="1,1,2,2"
                            />
                        </Field>
                        <details
                            className="rounded-xl border border-border p-3"
                            open={!!mappingKeys}
                        >
                            <summary className="cursor-pointer text-xs font-medium">
                                {labels.mapColor}
                            </summary>
                            <div className="mt-3 space-y-3">
                                <Field title={labels.siteRange}>
                                    <input
                                        className={control}
                                        aria-label={labels.site}
                                        value={mappingKeys}
                                        onChange={(e) =>
                                            setMappingKeys(e.target.value)
                                        }
                                        placeholder={labels.siteHint}
                                    />
                                </Field>
                                <Field title={labels.signalLabel}>
                                    <input
                                        className={control}
                                        aria-label={labels.signalName}
                                        value={signal}
                                        onChange={(e) =>
                                            setSignal(e.target.value)
                                        }
                                        placeholder="VDD / VSS / DQ…"
                                    />
                                </Field>
                                <Field title={labels.role}>
                                    <select
                                        aria-label={labels.mapRole}
                                        className={control}
                                        value={role}
                                        onChange={(e) =>
                                            setRole(
                                                e.target.value as typeof role,
                                            )
                                        }
                                    >
                                        <option value="signal">
                                            {labels.signal}
                                        </option>
                                        <option value="power">
                                            {labels.power}
                                        </option>
                                        <option value="ground">
                                            {labels.ground}
                                        </option>
                                        <option value="reserved">
                                            {labels.reserved}
                                        </option>
                                        <option value="test">
                                            {labels.test}
                                        </option>
                                    </select>
                                </Field>
                                <button
                                    type="button"
                                    className={secondary}
                                    disabled={disabled}
                                    onClick={() => {
                                        try {
                                            const updates = parseKeys(
                                                mappingKeys,
                                                draft,
                                            ).map((key) => {
                                                const m = /^r(\d+)c(\d+)$/.exec(
                                                    key,
                                                )
                                                if (!m)
                                                    throw Error(
                                                        "Invalid row or column key",
                                                    )
                                                return {
                                                    row: +m[1],
                                                    column: +m[2],
                                                    role,
                                                    ...(signal
                                                        ? { signal }
                                                        : {}),
                                                }
                                            })
                                            setDraft((p) =>
                                                mergeArraySpec(p, {
                                                    assignments: updates,
                                                }),
                                            )
                                            toast.success(
                                                "映射已加入待应用参数",
                                            )
                                        } catch (e) {
                                            setError(
                                                e instanceof Error
                                                    ? e.message
                                                    : String(e),
                                            )
                                        }
                                    }}
                                >
                                    {labels.addMap}
                                </button>
                            </div>
                        </details>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                disabled={disabled}
                                className={secondary}
                                onClick={() => csvRef.current?.click()}
                            >
                                <FileUp className="mr-1 inline size-3.5" />
                                {labels.importMap}
                            </button>
                            <button
                                type="button"
                                className={secondary}
                                disabled={disabled || !draft.assignments.length}
                                onClick={() => patch("assignments", [])}
                            >
                                {labels.clearMap}
                            </button>
                        </div>
                        <p className="text-[10px] leading-4 text-muted-foreground">
                            CSV 表头：row,column,signal,role；精确模式可加
                            x,y。当前映射 {draft.assignments.length} 个位置。
                        </p>
                        {activeId && (
                            <label className="flex items-start gap-2 text-[11px] leading-5">
                                <input
                                    className="mt-1"
                                    type="checkbox"
                                    checked={preserve}
                                    onChange={(e) =>
                                        setPreserve(e.target.checked)
                                    }
                                />
                                {labels.keepEdits}
                            </label>
                        )}
                    </>
                )}
                {tab === "architecture" && (
                    <>
                        <p className="text-xs leading-5 text-muted-foreground">
                            添加 HBM / DRAM
                            功能图，再用画布或对话继续调整。模板表达逻辑结构，数量和连接均可修改。
                        </p>
                        {[
                            ["hbm", "HBM 子系统"],
                            ["dram-bank", "DRAM Bank"],
                            ["soc", "SoC + DRAM"],
                        ].map(([id, name]) => (
                            <button
                                type="button"
                                key={id}
                                draggable
                                title="单击插入或拖到画布"
                                onDragStart={(e) =>
                                    beginPaletteDrag(
                                        e.nativeEvent,
                                        (x, y) =>
                                            void run(
                                                (xml, page) =>
                                                    executeChipTool(
                                                        "place_architecture_preset",
                                                        { preset: id, x, y },
                                                        xml,
                                                        page,
                                                    ),
                                                true,
                                            ),
                                    )
                                }
                                disabled={disabled}
                                className={`${secondary} w-full text-left`}
                                onClick={() =>
                                    run((xml, targetPage) =>
                                        executeChipTool(
                                            "create_chip_architecture",
                                            { preset: id },
                                            xml,
                                            targetPage,
                                        ),
                                    )
                                }
                            >
                                <Cpu className="mr-2 inline size-4" />
                                {name}
                            </button>
                        ))}
                        <button
                            type="button"
                            disabled={disabled}
                            className={`${secondary} w-full`}
                            onClick={() => importRef.current?.click()}
                        >
                            <FileUp className="mr-2 inline size-4" />
                            导入旧版 .chiparch.json
                        </button>
                        <p className="border-t border-border pt-4 text-xs font-medium">
                            选中对象整理 · 当前选中 {selection.length} 个
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {[
                                ["layout", "稳定智能排列"],
                                ["route", "优化连线路径"],
                                ["connect_bus", "连接到 Bus"],
                                ["wrap", "包入容器"],
                                ["legend", "生成分类图例"],
                            ].map(([action, title]) => (
                                <button
                                    type="button"
                                    key={action}
                                    disabled={disabled}
                                    className={secondary}
                                    onClick={() => architectureAction(action)}
                                >
                                    {title}
                                </button>
                            ))}
                        </div>
                        <p className="text-[10px] leading-5 text-muted-foreground">
                            不选择对象时整理全图芯片模块；连接 Bus
                            需同时选择一个总线和模块。阵列及其成员不参与架构自动排列。通用对齐、等距和样式编辑使用画布工具。
                        </p>
                        <Field title="批量名称模板">
                            <input
                                className={control}
                                aria-label="批量名称模板"
                                value={namePattern}
                                onChange={(e) => setNamePattern(e.target.value)}
                            />
                        </Field>
                        <button
                            type="button"
                            disabled={disabled || !selection.length}
                            className={secondary}
                            onClick={() => architectureAction("rename")}
                        >
                            按模板编号选中模块
                        </button>
                        <div className="grid grid-cols-2 items-end gap-2">
                            <Field title="容器成员排列">
                                <select
                                    aria-label="容器成员排列"
                                    className={control}
                                    value={containerLayout}
                                    onChange={(e) =>
                                        setContainerLayout(e.target.value)
                                    }
                                >
                                    <option value="grid">网格</option>
                                    <option value="row">横向</option>
                                    <option value="column">纵向</option>
                                    <option value="free">自由</option>
                                </select>
                            </Field>
                            <button
                                type="button"
                                className={secondary}
                                disabled={disabled || selection.length !== 1}
                                onClick={() =>
                                    architectureAction("container_layout")
                                }
                            >
                                整理选中容器
                            </button>
                        </div>
                        <div className="grid grid-cols-[1fr_56px] items-end gap-2">
                            <Field title="自定义分类">
                                <input
                                    aria-label="自定义分类"
                                    className={control}
                                    value={categoryName}
                                    onChange={(e) =>
                                        setCategoryName(e.target.value)
                                    }
                                    placeholder="例如 存储 / 控制"
                                />
                            </Field>
                            <input
                                aria-label="分类颜色"
                                className={`${control} h-9 p-1`}
                                type="color"
                                value={categoryFill}
                                onChange={(e) =>
                                    setCategoryFill(e.target.value)
                                }
                            />
                        </div>
                        <button
                            type="button"
                            className={secondary}
                            disabled={
                                disabled ||
                                !selection.length ||
                                !categoryName.trim()
                            }
                            onClick={() => architectureAction("categorize")}
                        >
                            应用分类与配色
                        </button>
                    </>
                )}
                {tab === "check" && (
                    <>
                        <p className="text-xs leading-5 text-muted-foreground">
                            检查阵列的参数、数量、重复编号和位置重叠。手动修改后可以重新检查，再通过对话或参数面板修正。
                        </p>
                        <button
                            type="button"
                            disabled={disabled}
                            className={`${secondary} w-full`}
                            onClick={() =>
                                run((xml, targetPage) =>
                                    executeChipTool(
                                        "inspect_chip_diagram",
                                        {},
                                        xml,
                                        targetPage,
                                    ),
                                )
                            }
                        >
                            <CheckCircle2 className="mr-2 inline size-4" />
                            检查当前图纸
                        </button>
                        {issues?.length === 0 && (
                            <p
                                role="status"
                                className="rounded-lg bg-emerald-500/10 p-3 text-xs text-emerald-700"
                            >
                                检查完成，未发现阵列几何问题。
                            </p>
                        )}
                        {issues?.map((issue, i) => (
                            <div
                                key={`${issue.code}-${i}`}
                                className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs leading-5"
                            >
                                <span className="font-medium">
                                    {issue.code}
                                </span>
                                <p>{issue.message}</p>
                            </div>
                        ))}
                        <div className="space-y-2 border-t border-border pt-4">
                            <p className="text-xs font-medium">
                                让大模型继续修改
                            </p>
                            <p className="text-[11px] leading-5 text-muted-foreground">
                                在模型设置中接入服务后，可选中对象提问。已有图纸和参数会随对话提供给模型。
                            </p>
                            {[
                                "画一个 HBM TSV 分区示意图，不需要真实尺寸，中间留出通道",
                                "检查当前阵列，把电源和地用不同颜色区分，保留手工调整",
                                "将选中阵列改为 16 行 24 列，保留缺口与信号映射",
                            ].map((prompt) => (
                                <button
                                    type="button"
                                    key={prompt}
                                    className={`${secondary} w-full text-left leading-5`}
                                    onClick={() => {
                                        engine.setInput(prompt)
                                        useUiStore.getState().setPanelOpen(true)
                                        useUiStore.getState().focusComposer()
                                    }}
                                >
                                    {prompt}
                                </button>
                            ))}
                        </div>
                        <p className="text-[10px] leading-5 text-muted-foreground">
                            导出 .drawio
                            保留参数和全部图元；重开后选中阵列继续编辑。SVG /
                            PNG 用于文档和分享。
                        </p>
                    </>
                )}
                {error && (
                    <p
                        role="alert"
                        className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs leading-5 text-destructive"
                    >
                        {error}
                    </p>
                )}
            </fieldset>
            {tab === "array" && (
                <footer className="flex items-center gap-2 border-t border-border bg-card p-3">
                    <button
                        type="button"
                        data-testid="chip-apply"
                        disabled={disabled}
                        draggable={!disabled}
                        title={labels.drag}
                        onDragStart={(e) =>
                            beginPaletteDrag(
                                e.nativeEvent,
                                (x, y) => void apply({ x, y }),
                            )
                        }
                        onClick={() => apply()}
                        className="flex-1 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                    >
                        {busy
                            ? labels.applying
                            : activeId
                              ? labels.update
                              : labels.create}
                    </button>
                    {activeId && (
                        <button
                            type="button"
                            disabled={disabled}
                            className={secondary}
                            aria-label={labels.reload}
                            onClick={() => {
                                const spec = arrayObjects(
                                    chartXMLRef.current,
                                    pageId,
                                ).find((o) => o.id === activeId)?.spec
                                if (spec) adopt(spec)
                                setError("")
                            }}
                        >
                            <RefreshCw className="size-4" />
                        </button>
                    )}
                </footer>
            )}
            <input
                className="hidden"
                ref={csvRef}
                type="file"
                accept=".csv,text/csv"
                data-testid="chip-csv-input"
                onChange={async (event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ""
                    if (!file) return
                    try {
                        const assignments = parseSiteCsv(
                            await file.text(),
                            draft,
                        )
                        setDraft((p) => mergeArraySpec(p, { assignments }))
                        toast.success(
                            `已读取 ${assignments.length} 个位置，应用参数后生效`,
                        )
                    } catch (e) {
                        setError(e instanceof Error ? e.message : String(e))
                    }
                }}
            />
            <input
                className="hidden"
                ref={importRef}
                type="file"
                accept=".json,application/json"
                data-testid="chiparch-input"
                onChange={async (event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ""
                    if (!file) return
                    try {
                        const id = engine.getDiagramId()
                        const spec = importChiparch(
                            JSON.parse(await file.text()),
                        )
                        if (id !== engine.getDiagramId()) return
                        await run((xml, targetPage) => {
                            const { doc, root } = openPage(xml, targetPage)
                            createArchitecture(root, spec)
                            return { xml: serialize(doc) }
                        })
                    } catch (e) {
                        setError(e instanceof Error ? e.message : String(e))
                    }
                }}
            />
        </aside>
    )
}
