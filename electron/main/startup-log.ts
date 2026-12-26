import { appendFileSync, mkdirSync } from "node:fs"
import path from "node:path"
import { app } from "electron"

export function startupLogPath(): string {
    return path.join(app.getPath("userData"), "logs", "startup.log")
}

export function logStartup(event: string, detail = ""): void {
    try {
        const file = startupLogPath()
        mkdirSync(path.dirname(file), { recursive: true })
        const safe = detail
            .replace(/(Bearer\s+)[^\s"']+/gi, "$1[redacted]")
            .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@")
        appendFileSync(file, `${new Date().toISOString()} [${event}] ${safe}\n`)
    } catch {
        // Logging must never prevent startup.
    }
}
