import { z } from "zod"

// Some local providers compile the advertised schema into a grammar. Unrolling
// a 256-operation array whose fields each permit thousands of points can fail
// before the first token. Keep the shape and enums in discovery; the workbench
// validates the original limits when the call executes.
export function agentInputSchema<T extends z.ZodObject>(schema: T): T {
    const json = z.toJSONSchema(schema, { io: "input" })
    function simplify(schemaNode: unknown) {
        if (!schemaNode || typeof schemaNode !== "object") return
        const node = schemaNode as Record<string, unknown>
        delete node.maxItems
        delete node.maxLength
        if (typeof node.pattern === "string")
            node.pattern = node.pattern.replaceAll("[\\da-f]", "[0-9a-f]")
        for (const v of Object.values(node)) simplify(v)
    }
    simplify(json)
    // The metadata overrides only JSON Schema generation. The Zod object and
    // every original check still validate the tool arguments on both hosts.
    return schema.meta({ properties: json.properties }) as T
}
// MCP registers shapes and rebuilds the outer object. Apply the same transport
// description to each field while keeping its original parser and checks.
export function agentInputShape(schema: z.ZodObject) {
    const properties = agentInputSchema(schema).meta()?.properties as Record<
        string,
        Record<string, unknown>
    >
    return Object.fromEntries(
        Object.entries(schema.shape).map(([key, raw]) => {
            const field = raw as z.ZodType
            return [
                key,
                field.meta({
                    ...properties[key],
                    maxItems: undefined,
                    maxLength: undefined,
                }),
            ]
        }),
    )
}
