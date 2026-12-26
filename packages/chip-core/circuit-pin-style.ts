import type { Side } from "./circuit-schema.ts"

const outward = {
    left: "west",
    right: "east",
    top: "north",
    bottom: "south",
} as const

export function pinStyleForSide(side: Side, boundary: boolean) {
    return {
        labelPosition: side === "right" || side === "bottom" ? "left" : "right",
        align: side === "right" || side === "bottom" ? "right" : "left",
        verticalLabelPosition: side === "top" ? "bottom" : "top",
        verticalAlign: side === "top" ? "top" : "bottom",
        portConstraint: boundary
            ? side === "left" || side === "right"
                ? "eastwest"
                : "northsouth"
            : outward[side],
        portConstraintRotation: "1",
        direction: {
            left: "east",
            right: "west",
            top: "south",
            bottom: "north",
        }[side],
    }
}
