import type { UIMessage } from "ai"

// Omit whole turns only. The saved conversation and the current tool pairs
// stay intact. Always re-anchor to the live canvas after a transport cut.
export function requestHistory<T extends UIMessage>(
    messages: T[],
    maxBytes = 2_000_000,
) {
    let bytes = 0,
        cut = messages.length
    for (let i = messages.length - 1; i >= 0; i--) {
        bytes += new TextEncoder().encode(JSON.stringify(messages[i])).length
        if (bytes > maxBytes && cut < messages.length) break
        if (messages[i].role === "user") cut = i
    }
    if (cut === 0 || cut === messages.length)
        return { messages, trimmed: false }
    const earlier = messages.slice(0, cut).filter((m) => m.role === "user")
    const goals = [earlier[0], ...earlier.slice(1).slice(-4)]
        .filter(Boolean)
        .map((m) => m.parts.find((p) => p.type === "text")?.text.slice(0, 400))
        .filter(Boolean)
    const latest = messages.slice(cut)
    if (goals.length)
        latest.unshift({
            id: earlier[0].id,
            role: "user",
            parts: [
                {
                    type: "text",
                    text: "Prior user goals (excerpts): " + goals.join("\n"),
                },
            ],
        } as T)
    return { messages: latest, trimmed: true }
}

// Server heartbeats keep proxies alive but cannot prove that a model is
// making progress. A timed-out read must fail visibly, not as a user Stop.
export async function chatFetch(
    url: RequestInfo | URL,
    init?: RequestInit,
    idleMs = 150_000,
) {
    const controller = new AbortController()
    const timeout = new DOMException("Chat stream timed out", "TimeoutError")
    const signal = init?.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal
    const start = () => setTimeout(() => controller.abort(timeout), idleMs)
    let timer = start()
    try {
        const res = await fetch(url, { ...init, signal })
        if (!res.body || !res.ok) {
            clearTimeout(timer)
            return res
        }
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        const stream = new ReadableStream<Uint8Array>({
            async pull(dest) {
                try {
                    const { value, done } = await reader.read()
                    if (done) {
                        clearTimeout(timer)
                        dest.close()
                        return
                    }
                    if (
                        decoder
                            .decode(value)
                            .split("\n")
                            .some(
                                (line) => line.trim() && !line.startsWith(":"),
                            )
                    ) {
                        clearTimeout(timer)
                        timer = start()
                    }
                    dest.enqueue(value)
                } catch (error) {
                    clearTimeout(timer)
                    dest.error(controller.signal.aborted ? timeout : error)
                }
            },
            cancel(reason) {
                clearTimeout(timer)
                return reader.cancel(reason)
            },
        })
        return new Response(stream, {
            headers: res.headers,
            status: res.status,
            statusText: res.statusText,
        })
    } catch (error) {
        clearTimeout(timer)
        throw controller.signal.aborted ? timeout : error
    }
}
