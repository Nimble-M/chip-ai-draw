// @vitest-environment node
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const {
    copyStandaloneRuntime,
} = require("../../scripts/standalone-runtime.cjs")

describe("portable runtime selection", () => {
    it("keeps runtime modules and documentation while excluding recursive releases and private files", () => {
        const root = mkdtempSync(path.join(tmpdir(), "chip-runtime-"))
        const source = path.join(root, "standalone"),
            destination = path.join(root, "runtime")
        function file(name: string, value = name) {
            const target = path.join(source, name)
            mkdirSync(path.dirname(target), { recursive: true })
            writeFileSync(target, value)
        }
        for (const name of [
            "server.js",
            "package.json",
            ".next/BUILD_ID",
            ".next/server/app.js",
            "node_modules/next/LICENSE",
            "instrumentation.ts",
            ".next/server/app.js.map",
            "docs/cn/guide.md",
            "packages/mcp-server/README.md",
        ])
            file(name)
        for (const name of [
            "release/win-unpacked/resources/standalone/release/old.exe",
            "electron-standalone/release/old.exe",
            "electron-app/package.json",
            ".env.local",
            "data/settings.json",
            ".local/credential",
            ".next/cache/old",
            ".next/standalone/release/old",
            "tests/debug.ts",
            "docs/benchmark.json",
            "packages/mcp-server/dist/index.js",
        ])
            file(name)
        const result = copyStandaloneRuntime(source, destination)
        expect(
            readFileSync(
                path.join(destination, "node_modules/next/LICENSE"),
                "utf8",
            ),
        ).toBe("node_modules/next/LICENSE")
        expect(existsSync(path.join(destination, ".next/server/app.js"))).toBe(
            true,
        )
        expect(existsSync(path.join(destination, "docs/cn/guide.md"))).toBe(
            true,
        )
        expect(
            existsSync(path.join(destination, "packages/mcp-server/README.md")),
        ).toBe(true)
        for (const name of [
            "release",
            "electron-standalone",
            "electron-app",
            "data",
            ".env.local",
            ".local",
            "tests",
            ".next/cache",
            ".next/standalone",
            ".next/server/app.js.map",
            "instrumentation.ts",
            "docs/benchmark.json",
            "packages/mcp-server/dist",
        ])
            expect(existsSync(path.join(destination, name)), name).toBe(false)
        expect(result.excluded).toContain("release")
    })
})
