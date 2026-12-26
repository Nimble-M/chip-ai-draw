import http from "node:http"

interface ReadinessOptions {
    timeoutMs?: number
    probeTimeoutMs?: number
    intervalMs?: number
    signal?: AbortSignal
}

/** Probe loopback directly, without proxies or following a locale redirect. */
export async function waitForLocalServer(
    url: string,
    {
        timeoutMs = 90000,
        probeTimeoutMs = 1500,
        intervalMs = 125,
        signal,
    }: ReadinessOptions = {},
): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (signal?.aborted) throw signal.reason
        const ready = await new Promise<boolean>((resolve) => {
            const request = http.get(
                url,
                { agent: false, signal },
                (response) => {
                    response.resume()
                    response.once("end", () =>
                        resolve(
                            response.statusCode !== undefined &&
                                response.statusCode >= 200 &&
                                response.statusCode < 400,
                        ),
                    )
                    response.once("error", () => resolve(false))
                },
            )
            request.setTimeout(
                Math.max(1, Math.min(probeTimeoutMs, deadline - Date.now())),
                () => request.destroy(),
            )
            request.once("error", () => resolve(false))
        })
        if (signal?.aborted) throw signal.reason
        if (ready) return
        const remaining = deadline - Date.now()
        if (remaining > 0)
            await new Promise((resolve) =>
                setTimeout(resolve, Math.min(intervalMs, remaining)),
            )
    }
    throw new Error(
        `本地绘图服务在 ${Math.round(timeoutMs / 1000)} 秒内未就绪，请查看启动日志。`,
    )
}
