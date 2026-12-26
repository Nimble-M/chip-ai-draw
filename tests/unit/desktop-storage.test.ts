// @vitest-environment node
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cacheRoot } from "@/electron/main/desktop-profile"
import { logStartup, startupLogPath } from "@/electron/main/startup-log"
import { writeJsonAtomic } from "@/lib/atomic-json"

const profile = vi.hoisted(() => ({ dir: "" }))
vi.mock("electron", () => ({ app: { getPath: () => profile.dir } }))
beforeEach(() => {
    profile.dir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-storage-"))
})
afterEach(() => fs.rmSync(profile.dir, { recursive: true, force: true }))

describe("desktop storage", () => {
    it("separates per-profile caches and ignores relative XDG paths", () => {
        const root = (name: string, xdg?: string) =>
            cacheRoot(name, "linux", "/home/test", { XDG_CACHE_HOME: xdg })
        expect(root("one", "relative")).toEqual(root("one"))
        expect(root("one")).toMatch(
            /^\/home\/test\/\.cache\/chip-ai-draw\/[a-f0-9]{24}$/,
        )
        expect(root("one", "/tmp/cache")).toMatch(
            /^\/tmp\/cache\/chip-ai-draw\//,
        )
        expect(root("one")).not.toEqual(root("two"))
        expect(
            cacheRoot("/isolated", "linux", "/unused", {
                CHIP_DRAW_USER_DATA_DIR: "/isolated",
            }),
        ).toBe("/isolated/cache")
    })
    it("uses Windows local application data, preserving the browser profile", () => {
        const root = (name: string) =>
            cacheRoot(name, "win32", "C:\\Home", { LOCALAPPDATA: "C:\\Local" })
        expect(root("D:\\Portable")).toMatch(
            /^C:\\Local\\Chip AI Draw\\Cache\\[a-f0-9]{24}$/,
        )
        expect(root("D:\\Portable")).toEqual(root("d:\\portable"))
    })
    it("replaces complete settings and cleans up only its own staging file on failure", () => {
        const file = path.join(profile.dir, "data.json")
        fs.writeFileSync(file + ".tmp", "unrelated")
        writeJsonAtomic(file, { value: 1 })
        writeJsonAtomic(file, { value: 2 })
        expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ value: 2 })
        if (process.platform !== "win32")
            expect(fs.statSync(file).mode & 0o777).toBe(0o600)
        const target = path.join(profile.dir, "reserved")
        fs.mkdirSync(target)
        expect(() => writeJsonAtomic(target, {})).toThrow()
        expect(fs.readFileSync(file + ".tmp", "utf8")).toBe("unrelated")
        expect(fs.readdirSync(profile.dir).sort()).toEqual([
            "data.json",
            "data.json.tmp",
            "reserved",
        ])
    })
    it("rotates one bounded log and strips credentials and line breaks", () => {
        logStartup("app.launch")
        const log = startupLogPath()
        for (let i = 0; i < 2; i++) {
            fs.writeFileSync(log, "a".repeat(1024 * 1024))
            logStartup(
                "stage",
                "Bearer hidden-value\nhttps://test:pass@example.org",
            )
            const text = fs.readFileSync(log, "utf8")
            expect(text).not.toMatch(/hidden-value|test:pass/)
            expect(text.trim().split("\n")).toHaveLength(1)
            expect(fs.statSync(log + ".1").size).toBe(1024 * 1024)
        }
        expect(fs.readdirSync(path.dirname(log))).toHaveLength(2)
    })
})
