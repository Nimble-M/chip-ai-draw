import type { Pin } from "./circuit-devices.ts"
import type { PlacementLink } from "./circuit-schema.ts"

type Ports = Pick<Pin, "key" | "bits" | "direction" | "role">[]
type Wiring = {
    count: number
    chain?: Pick<PlacementLink, "output_pin" | "input_pin">
    links?: PlacementLink[]
    data_paths?: number[][]
}

export function planModuleConnections(
    request: Wiring,
    ports: Ports,
): PlacementLink[] {
    const { count, chain, links, data_paths } = request
    if ([chain, links, data_paths].filter(Boolean).length > 1)
        throw new Error(
            "Choose exactly one wiring option: data_paths for a data branch, chain for a straight cascade, or links for explicit pins. No instances were inserted.",
        )
    let plan: PlacementLink[] = []
    const describe = ports
        .map(
            (p) =>
                p.key +
                " (" +
                p.direction +
                ", " +
                p.role +
                ", " +
                p.bits +
                " bit)",
        )
        .join(", ")
    if (data_paths) {
        const input = ports.filter(
            (p) => p.direction === "in" && p.role === "data",
        )
        const output = ports.filter(
            (p) => p.direction === "out" && p.role === "data",
        )
        if (
            input.length !== 1 ||
            output.length !== 1 ||
            input[0].bits !== output[0].bits
        )
            throw new Error(
                "This module needs explicit links: choose named pins from " +
                    describe,
            )
        const used = new Set<string>()
        for (const path of data_paths) {
            for (const [i, to] of path.slice(1).entries()) {
                const from = path[i],
                    edge = from + "/" + to
                if (used.has(edge)) continue
                used.add(edge)
                plan.push({
                    from,
                    to,
                    output_pin: output[0].key,
                    input_pin: input[0].key,
                })
            }
        }
    } else if (chain) {
        if (count < 2) throw new Error("A cascade needs count >= 2.")
        plan = Array.from({ length: count - 1 }, (_, i) => ({
            from: i + 1,
            to: i + 2,
            ...chain,
        }))
    } else plan = links ?? []
    if (plan.length > 128)
        throw new Error(
            "A placement supports up to 128 distinct external links.",
        )
    const sinks = new Set<string>()
    for (const link of plan) {
        if (link.from > count || link.to > count || link.from === link.to)
            throw new Error(
                `Invalid indices ${link.from} → ${link.to}: there are ${count} instances numbered 1 to ${count}. Each link needs two different existing instances. A tap shares its source with another path. No instances were inserted.`,
            )
        const source = ports.find(
                (p) => p.key === link.output_pin && p.direction !== "in",
            ),
            target = ports.find(
                (p) => p.key === link.input_pin && p.direction !== "out",
            )
        if (!source || !target || source.bits !== target.bits)
            throw new Error(
                "Link " +
                    link.from +
                    "." +
                    link.output_pin +
                    " → " +
                    link.to +
                    "." +
                    link.input_pin +
                    " needs a matching-width output and input. Actual ports: " +
                    describe +
                    ". For a data branch specify only data_paths. No instances were inserted.",
            )
        const sink = link.to + "/" + link.input_pin
        if (sinks.has(sink))
            throw new Error(
                "An input may have only one driver: instance " +
                    sink +
                    ". Specify just the intended paths. No instances were inserted.",
            )
        sinks.add(sink)
    }
    return plan
}
