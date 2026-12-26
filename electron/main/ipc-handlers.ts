// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { randomUUID } from "node:crypto"
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import {
    app,
    BrowserWindow,
    dialog,
    type IpcMainInvokeEvent,
    ipcMain,
} from "electron"
import { createLocalLibraryStore } from "../../packages/chip-core/node-library-store.ts"
import { buildAppMenu } from "./app-menu"
import {
    rememberWorkspacePath,
    setUserLocale,
    USER_LOCALES,
    type UserLocale,
    workspacePath,
} from "./config-manager"
import { showManual } from "./manual-window"
import { restartNextServer } from "./next-server"
import { savePreviewAsPdf } from "./pdf-export"
import { noteNoChats, rememberChatPort } from "./port-manager"
import {
    applyProxyToEnv,
    getProxyConfig,
    type ProxyConfig,
    saveProxyConfig,
} from "./proxy-manager"
import { isAppUrl, openWorkspaceWindow } from "./window-manager"

/**
 * Register an IPC handler that only answers the app's own pages (on the app
 * server). A main window that somehow ends up on an external site still
 * gets the preload API, so its calls must be rejected here.
 */
function handle<Args extends unknown[]>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: Args) => unknown,
): void {
    ipcMain.handle(channel, (event, ...args) => {
        const url = event.senderFrame?.url
        if (!isAppUrl(url)) {
            throw new Error(`Blocked "${channel}" from untrusted page: ${url}`)
        }
        return listener(event, ...(args as Args))
    })
}

/**
 * Register all IPC handlers
 */
export function registerIpcHandlers(): void {
    // Bundle the same Node journal used by the stdio MCP. Only the workspace
    // main frame may read or mutate the signed-in OS user's local library.
    const library = createLocalLibraryStore()
    handle(
        "local-module-library",
        async (event, method: unknown, edit: unknown) => {
            if (event.senderFrame !== event.sender.mainFrame)
                throw new Error("Workspace main frame required")
            switch (method) {
                case "info":
                    return {
                        directory: library.directory,
                        revision: await library.revision(),
                    }
                case "collections":
                    return library.collections()
                case "change":
                    return library.change(edit)
                default:
                    throw new Error("Unknown library operation")
            }
        },
    )
    handle("open-chip-manual", () => showManual())
    handle("new-workspace-window", () => openWorkspaceWindow())
    handle(
        "save-workspace-file",
        async (
            event,
            name: unknown,
            xml: unknown,
            token: unknown,
            saveAs: unknown,
        ) => {
            if (
                event.senderFrame !== event.sender.mainFrame ||
                typeof name !== "string" ||
                typeof xml !== "string" ||
                !xml.trim().startsWith("<mxfile")
            )
                throw new Error("Invalid workspace document")
            const win = BrowserWindow.fromWebContents(event.sender)
            if (!win) return null
            const previous = workspacePath(token)
            let path = previous
            if (!path || saveAs === true) {
                const result = await dialog.showSaveDialog(win, {
                    defaultPath: previous || basename(name),
                    filters: [{ name: "draw.io 图纸", extensions: ["drawio"] }],
                })
                if (result.canceled || !result.filePath) return null
                path = result.filePath
            }
            const temp = join(
                dirname(path),
                ".chip-save-" + randomUUID() + ".tmp",
            )
            try {
                await writeFile(temp, xml, {
                    encoding: "utf8",
                    flag: "wx",
                    flush: true,
                })
                await rename(temp, path)
            } finally {
                await unlink(temp).catch((e: NodeJS.ErrnoException) => {
                    if (e.code !== "ENOENT") throw e
                })
            }
            return {
                name: basename(path),
                token: previous === path ? token : rememberWorkspacePath(path),
            }
        },
    )
    handle("open-workspace-file", async (event) => {
        if (event.senderFrame !== event.sender.mainFrame) return null
        const window = BrowserWindow.fromWebContents(event.sender)
        if (!window) return null
        const { filePaths, canceled } = await dialog.showOpenDialog(window, {
            properties: ["openFile"],
            filters: [
                {
                    name: "Chip AI Draw",
                    extensions: ["drawio", "xml", "svg", "chiparch", "json"],
                },
            ],
        })
        if (canceled || !filePaths[0]) return null
        const path = filePaths[0]
        if ((await stat(path)).size > 32 * 1024 * 1024) {
            throw new Error("Diagram file exceeds 32 MB")
        }
        return {
            name: basename(path),
            contents: await readFile(path, "utf8"),
            token: /\.drawio$/i.test(path)
                ? rememberWorkspacePath(path)
                : undefined,
        }
    })
    // ==================== Where the chats are ====================

    // The page saved a chat, or loaded without any: decides which port
    // (and so which origin's chats) the next launch opens
    handle("chat-saved", () => rememberChatPort())
    handle("chats-loaded", (_event, count: unknown) => {
        if (count === 0) noteNoChats()
    })

    // ==================== Proxy Settings ====================

    handle("get-proxy", () => {
        return getProxyConfig()
    })

    handle("set-proxy", async (_event, config: ProxyConfig) => {
        const isOptionalString = (value: unknown) =>
            value === undefined || typeof value === "string"
        if (
            typeof config !== "object" ||
            config === null ||
            !isOptionalString(config.httpProxy) ||
            !isOptionalString(config.httpsProxy)
        ) {
            return { success: false, error: "Invalid proxy settings" }
        }

        try {
            // Save config to file
            saveProxyConfig({
                httpProxy: config.httpProxy,
                httpsProxy: config.httpsProxy,
            })

            // Apply to current process environment
            applyProxyToEnv()

            if (!app.isPackaged) {
                // In development, env vars are already applied
                // Next.js dev server may need manual restart
                return { success: true }
            }

            // Production: restart Next.js server to pick up new env vars
            await restartNextServer()
            return { success: true }
        } catch (error) {
            return {
                success: false,
                error:
                    error instanceof Error
                        ? error.message
                        : "Failed to apply proxy settings",
            }
        }
    })

    // ==================== User Locale ====================

    handle("set-user-locale", (_event, locale: string) => {
        if (!(USER_LOCALES as readonly string[]).includes(locale)) {
            return { success: false, error: "Invalid locale" }
        }

        try {
            setUserLocale(locale as UserLocale)
            // Rebuild the menu to reflect the new locale
            buildAppMenu()
            return { success: true }
        } catch (error) {
            return {
                success: false,
                error:
                    error instanceof Error
                        ? error.message
                        : "Failed to set locale",
            }
        }
    })

    // ==================== PDF Export ====================

    handle("save-preview-as-pdf", (event, fileName: unknown) =>
        savePreviewAsPdf(
            event.sender,
            typeof fileName === "string" ? fileName : "diagram.pdf",
        ),
    )
}
