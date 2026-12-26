import path from "node:path"
import { app, BrowserWindow } from "electron"
import { getPreferredLocale } from "./menu-i18n"

let manualWindow: BrowserWindow | null = null

export function showManual(): void {
    if (manualWindow) {
        manualWindow.show()
        manualWindow.focus()
        return
    }
    const chinese = getPreferredLocale(app.getLocale()).startsWith("zh")
    manualWindow = new BrowserWindow({
        title: chinese ? "Chip AI Draw · 使用说明" : "Chip AI Draw · Manual",
        width: 1080,
        height: 850,
        autoHideMenuBar: true,
        webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    })
    manualWindow.loadFile(
        app.isPackaged
            ? path.join(
                  process.resourcesPath,
                  chinese ? "使用说明.html" : "manual.html",
              )
            : path.join(
                  app.getAppPath(),
                  chinese
                      ? "docs/cn/chip-desktop.html"
                      : "docs/en/chip-desktop.html",
              ),
    )
    manualWindow.on("closed", () => {
        manualWindow = null
    })
}
