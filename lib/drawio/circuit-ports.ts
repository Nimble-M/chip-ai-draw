import { pinStyleForSide } from "@/packages/chip-core/circuit-pin-style.ts"
import type { Side } from "@/packages/chip-core/circuit-schema.ts"

// draw.io 32.0.2 flipChildren uses pixel coordinates even for fractional child
// geometries. Keep native flipping for the rest of the group and correct its pins
// inside the native flip transaction (also used by the MCP preview).
export function installCircuitPinFlips(graph: any) {
    const flip = graph?.flipChildren
    if (typeof flip !== "function" || flip.circuitPins) return
    const fixed = function (
        this: any,
        parent: any,
        horizontal: boolean,
        center: number,
    ) {
        const kind = parent?.value?.getAttribute?.("chipKind")
        if (kind !== "device" && kind !== "module")
            return flip.call(this, parent, horizontal, center)
        const pins = (parent.children ?? [])
            .filter(
                (p: any) =>
                    p.geometry?.relative &&
                    ["pin", "symbol-caption"].includes(
                        p.value?.getAttribute?.("chipKind"),
                    ),
            )
            .map((pin: any) => ({ pin, geometry: pin.geometry.clone() }))
        flip.call(this, parent, horizontal, center)
        const style = this.getCurrentCellStyle(parent)
        const mirrorX = (Number(style.flipH) === 1) !== horizontal,
            mirrorY = (Number(style.flipV) === 1) !== !horizontal
        for (const { pin, geometry: g } of pins) {
            if (horizontal) {
                g.x = 1 - g.x
                if (g.offset) g.offset.x = -g.width - g.offset.x
            } else {
                g.y = 1 - g.y
                if (g.offset) g.offset.y = -g.height - g.offset.y
            }
            this.model.setGeometry(pin, g)
            if (pin.value.getAttribute("chipKind") === "symbol-caption")
                continue
            let side = pin.value.getAttribute("chipSide") as Side
            if (mirrorX && (side === "left" || side === "right"))
                side = side === "left" ? "right" : "left"
            if (mirrorY && (side === "top" || side === "bottom"))
                side = side === "top" ? "bottom" : "top"
            const attrs = pinStyleForSide(side, kind === "module")
            for (const [key, value] of Object.entries(attrs))
                this.setCellStyles(key, value, [pin])
        }
    }
    fixed.circuitPins = true
    graph.flipChildren = fixed
}
