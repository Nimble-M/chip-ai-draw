// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { app, Menu, type MenuItemConstructorOptions, shell } from "electron"
import type { WorkspaceCommand } from "../../lib/workspace-commands"
import { showManual } from "./manual-window"
import { getMenuTranslations, getPreferredLocale } from "./menu-i18n"
import { getMainWindow, isAppUrl, openWorkspaceWindow } from "./window-manager"

/**
 * Build and set the application menu with i18n support
 * (call again when the language changes)
 */
export function buildAppMenu(): void {
    const template = getMenuTemplate()
    const menu = Menu.buildFromTemplate(template)
    Menu.setApplicationMenu(menu)
}

/**
 * Get the menu template with translations
 */
function getMenuTemplate(): MenuItemConstructorOptions[] {
    const isMac = process.platform === "darwin"

    // Get translations for preferred locale (saved preference or system default)
    const locale = getPreferredLocale(app.getLocale())
    const t = getMenuTranslations(locale)

    const template: MenuItemConstructorOptions[] = []
    const workspaceCommand = (command: WorkspaceCommand) => () => {
        const contents = getMainWindow()?.webContents
        if (contents && isAppUrl(contents.getURL()))
            contents.send("workspace-command", command)
    }

    // macOS app menu
    if (isMac) {
        template.push({
            label: app.name,
            submenu: [
                { role: "about" }, // System-translated
                { type: "separator" },
                { role: "services" }, // System-translated
                { type: "separator" },
                { role: "hide" }, // System-translated
                { role: "hideOthers" }, // System-translated
                { role: "unhide" }, // System-translated
                { type: "separator" },
                { role: "quit" }, // System-translated
            ],
        })
    }

    // File menu
    template.push({
        label: t.file,
        submenu: [
            {
                label: t.newDiagram,
                accelerator: "CmdOrCtrl+N",
                click: workspaceCommand("new-diagram"),
            },
            {
                label: t.newWindow,
                accelerator: "CmdOrCtrl+Shift+N",
                click: openWorkspaceWindow,
            },
            {
                label: t.open,
                accelerator: "CmdOrCtrl+O",
                click: workspaceCommand("open"),
            },
            {
                label: t.save,
                accelerator: "CmdOrCtrl+S",
                click: workspaceCommand("save"),
            },
            {
                label: t.export,
                accelerator: "CmdOrCtrl+Shift+S",
                click: workspaceCommand("export"),
            },
            { type: "separator" },
            { role: "close" },
            ...(!isMac ? [{ role: "quit" } as MenuItemConstructorOptions] : []),
        ],
    })

    // Edit menu
    template.push({
        label: t.edit,
        submenu: [
            { role: "undo" }, // System-translated
            { role: "redo" }, // System-translated
            { type: "separator" },
            { role: "cut" }, // System-translated
            { role: "copy" }, // System-translated
            { role: "paste" }, // System-translated
            ...(isMac
                ? [
                      {
                          role: "pasteAndMatchStyle",
                      } as MenuItemConstructorOptions, // System-translated
                      { role: "delete" } as MenuItemConstructorOptions, // System-translated
                      { role: "selectAll" } as MenuItemConstructorOptions, // System-translated
                  ]
                : [
                      { role: "delete" } as MenuItemConstructorOptions, // System-translated
                      { type: "separator" } as MenuItemConstructorOptions,
                      { role: "selectAll" } as MenuItemConstructorOptions, // System-translated
                  ]),
        ],
    })

    template.push({
        label: "AI",
        submenu: [{ label: t.newChat, click: workspaceCommand("new-chat") }],
    })

    // View menu
    template.push({
        label: t.view,
        submenu: [
            { role: "reload" }, // System-translated
            { role: "forceReload" }, // System-translated
            { role: "toggleDevTools" }, // System-translated
            { type: "separator" },
            { role: "resetZoom" }, // System-translated
            { role: "zoomIn" }, // System-translated
            { role: "zoomOut" }, // System-translated
            { type: "separator" },
            { role: "togglefullscreen" }, // System-translated
        ],
    })

    // Window menu
    template.push({
        label: t.window,
        submenu: [
            { role: "minimize" }, // System-translated
            { role: "zoom" }, // System-translated
            ...(isMac
                ? [
                      { type: "separator" } as MenuItemConstructorOptions,
                      { role: "front" } as MenuItemConstructorOptions, // System-translated
                  ]
                : [{ role: "close" } as MenuItemConstructorOptions]), // System-translated
        ],
    })

    // Help menu
    template.push({
        label: t.help,
        submenu: [
            {
                label: t.documentation,
                click: showManual,
            },
            {
                label: `${t.about} Chip AI Draw (${app.getVersion()})`,
                click: () => app.showAboutPanel(),
            },
            {
                label: t.reportIssue,
                click: async () => {
                    await shell.openExternal(
                        "https://github.com/Nimble-M/chip-ai-draw/issues",
                    )
                },
            },
        ],
    })

    return template
}
