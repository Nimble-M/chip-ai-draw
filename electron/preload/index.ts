// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { contextBridge, ipcRenderer } from "electron"
import type { WorkspaceCommand } from "../../lib/workspace-commands"

/**
 * Expose safe APIs to the renderer process
 */
contextBridge.exposeInMainWorld("electronAPI", {
    // Check if running in Electron
    isElectron: true,
    localLibrary: {
        info: () => ipcRenderer.invoke("local-module-library", "info"),
        collections: () =>
            ipcRenderer.invoke("local-module-library", "collections"),
        change: (edit: unknown) =>
            ipcRenderer.invoke("local-module-library", "change", edit),
    },
    openManual: () => ipcRenderer.invoke("open-chip-manual"),
    newWorkspaceWindow: () => ipcRenderer.invoke("new-workspace-window"),
    saveWorkspaceFile: (
        name: string,
        xml: string,
        token?: string,
        saveAs?: boolean,
    ) => ipcRenderer.invoke("save-workspace-file", name, xml, token, saveAs),
    openWorkspaceFile: () => ipcRenderer.invoke("open-workspace-file"),
    onWorkspaceCommand: (callback: (command: WorkspaceCommand) => void) => {
        const listener = (_event: unknown, command: WorkspaceCommand) =>
            callback(command)
        ipcRenderer.on("workspace-command", listener)
        return () => ipcRenderer.removeListener("workspace-command", listener)
    },

    // Proxy settings
    getProxy: () => ipcRenderer.invoke("get-proxy"),
    setProxy: (config: { httpProxy?: string; httpsProxy?: string }) =>
        ipcRenderer.invoke("set-proxy", config),

    // User locale settings
    setUserLocale: (locale: string) =>
        ipcRenderer.invoke("set-user-locale", locale),

    // A chat was saved, or the page loaded with this many chats: the next
    // launch opens the port where the chats are
    chatSaved: () => ipcRenderer.invoke("chat-saved"),
    chatsLoaded: (count: number) => ipcRenderer.invoke("chats-loaded", count),

    // draw.io's PDF export: save its print preview as a PDF file
    savePreviewAsPdf: (fileName: string) =>
        ipcRenderer.invoke("save-preview-as-pdf", fileName),

    // The server restarted on the same port (proxy change)
    onServerRestarted: (callback: () => void) => {
        const listener = () => callback()
        ipcRenderer.on("server-restarted", listener)
        return () => {
            ipcRenderer.removeListener("server-restarted", listener)
        }
    },
})
