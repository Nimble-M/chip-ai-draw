import {
    appendFileSync,
    existsSync,
    mkdirSync,
    renameSync,
    statSync,
} from "node:fs"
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
            .replace(/[\r\n]+/g, " ")
            .slice(0, 4096)
        const line = `${new Date().toISOString()} [${event}] ${safe}\n`
        if (
            existsSync(file) &&
            statSync(file).size + Buffer.byteLength(line) > 1024 * 1024
        ) {
            renameSync(file, file + ".1")
        }
        appendFileSync(file, line, { mode: 0o600 })
    } catch {
        // Logging must never prevent startup.
    }
}
