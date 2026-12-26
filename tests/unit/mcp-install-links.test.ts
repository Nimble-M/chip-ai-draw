// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { MCP_INSTALL } from "@/components/site/site-texts"

const read = (path: string) => readFileSync(path, "utf8")
const pkg = JSON.parse(read("packages/mcp-server/package.json"))

describe("the independent MCP distribution", () => {
    it("matches the package and executable in the local setup instructions", () => {
        expect(pkg.name).toBe("@nimble-minion/chip-ai-draw-mcp")
        expect(pkg.bin["chip-ai-draw-mcp"]).toBe("./dist/index.js")
        expect(MCP_INSTALL).toBe("npm install -g ./chip-ai-draw-mcp.tgz")
        expect(read("packages/mcp-server/README.md")).toContain(MCP_INSTALL)
    })

    it("uses the local executable in the client extension", () => {
        const extension = JSON.parse(read("gemini-extension.json"))
        expect(extension.mcpServers["chip-ai-draw"].command).toBe(
            "chip-ai-draw-mcp",
        )
        expect(extension.version).toBe(pkg.version)
    })
})
