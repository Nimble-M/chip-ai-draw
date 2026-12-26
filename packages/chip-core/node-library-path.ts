import { homedir } from "node:os"
import { join, resolve } from "node:path"
/** Expand a leading ~ to the home directory (shells do this, MCP hosts don't). */
export function expandHome(p: string): string {
    if (p === "~") return homedir()
    if (p.startsWith("~/") || p.startsWith("~\\")) return homedir() + p.slice(1)
    return p
}

/** DRAWIO_DATA_DIR, default ~/.chip-ai-draw/mcp; "off" disables saving. */
export function defaultDataDir(): string | null {
    const dir = process.env.DRAWIO_DATA_DIR
    if (dir === "off") return null
    return dir ? expandHome(dir) : join(homedir(), ".chip-ai-draw", "mcp")
}

export function localLibraryDirectory() {
    const configured = process.env.CHIP_DRAW_LIBRARY_DIR
    if (configured) return resolve(expandHome(configured))
    const base = defaultDataDir()
    return base ? resolve(base, "circuit-libraries") : null
}
