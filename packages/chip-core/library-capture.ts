import { deviceDefinition } from "./circuit-devices.ts"
import {
    type CircuitGraph,
    configOf,
    deviceDetails,
    isJunction,
    kind,
    pinDetails,
    styleOf,
} from "./circuit-graph.ts"
import { captureDrawing, hasDrawingShapes } from "./library-drawing.ts"
import {
    type LibraryModule,
    type LibraryPort,
    libraryModuleSchema,
} from "./library-format.ts"
import { requiredEntry } from "./required.ts"
import {
    absoluteGeometry,
    cell,
    cellId,
    geometry,
    label,
    parentId,
} from "./xml.ts"

type Meta = Pick<LibraryModule, "id" | "version" | "name" | "description">
const isInstance = (e?: Element) => kind(e) === "module" || kind(e) === "device"
function appearance(e: Element) {
    const entries = [
        "fillColor",
        "strokeColor",
        "fontColor",
        "strokeWidth",
        "dashed",
    ].flatMap((k) => {
        const v = styleOf(e, k)
        return v && /^(?:#[\da-f]{3,8}|[a-z]+|\d{1,2}(?:\.\d{1,2})?)$/i.test(v)
            ? [[k, v]]
            : []
    })
    return entries.length ? Object.fromEntries(entries) : undefined
}
export function captureLibraryModule(
    g: CircuitGraph,
    selection: string[],
    meta: Meta,
): LibraryModule {
    if (hasDrawingShapes(g, selection))
        return libraryModuleSchema.parse({
            ...meta,
            ...captureDrawing(g, selection),
        })
    const chosen = new Set<string>()
    for (const id of selection) {
        const el = g.get(id)
        if (isInstance(el)) chosen.add(id)
        else if (kind(el) === "pin" || kind(el) === "symbol-caption")
            chosen.add(parentId(el))
        else if (!g.isWire(el)) throw new Error("请选择电路器件或模块 · " + id)
    }
    if (!chosen.size) throw new Error("请先选择要保存的电路器件或模块")
    const roots = [...chosen]
        .map((id) => g.get(id))
        .filter((el) => {
            let parent = parentId(el)
            const seen = new Set<string>()
            while (g.map.has(parent) && parent !== "0" && !seen.has(parent)) {
                if (chosen.has(parent)) return false
                seen.add(parent)
                parent = parentId(g.get(parent))
            }
            return true
        })
    const source =
        roots.length === 1 && kind(roots[0]) === "module" ? roots[0] : undefined
    const closure = g.subtree(roots.map(cellId))
    const objects = [...closure].map((id) => g.get(id)).filter(isInstance)
    const keys = new Map<string, string>()
    for (const [i, e] of objects.entries())
        keys.set(cellId(e), e === source ? "self" : "n" + (i + 1))
    for (const id of closure) {
        const el = g.get(id)
        if (
            !isInstance(el) &&
            !["pin", "symbol-caption"].includes(kind(el) ?? "") &&
            !g.isWire(el)
        )
            throw new Error(
                "所选模块含有无法表示为电路的图元 · " +
                    id +
                    "。请选取需要的器件。",
            )
    }
    const bounds = roots.map((e) => absoluteGeometry(e, g.map))
    const ox = source ? bounds[0].x : Math.min(...bounds.map((b) => b.x)) - 70
    const oy = source ? bounds[0].y : Math.min(...bounds.map((b) => b.y)) - 45
    const deviceBits = (e: Element) =>
        kind(e) === "device"
            ? configOf(e).bits
            : Number(e.getAttribute("chipBits") || 1)
    const defaultBits = source
        ? deviceBits(source)
        : Math.max(1, ...roots.map(deviceBits))
    const inherited = (e: Element) => {
        if (deviceBits(e) !== defaultBits) return false
        let cur: Element | undefined = e
        while (cur && cur !== source) {
            if (!source && roots.includes(cur))
                return (
                    kind(cur) === "device" ||
                    cur.getAttribute("chipLibraryParametric") === "1" ||
                    g
                        .members(cellId(cur))
                        .some((p) => p.hasAttribute("chipInheritBits"))
                )
            if (!cur.hasAttribute("chipInheritBits") || !keys.has(cellId(cur)))
                return false
            cur = g.map.get(parentId(cur))
        }
        return !!source
    }
    const groupPorts = (e: Element): LibraryPort[] =>
        g
            .members(cellId(e))
            .filter((p) => kind(p) === "pin")
            .map((p) => {
                const {
                    key,
                    name,
                    direction,
                    role,
                    bits,
                    side,
                    position,
                    inherited: linked,
                } = pinDetails(p)
                const varies =
                    e === source
                        ? e.getAttribute("chipLibraryParametric") !== "0" &&
                          g
                              .members(cellId(e))
                              .some((c) => c.hasAttribute("chipInheritBits"))
                        : inherited(e)
                return {
                    key,
                    name,
                    direction,
                    role,
                    bits:
                        linked &&
                        role === "data" &&
                        bits === defaultBits &&
                        varies
                            ? "$bits"
                            : bits,
                    side,
                    position,
                }
            })
    const module: LibraryModule = {
        ...meta,
        defaultBits,
        width:
            Math.max(...bounds.map((b) => b.x + b.width)) -
            ox +
            (source ? 0 : 70),
        height:
            Math.max(...bounds.map((b) => b.y + b.height)) -
            oy +
            (source ? 0 : 45),
        ports: source ? groupPorts(source) : [],
        devices: [],
        groups: [],
        wires: [],
    }
    for (const e of objects) {
        if (e === source) continue
        const id = cellId(e),
            parent = keys.get(parentId(e)),
            box = parent ? geometry(e) : absoluteGeometry(e, g.map)
        const common = {
            key: requiredEntry(keys, id, "keys entry"),
            parent: parent === "self" ? undefined : parent,
            label: label(e),
            x: box.x - (parent ? 0 : ox),
            y: box.y - (parent ? 0 : oy),
            width: box.width,
            height: box.height,
            showPinNames: e.getAttribute("chipShowPins") !== "0",
            appearance: appearance(e),
        }
        if (kind(e) === "module") {
            module.groups.push({
                ...common,
                bits: inherited(e) ? "$bits" : deviceBits(e),
                ports: groupPorts(e),
                template: e.getAttribute("chipTemplate") ?? undefined,
                frame: e.getAttribute("chipFrame") !== "0",
                libraryId: e.getAttribute("chipLibraryId") ?? undefined,
                libraryVersion:
                    e.getAttribute("chipLibraryVersion") ?? undefined,
                parameterized: e.hasAttribute("chipLibraryParametric")
                    ? e.getAttribute("chipLibraryParametric") === "1"
                    : undefined,
            })
        } else {
            const d = deviceDetails(g, e),
                c = d.config,
                def = deviceDefinition(c.type)
            module.devices.push({
                ...common,
                name: d.name,
                rotation: d.rotation,
                mirrorX: d.mirrorX,
                mirrorY: d.mirrorY,
                config: {
                    type: c.type,
                    inputs: c.inputs,
                    outputs: c.outputs,
                    bits: inherited(e) ? "$bits" : c.bits,
                    ...Object.fromEntries(
                        def.controls.map((k) => [k, c[k as keyof typeof c]]),
                    ),
                },
                pins: d.pins
                    .filter((p) => p.key !== "node")
                    .map((p) => ({
                        key: p.key,
                        name: p.name,
                        ...(def.individualPins
                            ? {
                                  side: p.side,
                                  position: p.position,
                                  bits:
                                      g
                                          .get(p.id)
                                          .getAttribute(
                                              "chipWidthParameter",
                                          ) === "1"
                                          ? "$bits"
                                          : p.inherited
                                            ? undefined
                                            : p.bits,
                              }
                            : {}),
                    })),
            })
        }
    }
    const ref = (id: string) => {
        const e = g.get(id)
        if (isJunction(e) && keys.has(id)) return keys.get(id) + ".node"
        if (kind(e) !== "pin" || !keys.has(parentId(e)))
            throw new Error("导线未连接到所选电路的引脚 · " + id)
        return keys.get(parentId(e)) + "." + e.getAttribute("chipPin")
    }
    const touches = new Set<string>(),
        crossings = new Map<string, string>(),
        outside = new Map<string, string>()
    const network = (id: string): string => {
        let root = id
        while (outside.has(root))
            root = requiredEntry(outside, root, "outside entry")
        while (outside.has(id)) {
            const next = requiredEntry(outside, id, "outside entry")
            outside.set(id, root)
            id = next
        }
        return root
    }
    for (const e of g.map.values()) {
        if (!g.isWire(e)) continue
        const mx = cell(e),
            a = mx.getAttribute("source") ?? "",
            b = mx.getAttribute("target") ?? ""
        const insideA = closure.has(a),
            insideB = closure.has(b)
        if (insideA && insideB) {
            const owner = g.map.get(parentId(e))
            const origin = owner
                ? absoluteGeometry(owner, g.map)
                : { x: 0, y: 0 }
            const points =
                styleOf(e, "chipAutoPath") === "1"
                    ? []
                    : Array.from(
                          mx.querySelectorAll('Array[as="points"] > mxPoint'),
                      ).map((p) => ({
                          x:
                              Number(p.getAttribute("x") || 0) +
                              (keys.has(parentId(e)) ? 0 : origin.x - ox),
                          y:
                              Number(p.getAttribute("y") || 0) +
                              (keys.has(parentId(e)) ? 0 : origin.y - oy),
                      }))
            module.wires.push({
                from: ref(a),
                to: ref(b),
                label: label(e) || undefined,
                points: points.length ? points : undefined,
                appearance: appearance(e),
            })
            for (const [id, other] of [
                [a, b],
                [b, a],
            ]) {
                const terminal = g.get(id),
                    owner = parentId(terminal)
                // A nested module's own internal connection leaves its external face free.
                if (
                    kind(g.map.get(owner)) !== "module" ||
                    !g.isInside(other, owner)
                )
                    touches.add(id)
            }
        } else if (insideA || insideB) {
            const child = insideA ? a : b,
                peer = insideA ? b : a
            const prior = crossings.get(child)
            if (prior && network(prior) !== network(peer))
                outside.set(network(prior), network(peer))
            crossings.set(child, peer)
        } else if (a && b && network(a) !== network(b))
            outside.set(network(a), network(b))
    }
    {
        const publicKeys = new Set(module.ports.map((p) => p.key)),
            sharedInputs = new Map<string, string>()
        const extraOwners = [...crossings.keys()].map((id) => {
            const pin = g.get(id)
            return kind(pin) === "pin" ? g.get(parentId(pin)) : pin
        })
        for (const owner of new Set([...roots, ...extraOwners])) {
            if (owner === source) continue
            const pins =
                kind(owner) === "device"
                    ? deviceDetails(g, owner).pins
                    : g
                          .members(cellId(owner))
                          .filter((e) => kind(e) === "pin")
                          .map(pinDetails)
            for (const p of pins) {
                if (
                    (source || !roots.includes(owner) || touches.has(p.id)) &&
                    !crossings.has(p.id)
                )
                    continue
                const external = crossings.get(p.id)
                const net =
                    external && p.direction === "in"
                        ? network(external) + ":" + p.bits + ":" + p.role
                        : undefined
                const shared = net ? sharedInputs.get(net) : undefined
                if (shared) {
                    module.wires.push({ from: "self." + shared, to: ref(p.id) })
                    continue
                }
                let key = p.key
                if (publicKeys.has(key))
                    key = keys.get(cellId(owner)) + "_" + key
                while (publicKeys.has(key)) key = "_" + key
                publicKeys.add(key)
                if (net) sharedInputs.set(net, key)
                module.ports.push({
                    key,
                    name: p.name || key,
                    direction: p.direction,
                    role: p.role,
                    bits:
                        inherited(owner) &&
                        p.inherited &&
                        (p.role === "data" || p.role === "junction") &&
                        p.bits === defaultBits
                            ? "$bits"
                            : p.bits,
                })
                const io = "self." + key,
                    target = ref(p.id)
                module.wires.push(
                    p.direction === "out"
                        ? { from: target, to: io }
                        : { from: io, to: target },
                )
            }
        }
    }
    return libraryModuleSchema.parse(module)
}
