// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { app, BrowserWindow, dialog, shell } from "electron"
import { buildAppMenu } from "./app-menu"
import { configureDesktopProfile } from "./desktop-profile"
import { loadEnvFile } from "./env-loader"
import { registerIpcHandlers } from "./ipc-handlers"
import { startNextServer, stopNextServer } from "./next-server"
import { trackOpenedWindows } from "./pdf-export"
import { applyProxyToEnv } from "./proxy-manager"
import { logStartup, startupLogPath } from "./startup-log"
import {
    confirmWorkspaceQuit,
    createWindow,
    getAppUrl,
    getMainWindow,
    isAppUrl,
} from "./window-manager"

let isQuitting = false
function openDesktop() {
    configureDesktopProfile()
    logStartup(
        "app.launch",
        `version=${app.getVersion()} data=${app.getPath("userData")} portable=${process.env.PORTABLE_EXECUTABLE_DIR || "no"}`,
    )
    if (app.requestSingleInstanceLock()) return true
    app.quit()
    return false
}
if (openDesktop()) {
    app.on("second-instance", () => {
        logStartup("app.second-instance", "focus existing window")
        const mainWindow = getMainWindow()
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore()
            mainWindow.focus()
        }
    })

    // Load environment variables from .env files
    loadEnvFile()

    // Apply proxy settings from saved config
    applyProxyToEnv()

    const isDev = !app.isPackaged

    app.whenReady().then(async () => {
        // Register IPC handlers
        registerIpcHandlers()

        // Build application menu
        buildAppMenu()

        try {
            let serverUrl: string
            if (isDev) {
                // Development: use the dev server URL
                serverUrl =
                    process.env.ELECTRON_DEV_URL || "http://localhost:6002"
                console.log(`Development mode: connecting to ${serverUrl}`)
            } else {
                createWindow()
                // Production: start Next.js standalone server
                serverUrl = await startNextServer()
            }

            // Create main window
            createWindow(serverUrl)
        } catch (error) {
            if (isQuitting) return
            console.error("Failed to start application:", error)
            logStartup(
                "app.failed",
                error instanceof Error ? error.stack : String(error),
            )
            dialog.showErrorBox(
                "Startup Error",
                `无法启动绘图程序：${error instanceof Error ? error.message : "未知错误"}\n\n启动日志：${startupLogPath()}`,
            )
            app.quit()
        }

        app.on("activate", () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                const appUrl = getAppUrl()
                if (appUrl) {
                    createWindow(appUrl)
                }
            }
        })
    })

    app.on("window-all-closed", () => {
        if (process.platform !== "darwin") {
            app.quit()
        }
    })

    app.on("before-quit", confirmWorkspaceQuit)
    app.on("will-quit", () => {
        isQuitting = true
        stopNextServer()
    })

    // Pages allowed inside app windows: the app server and draw.io
    const isInAppUrl = (url: string): boolean => {
        if (isAppUrl(url)) return true
        try {
            const { hostname } = new URL(url)
            return ["diagrams.net", "draw.io"].some(
                (domain) =>
                    hostname === domain || hostname.endsWith(`.${domain}`),
            )
        } catch {
            return false
        }
    }

    const isWebUrl = (url: string): boolean =>
        url.startsWith("http://") || url.startsWith("https://")

    // Open external links in default browser
    app.on("web-contents-created", (_, contents) => {
        // draw.io's print previews, for its PDF export
        trackOpenedWindows(contents)

        contents.setWindowOpenHandler(({ url }) => {
            if (isInAppUrl(url)) {
                return { action: "allow" }
            }
            // Open other links in external browser
            if (isWebUrl(url)) {
                shell.openExternal(url)
                return { action: "deny" }
            }
            return { action: "allow" }
        })

        // Clicking a plain link would otherwise replace the app page with
        // an external site that keeps the preload API. Only the page
        // itself may navigate there; draw.io stays in its frame (this event
        // is for the main frame only)
        contents.on("will-navigate", (event) => {
            if (isAppUrl(event.url)) {
                return
            }
            event.preventDefault()
            if (isWebUrl(event.url)) {
                shell.openExternal(event.url)
            }
        })
    })
}
