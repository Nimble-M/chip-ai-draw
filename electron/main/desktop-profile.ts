import { createHash } from "node:crypto"
import {
    accessSync,
    constants,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    renameSync,
    rmSync,
} from "node:fs"
import path from "node:path"
import { app } from "electron"

export const PRODUCT_NAME = "Chip AI Draw"
export const PRODUCT_ID = "io.github.nimble-m.chip-ai-draw"

// Chromium's quota manager cannot open IndexedDB on Windows UNC shares, even
// when ordinary writes succeed. Keep portable settings and copies of old stores
// alongside the executable; use a stable local browser profile for this share.
export function browserProfile(dataDir: string) {
    if (process.platform !== "win32") return dataDir
    const normalized = dataDir
        .replace(/^\\\\\?\\UNC\\/i, "\\\\")
        .replace(/^\\\\\?\\(?=[a-z]:)/i, "")
    if (!normalized.startsWith("\\\\")) return dataDir
    const key = normalized
        .toLowerCase()
        .replace(/^\\\\wsl\$\\/, "\\\\wsl.localhost\\")
    const bucket = path.join(
        process.env.LOCALAPPDATA || app.getPath("appData"),
        PRODUCT_NAME,
        "BrowserProfiles",
    )
    const local = path.join(
        bucket,
        createHash("sha256").update(key).digest("hex").slice(0, 24),
    )
    if (existsSync(local)) return local
    mkdirSync(bucket, { recursive: true })
    const staging = mkdtempSync(path.join(bucket, "import-"))
    try {
        for (const entry of [
            "IndexedDB",
            "Local Storage",
            "Session Storage",
            "Preferences",
            "Local State",
        ]) {
            const source = path.join(dataDir, entry)
            if (existsSync(source))
                cpSync(source, path.join(staging, entry), {
                    recursive: true,
                    filter: (p) => path.basename(p) !== "LOCK",
                })
        }
        renameSync(staging, local)
    } catch (error) {
        if (!existsSync(local)) throw error
    } finally {
        if (existsSync(staging))
            rmSync(staging, { recursive: true, force: true })
    }
    return local
}
export function cacheRoot(
    profile: string,
    platform: NodeJS.Platform,
    home: string,
    env: Readonly<Record<string, string | undefined>>,
) {
    const paths = platform === "win32" ? path.win32 : path.posix
    if (env.CHIP_DRAW_USER_DATA_DIR) return paths.join(profile, "cache")
    const bucket = createHash("sha256")
        .update(platform === "win32" ? profile.toLowerCase() : profile)
        .digest("hex")
        .slice(0, 24)
    if (platform === "win32") {
        const base = env.LOCALAPPDATA
        return paths.join(
            base && paths.isAbsolute(base)
                ? base
                : paths.join(home, "AppData", "Local"),
            PRODUCT_NAME,
            "Cache",
            bucket,
        )
    }
    if (platform === "darwin")
        return paths.join(home, "Library", "Caches", PRODUCT_NAME, bucket)
    const base = env.XDG_CACHE_HOME
    return paths.join(
        base && paths.isAbsolute(base) ? base : paths.join(home, ".cache"),
        "chip-ai-draw",
        bucket,
    )
}
let cacheDir: string
export function desktopCache() {
    return cacheDir
}

/** Set persistent paths before Electron creates its session or instance lock. */
export function configureDesktopProfile(): void {
    app.setName(PRODUCT_NAME)
    if (process.platform === "win32") app.setAppUserModelId(PRODUCT_ID)

    const override = process.env.CHIP_DRAW_USER_DATA_DIR
    const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
    const fallback = path.join(app.getPath("appData"), PRODUCT_NAME)
    let dataDir = override
        ? path.resolve(override)
        : portableDir
          ? path.join(portableDir, "Chip AI Draw Data")
          : fallback
    try {
        mkdirSync(dataDir, { recursive: true })
        accessSync(dataDir, constants.W_OK)
    } catch (error) {
        if (override) throw error
        dataDir = fallback
        mkdirSync(dataDir, { recursive: true })
    }
    app.setPath("userData", dataDir)
    const profile = browserProfile(dataDir)
    app.setPath("sessionData", profile)
    cacheDir = cacheRoot(
        profile,
        process.platform,
        app.getPath("home"),
        process.env,
    )
    try {
        mkdirSync(cacheDir, { recursive: true })
        accessSync(cacheDir, constants.W_OK)
    } catch {
        cacheDir = path.join(profile, "cache")
    }
    app.commandLine.appendSwitch("disk-cache-dir", path.join(cacheDir, "http"))
    app.commandLine.appendSwitch("disk-cache-size", String(128 * 1024 * 1024))
    app.setAppLogsPath(path.join(dataDir, "logs"))
}
