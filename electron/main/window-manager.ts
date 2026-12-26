// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import path from "node:path"
import { app, BrowserWindow, screen } from "electron"
import { PRODUCT_NAME } from "./desktop-profile"
import { getPreferredLocale } from "./menu-i18n"
import { logStartup } from "./startup-log"
import { guardQuit, guardWindow } from "./workspace-close"

let mainWindow: BrowserWindow | null = null
const workspaceWindows = new Set<BrowserWindow>()
let downloadHandlerRegistered = false

// URL of the app server the main window loads
let appUrl: string | null = null

/**
 * Get the icon path based on platform
 * Note: electron-builder converts icon.png during packaging,
 * but at runtime we use PNG directly - Electron handles it
 */
function getIconPath(): string | undefined {
    // macOS doesn't need explicit icon - it's embedded in the app bundle
    if (process.platform === "darwin" && app.isPackaged) {
        return undefined
    }

    const iconName = "icon.png"

    if (app.isPackaged) {
        return path.join(process.resourcesPath, iconName)
    }

    // Development: use icon.png from resources
    return path.join(__dirname, "../../resources/chip-icon.png")
}

/**
 * Create the main application window
 */
export function createWindow(serverUrl?: string): BrowserWindow {
    if (mainWindow && serverUrl && !appUrl) {
        appUrl = serverUrl
        void mainWindow.loadURL(workspaceUrl(serverUrl))
        return mainWindow
    }
    if (serverUrl) appUrl = serverUrl
    const { width, height } = screen.getPrimaryDisplay().workAreaSize

    const window = new BrowserWindow({
        width: Math.min(1400, Math.floor(width * 0.9)),
        height: Math.min(900, Math.floor(height * 0.9)),
        minWidth: 800,
        minHeight: 600,
        title: PRODUCT_NAME,
        icon: getIconPath(),
        show: false, // Don't show until ready
        webPreferences: {
            preload: path.join(__dirname, "../preload/index.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
        },
    })

    workspaceWindows.add(window)
    guardWindow(window)
    mainWindow ??= window

    // Load the Next.js application
    if (serverUrl) {
        void window.loadURL(workspaceUrl(serverUrl))
    } else {
        const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Chip AI Draw</title><style>body{margin:0;background:#102f47;color:white;font:16px 'Microsoft YaHei',system-ui;display:grid;place-items:center;height:100vh}.card{text-align:center}h1{font-size:30px;margin:20px}p{color:#b9d4df}.spinner{width:38px;height:38px;margin:auto;border:4px solid #33576d;border-top-color:#6cddd1;border-radius:50%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}</style><div class="card"><div class="spinner"></div><h1>Chip AI Draw</h1><p>Loading your workspace…</p><p>The first launch may take a moment.</p></div></html>`
        window.loadURL(
            `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
        )
    }

    // All workspace windows share a session, so register exactly once.
    if (!downloadHandlerRegistered) {
        downloadHandlerRegistered = true
        window.webContents.session.on(
            "will-download",
            (_event, item, contents) => {
                const owner = BrowserWindow.fromWebContents(contents)
                if (!owner || !workspaceWindows.has(owner)) return
                item.setSaveDialogOptions({
                    defaultPath: path.join(
                        app.getPath("documents"),
                        path.basename(item.getFilename()),
                    ),
                })
            },
        )
    }

    // Show window when ready to prevent flashing
    window.once("ready-to-show", () => {
        window.show()
    })
    window.webContents.on("did-finish-load", () => {
        if (isAppUrl(window.webContents.getURL()))
            logStartup("window.ready", `visible=${window.isVisible()}`)
    })
    window.webContents.on("did-fail-load", (_event, code, message) => {
        logStartup("window.failed", `${code} ${message}`)
    })

    // Open DevTools in development
    if (!app.isPackaged && process.env.CHIP_AI_DRAW_DEVTOOLS === "1") {
        window.webContents.openDevTools()
    }

    // The workspace close guard has already handled the editable file.
    window.webContents.on("will-prevent-unload", (event) => {
        event.preventDefault()
    })

    window.on("closed", () => {
        workspaceWindows.delete(window)
        if (window === mainWindow) mainWindow = null
    })

    // Handle page title updates
    window.webContents.on("page-title-updated", (event, title) => {
        if (
            title &&
            !title.includes("localhost") &&
            !title.includes("127.0.0.1")
        ) {
            window.setTitle(title)
        } else {
            event.preventDefault()
        }
    })

    return window
}

function workspaceUrl(serverUrl: string): string {
    return serverUrl + "/" + getPreferredLocale(app.getLocale())
}

export function confirmWorkspaceQuit(event: Electron.Event) {
    guardQuit(event, workspaceWindows, () => app.quit())
}
export function openWorkspaceWindow(): void {
    if (appUrl) createWindow(appUrl)
}

/**
 * Get the focused workspace window, with a fallback to any open workspace.
 */
export function getMainWindow(): BrowserWindow | null {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && workspaceWindows.has(focused)) return focused
    return mainWindow ?? Array.from(workspaceWindows).at(-1) ?? null
}

/**
 * Get the app server URL the main window loads
 */
export function getAppUrl(): string | null {
    return appUrl
}

/**
 * Point the main window at the restarted app server (it can come up on a
 * different port). On the same port the page is told so it can fetch the
 * server's models again; it is not reloaded, which would drop unsent
 * attachments.
 */
export function setAppUrl(url: string): void {
    const previous = appUrl
    appUrl = url
    for (const window of workspaceWindows) {
        if (url === previous) {
            window.webContents.send("server-restarted")
        } else {
            const location = new URL(window.webContents.getURL())
            void window.loadURL(
                new URL(location.pathname + location.search, url).href,
            )
        }
    }
}

/**
 * Check if a URL belongs to the app server (same origin)
 */
export function isAppUrl(url: string | undefined): boolean {
    if (!url || !appUrl) {
        return false
    }
    try {
        return new URL(url).origin === new URL(appUrl).origin
    } catch {
        return false
    }
}
