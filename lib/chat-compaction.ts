import type { ModelMessage } from "ai"

const FALLBACK_WINDOW = 32_768
const TOOL_SCHEMA_RESERVE = 4_000

/** A conservative estimate for mixed prose, XML and structured tool data. */
export function textTokens(text: string): number {
    let wide = 0
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) > 127) wide++
    }
    return Math.ceil((text.length - wide) / 3 + wide * 1.5)
}

export function messageTokens(message: ModelMessage): number {
    if (typeof message.content === "string")
        return 6 + textTokens(message.content)
    return (
        6 +
        message.content.reduce((sum, part) => {
            // Current images are reserved here without treating base64 as text.
            if (part.type === "image" || part.type === "file")
                return sum + 2_048
            return sum + textTokens(JSON.stringify(part))
        }, 0)
    )
}

function excerpt(message: ModelMessage): string {
    if (message.role !== "user" && message.role !== "assistant") return ""
    const text =
        typeof message.content === "string"
            ? message.content
            : message.content
                  .flatMap((part) => (part.type === "text" ? [part.text] : []))
                  .join("\n")
    const prose = text
        .split(/\n\n\[(?:Canvas|Selected|Target page|PDF:|File:|URL:)/i, 1)[0]
        .replace(/(?:\x60{3}|"{3})[\s\S]*?(?:\x60{3}|"{3})/g, "")
        .replace(/\s+/g, " ")
        .trim()
    if (!prose) return ""
    const bounded =
        prose.length > 440
            ? prose.slice(0, 320) + " … " + prose.slice(-100)
            : prose
    return (message.role === "user" ? "User: " : "Assistant: ") + bounded
}

/** Keep the configured output budget within the available window after compaction. */
export function outputBudgetForWindow(
    messages: ModelMessage[],
    system: string,
    requested: number,
    window: number,
): number {
    const input = messages.reduce(
        (sum, message) => sum + messageTokens(message),
        textTokens(system),
    )
    return Math.min(
        requested,
        Math.max(1_024, window - input - TOOL_SCHEMA_RESERVE - 1_024),
    )
}

/** Keep the current turn and all of its tool call/result pairs together. */
export function compactChatContext(
    messages: ModelMessage[],
    options: {
        window?: number
        outputTokens: number
        system: string
        force?: boolean
        throughUser?: number
    },
): { messages: ModelMessage[]; summary: string } {
    const window = options.window ?? FALLBACK_WINDOW
    const reservedOutput = Math.min(
        options.outputTokens,
        Math.floor(window * 0.25),
    )
    const budget = Math.max(
        1_024,
        Math.floor(window * 0.86) -
            reservedOutput -
            TOOL_SCHEMA_RESERVE -
            textTokens(options.system),
    )
    const sizes = messages.map(messageTokens)
    const total = sizes.reduce((sum, size) => sum + size, 0)
    const starts = messages.flatMap((message, i) =>
        message.role === "user" ? [i] : [],
    )
    if (starts.length < 2) return { messages, summary: "" }
    const minimum = (options.throughUser ?? -1) + 1
    const compacting = options.force || total > budget
    if (!compacting && minimum === 0) return { messages, summary: "" }

    const latest = starts.length - 1
    let cut = starts[compacting ? latest : Math.min(minimum, latest)]
    if (compacting && !options.force) {
        let remaining = sizes.slice(cut).reduce((sum, size) => sum + size, 0)
        // Leave space for the digest and a fresh canvas note.
        for (let i = latest - 1; i >= Math.max(1, minimum); i--) {
            const previous = sizes
                .slice(starts[i], cut)
                .reduce((sum, size) => sum + size, 0)
            if (remaining + previous > budget * 0.7) break
            cut = starts[i]
            remaining += previous
        }
    }
    const excerpts = messages.slice(0, cut).map(excerpt).filter(Boolean)
    const selected =
        excerpts.length > 7
            ? [...excerpts.slice(0, 2), "…", ...excerpts.slice(-5)]
            : excerpts
    return {
        messages: messages.slice(cut),
        summary: [
            "Earlier conversation excerpts. Use them for prior goals and constraints. Use the latest canvas note for the current diagram.",
            ...selected,
        ].join("\n"),
    }
}
