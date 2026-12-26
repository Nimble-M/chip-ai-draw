#!/usr/bin/env node
// Run on Windows with a writable UNC directory as the first argument.
// Seed an isolated legacy profile and exercise an actual packaged Chromium restart.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { _electron as electron } from "@playwright/test"

const share = process.argv[2]
if (process.platform !== "win32" || !share?.startsWith("\\\\")) {
    throw new Error("Pass a Windows UNC directory for isolated test profiles")
}
const executablePath = path.resolve(
    process.argv[3] || "release/win-unpacked/Chip AI Draw.exe",
)
const seed = fs.mkdtempSync(path.join(os.tmpdir(), "chip-storage-seed-"))
const legacy = fs.mkdtempSync(path.join(share, "chip-storage-upgrade-"))

async function probe(profile, expected, writeValue) {
    const env = {
        ...process.env,
        LOCALAPPDATA: path.join(seed, "local-app-data"),
        CHIP_DRAW_USER_DATA_DIR: profile,
        NEXT_TELEMETRY_DISABLED: "1",
    }
    delete env.ELECTRON_RUN_AS_NODE
    const app = await electron.launch({ executablePath, env, timeout: 90000 })
    try {
        const page = await app.firstWindow({ timeout: 90000 })
        await page.waitForURL(/127\.0\.0\.1/, { timeout: 60000 })
        const browserPath = await app.evaluate(({ app }) =>
            app.getPath("sessionData"),
        )
        const result = await page.evaluate(
            async ({ writeValue }) => {
                const { quota } = await navigator.storage.estimate()
                const db = await new Promise((resolve, reject) => {
                    const request = indexedDB.open(
                        "circuit-upgrade-verification",
                        1,
                    )
                    request.onupgradeneeded = () =>
                        request.result.createObjectStore("records")
                    request.onsuccess = () => resolve(request.result)
                    request.onerror = () => reject(request.error)
                })
                const oldLocal = localStorage.getItem("circuit-upgrade-probe")
                const tx = db.transaction("records", "readwrite")
                const store = tx.objectStore("records")
                const get = store.get("history")
                const done = new Promise((resolve, reject) => {
                    tx.oncomplete = resolve
                    tx.onabort = () => reject(tx.error)
                })
                store.put(writeValue, "history")
                await done
                const old = get.result ?? null
                db.close()
                localStorage.setItem("circuit-upgrade-probe", writeValue)
                return { old, oldLocal, quota }
            },
            { writeValue },
        )
        assert.equal(result.old, expected)
        assert.equal(result.oldLocal, expected)
        assert.ok(result.quota > 0)
        return { browserPath, origin: new URL(page.url()).origin }
    } finally {
        await app.close()
    }
}
try {
    const original = await probe(seed, null, "first drawing")
    for (const item of ["IndexedDB", "Local Storage"]) {
        fs.cpSync(path.join(seed, item), path.join(legacy, item), {
            recursive: true,
        })
    }
    const imported = await probe(legacy, "first drawing", "second drawing")
    assert.equal(original.origin, imported.origin)
    assert.equal(path.isAbsolute(imported.browserPath), true)
    assert.equal(imported.browserPath.startsWith("\\\\"), false)
    const reopened = await probe(legacy, "second drawing", "third drawing")
    assert.equal(reopened.browserPath, imported.browserPath)
    assert.ok(fs.existsSync(path.join(legacy, "IndexedDB")))
    console.log(
        "PASS local IndexedDB write, UNC profile import, local storage import, and a second write recovered after a packaged Electron restart",
    )
} finally {
    for (const dir of [seed, legacy])
        fs.rmSync(dir, {
            recursive: true,
            force: true,
            maxRetries: 8,
            retryDelay: 250,
        })
}
