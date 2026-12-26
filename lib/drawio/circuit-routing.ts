import {
    CircuitRoutingScene,
    pointSignature,
    type RoutingCell,
} from "@/packages/chip-core/circuit-routing"
import { physicalSide } from "@/packages/chip-core/circuit-wire-paths"

export function installCircuitRouting(graph: any, win: any) {
    const model = graph?.model
    if (!model?.addListener || !win?.mxEvent?.BEFORE_UNDO) return () => {}
    const update = (_sender: unknown, event: any) => {
        const changes = event.getProperty("edit")?.changes ?? []
        if (
            !changes.some(
                (c: any) =>
                    c.geometry ||
                    c.terminal ||
                    c.child ||
                    c.style !== undefined,
            )
        )
            return
        const all: any[] = Object.values(model.cells ?? {})
        const terminal = (c: any) => {
            const k = c?.value?.getAttribute?.("chipKind")
            return (
                k === "pin" ||
                (k === "device" && graph.getCellStyle(c).shape === "ellipse")
            )
        }
        const wires = all.filter(
            (c) =>
                c.edge &&
                terminal(c.source) &&
                terminal(c.target) &&
                !graph.isCellLocked(c),
        )
        if (!wires.length) return
        const cells: RoutingCell[] = []
        for (const c of all) {
            if (c.edge || !graph.isCellVisible(c)) continue
            const get = (k: string) => c.value?.getAttribute?.(k),
                s = graph.getCellStyle(c),
                r = c.geometry ?? {},
                owner = c.parent
            let kind = get("chipKind") ?? "group"
            if (kind === "device" && s.shape === "ellipse") kind = "junction"
            if (
                kind === "group" &&
                c.vertex &&
                s.container !== "1" &&
                !c.children?.some((n: any) => n.vertex)
            )
                kind = "obstacle"
            const parentStyle =
                kind === "pin" && owner ? graph.getCellStyle(owner) : {}
            cells.push({
                id: c.id,
                parent: owner?.id ?? "",
                kind,
                label: get("label") ?? "",
                x: r.x ?? 0,
                y: r.y ?? 0,
                width: r.width ?? 0,
                height: r.height ?? 0,
                angle: Number(s.rotation || 0),
                side:
                    kind === "pin"
                        ? physicalSide(
                              get("chipSide"),
                              Number(parentStyle.flipH) === 1,
                              Number(parentStyle.flipV) === 1,
                          )
                        : undefined,
                ox: r.offset?.x ?? 0,
                oy: r.offset?.y ?? 0,
            })
        }
        const scene = new CircuitRoutingScene(cells)
        const moving = changes.some((c: any) => c.cell?.vertex && c.geometry)
        for (const edge of wires) {
            const geo = edge.geometry
            if (!geo) continue
            const style = graph.getCellStyle(edge),
                points = geo.points ?? [],
                sig = pointSignature(points)
            if (points.length && sig !== style.chipAutoPath) {
                const previous =
                    moving &&
                    changes.find(
                        (c: any) => c.cell === edge && c.previous?.points,
                    )
                if (
                    !previous ||
                    pointSignature(previous.previous.points) !==
                        style.chipAutoPath
                )
                    continue
            }
            const route = scene.route(
                edge.source.id,
                edge.target.id,
                edge.parent.id,
            )
            if (!route) continue
            const next = pointSignature(route.points)
            if (next !== sig) {
                const copy = geo.clone()
                copy.points = route.points.map((p) => new win.mxPoint(p.x, p.y))
                model.setGeometry(edge, copy)
            }
            let result = edge.style ?? ""
            for (const [k, v] of Object.entries({
                chipAutoPath: next,
                noEdgeStyle: route.blocked ? null : "1",
                chipRouteBlocked: route.blocked ? "1" : null,
            })) {
                if (String(style[k] ?? "") !== String(v ?? ""))
                    result = win.mxUtils.setStyle(result, k, v)
            }
            if (result !== edge.style) model.setStyle(edge, result)
        }
    }
    model.addListener(win.mxEvent.BEFORE_UNDO, update)
    return () => model.removeListener(update)
}
