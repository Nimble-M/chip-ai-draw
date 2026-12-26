import { type BrowserWindow, dialog } from "electron"

const pending = new WeakMap<BrowserWindow, Promise<boolean>>()
const approved = new WeakSet<BrowserWindow>()
let quitting = false

async function decide(win: BrowserWindow): Promise<boolean> {
    const ask = (method: "dirty" | "save") =>
        win.webContents.executeJavaScript(
            method === "dirty"
                ? "window.chipWorkspaceClose?.dirty() ?? false"
                : "window.chipWorkspaceClose?.save() ?? false",
        )
    try {
        if (win.isDestroyed() || !(await ask("dirty"))) return true
        const { response } = await dialog.showMessageBox(win, {
            type: "question",
            title: "关闭图纸",
            message: "图纸有尚未保存的修改。",
            detail: "保存后退出会将当前图纸的所有页面写入 .drawio 文件。",
            buttons: ["保存后退出", "直接退出", "取消"],
            defaultId: 0,
            cancelId: 2,
            noLink: true,
        })
        if (response !== 0) return response === 1
        // A cancelled picker or another edit during the write must keep the window open.
        return Boolean(await ask("save")) && !(await ask("dirty"))
    } catch (err) {
        if (win.isDestroyed()) return true
        const { response } = await dialog.showMessageBox(win, {
            type: "warning",
            title: "图纸尚未关闭",
            message: "未能读取或保存当前图纸。",
            detail: String(err),
            buttons: ["返回工作台", "直接退出"],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
        })
        return response === 1
    }
}
function check(win: BrowserWindow) {
    let check = pending.get(win)
    if (!check) {
        check = decide(win).finally(() => pending.delete(win))
        pending.set(win, check)
    }
    return check
}
export function guardWindow(win: BrowserWindow) {
    win.on("close", (event) => {
        if (approved.has(win)) return
        event.preventDefault()
        if (quitting || pending.has(win)) return
        void check(win).then((ok) => {
            if (ok && !quitting && !win.isDestroyed()) {
                approved.add(win)
                win.close()
            }
        })
    })
}
// Preflight the entire app before closing any window. An earlier window can be
// re-enabled if a later user cancels; the local server stays up throughout.
export function guardQuit(
    event: Electron.Event,
    windows: Set<BrowserWindow>,
    finish: () => void,
) {
    if (![...windows].some((w) => !approved.has(w))) return
    event.preventDefault()
    void requestWorkspaceQuit(windows, finish)
}

export async function requestWorkspaceQuit(
    windows: Set<BrowserWindow>,
    finish: () => void,
): Promise<boolean> {
    if (quitting) return false
    quitting = true
    const checked: BrowserWindow[] = []
    try {
        for (const win of windows) {
            if (win.isDestroyed() || approved.has(win)) continue
            if (!(await check(win))) return false
            if (!win.isDestroyed()) {
                win.setEnabled(false)
                checked.push(win)
            }
        }
        for (const win of checked) approved.add(win)
        finish()
        return true
    } finally {
        for (const win of checked) if (!win.isDestroyed()) win.setEnabled(true)
        quitting = false
    }
}
