// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
/**
 * Type declarations for Electron API exposed via preload script
 */

import type { WorkspaceCommand } from "../lib/workspace-commands"

/** Proxy configuration interface */
interface ProxyConfig {
    httpProxy?: string
    httpsProxy?: string
}

/** Result of setting proxy */
interface SetProxyResult {
    success: boolean
    error?: string
}

/** Result of setting user locale */
interface SetUserLocaleResult {
    success: boolean
    error?: string
}

declare global {
    interface Window {
        chipWorkspaceClose?: {
            busy(): boolean
            dirty(): Promise<boolean>
            save(): Promise<boolean>
        }
        /** Main window Electron API */
        electronAPI?: {
            /** Whether running in Electron environment */
            isElectron: boolean
            localLibrary?: {
                info(): Promise<{ directory: string | null; revision: string }>
                collections(): Promise<
                    import("../packages/chip-core/library-format").ModuleCollection[]
                >
                change(
                    edit: import("../packages/chip-core/library-format").CollectionEdit,
                ): Promise<number>
            }
            /** Open the bundled offline manual in a desktop window. */
            openManual?: () => Promise<void>
            newWorkspaceWindow?: () => Promise<void>
            saveWorkspaceFile(
                name: string,
                xml: string,
                token?: string,
                saveAs?: boolean,
            ): Promise<{ name: string; token: string } | null>
            openWorkspaceFile?: () => Promise<{
                name: string
                token?: string
                contents: string
            } | null>
            onWorkspaceCommand?: (
                callback: (command: WorkspaceCommand) => void,
            ) => () => void
            /** Get proxy configuration */
            getProxy: () => Promise<ProxyConfig>
            /** Set proxy configuration (saves and restarts server) */
            setProxy: (config: ProxyConfig) => Promise<SetProxyResult>
            /** Set user's preferred locale */
            setUserLocale: (locale: string) => Promise<SetUserLocaleResult>
            /**
             * Call back after the server restarted on the same port (proxy
             * change); returns a function that stops the calls
             */
            onServerRestarted?: (callback: () => void) => () => void
            /** A chat was saved: open this port next launch */
            chatSaved?: () => Promise<void>
            /** The page loaded with this many chats */
            chatsLoaded?: (count: number) => Promise<void>
            /**
             * Save draw.io's print preview window as a PDF (asks where);
             * whether it was saved
             */
            savePreviewAsPdf?: (fileName: string) => Promise<boolean>
        }
    }
}

export type { ProxyConfig }
