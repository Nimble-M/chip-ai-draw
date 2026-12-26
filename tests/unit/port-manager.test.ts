// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const userData = vi.hoisted(() => ({ dir: "" }))
vi.mock("electron", () => ({
    app: { isPackaged: true, getPath: () => userData.dir },
}))

// Ports that fail to listen, with the error code
const busy = vi.hoisted(() => ({ ports: {} as Record<number, string> }))
vi.mock("node:net", () => ({
    default: {
        createServer: () => {
            const handlers: Record<string, (arg?: unknown) => void> = {}
            const server = {
                once: (event: string, cb: (arg?: unknown) => void) => {
                    handlers[event] = cb
                    return server
                },
                listen: (port: number) => {
                    const code = busy.ports[port]
                    if (code) handlers.error?.({ code })
                    else handlers.listening?.()
                },
                close: () => {},
            }
            return server
        },
    },
}))

import {
    findAvailablePort,
    noteNoChats,
    rememberChatPort,
    resetAllocatedPort,
} from "@/electron/main/port-manager"

/** Chats saved under http://127.0.0.1:<port>, as Electron stores them */
const storeData = (port: number) =>
    mkdirSync(
        join(
            userData.dir,
            "IndexedDB",
            `http_127.0.0.1_${port}.indexeddb.leveldb`,
        ),
        { recursive: true },
    )
const launch = () => findAvailablePort(false)

beforeEach(() => {
    userData.dir = mkdtempSync(join(tmpdir(), "port-manager-"))
    busy.ports = {}
    resetAllocatedPort()
})

afterEach(() => rmSync(userData.dir, { recursive: true, force: true }))

describe("findAvailablePort", () => {
    it("uses the dedicated Chip AI Draw primary port first", async () => {
        expect(await launch()).toBe(13771)
        storeData(13771)
        storeData(13772)
        expect(await launch()).toBe(13771)
    })

    it("uses 13772 when only it has the user's chats", async () => {
        // Windows reserved 13771 when they started using the app
        storeData(13772)
        expect(await launch()).toBe(13772)
    })

    it("goes back to the port with the chats once it is free", async () => {
        // The previous version still quitting after an update, or Windows
        // reserving port ranges for one boot
        storeData(13771)
        busy.ports[13771] = "EADDRINUSE"
        expect(await launch()).toBe(13772)
        storeData(13772)
        busy.ports = {}
        expect(await launch()).toBe(13771)
    })

    it("falls back to the next ports", async () => {
        storeData(13772)
        busy.ports[13772] = "EADDRINUSE"
        expect(await launch()).toBe(13771)
        busy.ports[13771] = "EACCES"
        expect(await launch()).toBe(13773)
    })
})

describe("the port where chats were last saved", () => {
    it("opens there first", async () => {
        // Windows reserved 13771 for a while, and the user kept working
        storeData(13771)
        busy.ports[13771] = "EACCES"
        expect(await launch()).toBe(13772)
        storeData(13772)
        rememberChatPort()
        busy.ports = {}
        expect(await launch()).toBe(13772)
    })

    it("does not move after a launch elsewhere that saved nothing", async () => {
        storeData(13771)
        expect(await launch()).toBe(13771)
        rememberChatPort()
        busy.ports[13771] = "EADDRINUSE"
        expect(await launch()).toBe(13772)
        storeData(13772)
        busy.ports = {}
        expect(await launch()).toBe(13771)
    })

    it("never stores a last-resort port, which changes between launches", async () => {
        busy.ports[13771] = "EACCES"
        busy.ports[13772] = "EADDRINUSE"
        expect(await launch()).toBe(13773)
        rememberChatPort()
        busy.ports = {}
        expect(await launch()).toBe(13771)
    })

    it("tries the other port after opening on one without chats", async () => {
        // Split before this version: chats only on 13772, and a launch on
        // 13771 created that origin's folder
        storeData(13772)
        storeData(13771)
        expect(await launch()).toBe(13771)
        noteNoChats()
        expect(await launch()).toBe(13772)
        // Once a choice is stored, an empty page changes nothing
        noteNoChats()
        expect(await launch()).toBe(13772)
    })

    it("stays put for a new user", async () => {
        expect(await launch()).toBe(13771)
        noteNoChats()
        expect(await launch()).toBe(13771)
    })
})
