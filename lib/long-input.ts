import { textTokens } from "./chat-compaction"

// Split on Unicode scalars, preferring a paragraph break near the end.
// Check every limit before the first additional paid model request.
export function chunksForDigest(text: string, limit: number) {
    if (limit < 256) throw Error("Context window too small for a digest")
    const chunks: string[] = []
    let start = 0
    while (start < text.length) {
        let units = 0,
            end = start,
            boundary = start
        while (end < text.length) {
            const point = text.codePointAt(end) ?? 0
            const size = point > 65535 ? 2 : 1
            const next = units + (point > 127 ? 9 : 2) * size
            if (next > limit * 6) break
            units = next
            end += size
            if (point === 10 && units > limit * 4) boundary = end
        }
        if (end < text.length && boundary > start) end = boundary
        chunks.push(text.slice(start, end))
        start = end
    }
    return chunks
}
export async function digestLongInput(
    text: string,
    budget: number,
    summarize: (chunk: string, tokens: number) => Promise<string>,
    signal: AbortSignal,
) {
    if (textTokens(text) <= budget) return text
    const tooLong = () =>
        new Error(
            "Context window exceeded. Split the input into smaller requests or choose a larger model.",
        )
    if (budget < 3000 || text.length > 1_500_000) throw tooLong()
    const chunks = chunksForDigest(
        text,
        Math.min(24000, Math.floor(budget * 0.85)),
    )
    const output = Math.min(
        1200,
        Math.floor((budget - 1200) / chunks.length / 2),
    )
    if (chunks.length > 8 || output < 180) throw tooLong()
    const parts = []
    for (const [i, chunk] of chunks.entries()) {
        signal.throwIfAborted()
        const summary = await summarize(chunk, output)
        if (!summary.trim())
            throw new Error("Empty summary. Try a larger context window.")
        parts.push(`[Part ${i + 1}/${chunks.length}]\n` + summary)
    }
    const content = [
        "[Long input condensed. Mention the condensation. Ask before assuming omitted details.]",
        text.slice(0, 320),
        ...parts,
        text.slice(-320),
    ].join("\n")
    if (textTokens(content) > budget) throw tooLong()
    return content
}
