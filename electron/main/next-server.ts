// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { existsSync } from "node:fs"
import path from "node:path"
import { app, type UtilityProcess, utilityProcess } from "electron"
import {
    findAvailablePort,
    getAllocatedPort,
    isPortAvailable,
} from "./port-manager"
import { waitForLocalServer } from "./server-readiness"
import { logStartup } from "./startup-log"
import { setAppUrl } from "./window-manager"

let serverProcess: UtilityProcess | null = null

// Start and restart run one at a time, so overlapping calls (e.g. two quick
// proxy changes) can't leave two servers running
let serverQueue: Promise<unknown> = Promise.resolve()

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = serverQueue.then(task)
    serverQueue = result.catch(() => {})
    return result
}

/**
 * Start the Next.js standalone server using Electron's utilityProcess
 * This API is designed for running Node.js code in the background
 */
export function startNextServer(): Promise<string> {
    return runExclusive(startServer)
}

async function startServer(): Promise<string> {
    // The standalone server shipped in the packaged app's resources
    const resourcePath = path.join(process.resourcesPath, "standalone")
    const serverPath = path.join(resourcePath, "server.js")

    console.log(`Starting Next.js server from: ${resourcePath}`)
    console.log(`Server script path: ${serverPath}`)

    // Verify server script exists before attempting to start
    if (!existsSync(serverPath)) {
        throw new Error(
            `Server script not found at ${serverPath}. ` +
                "Please ensure the app was built correctly with 'npm run build'.",
        )
    }

    // Find an available port (the fixed ports 61337 / 13370, then fallbacks)
    const port = await findAvailablePort()
    console.log(`Using port: ${port}`)
    logStartup("server.launch", `port=${port} resources=${resourcePath}`)

    // Set up environment variables
    const env: Record<string, string> = {
        NODE_ENV: "production",
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        // Enable Node.js built-in proxy support for fetch (Node.js 24+)
        NODE_USE_ENV_PROXY: "1",
        // The local server's env keys are the user's own, not a shared server's
        CHIP_AI_DRAW_DESKTOP: "1",
    }

    // Keep requests to local model servers (e.g. Ollama) off the proxy
    if (!process.env.NO_PROXY && !process.env.no_proxy) {
        env.NO_PROXY = "localhost,127.0.0.1,[::1]"
    }

    // Set cache directory to a writable location (user's app data folder)
    // This is necessary because the packaged app might be on a read-only volume
    env.NEXT_CACHE_DIR = path.join(app.getPath("userData"), "cache")
    // Portable EXEs extract resources to TEMP on every launch. Never keep
    // models or admin settings there: both must survive exit and upgrades.
    env.SETTINGS_FILE = path.join(app.getPath("userData"), "settings.json")
    env.AI_MODELS_CONFIG_PATH = path.join(
        app.getPath("userData"),
        "ai-models.json",
    )

    // Copy existing environment variables
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined && !env[key]) {
            env[key] = value
        }
    }

    // Debug: log proxy-related env vars
    console.log("Proxy env vars being passed to server:", {
        HTTP_PROXY: env.HTTP_PROXY || env.http_proxy ? "enabled" : "not set",
        HTTPS_PROXY: env.HTTPS_PROXY || env.https_proxy ? "enabled" : "not set",
        NODE_USE_ENV_PROXY: env.NODE_USE_ENV_PROXY || "not set",
    })

    // Use Electron's utilityProcess API for running Node.js in background
    // This is the recommended way to run Node.js code in Electron
    const proc = utilityProcess.fork(serverPath, [], {
        cwd: resourcePath,
        env,
        stdio: "pipe",
    })
    serverProcess = proc
    let startupStderr = ""

    proc.stdout?.on("data", (data) => {
        console.log(`[Next.js] ${data.toString().trim()}`)
        logStartup("server.stdout", data.toString().trim())
    })

    proc.stderr?.on("data", (data) => {
        startupStderr = (startupStderr + data.toString()).slice(-2000)
        console.error(`[Next.js Error] ${data.toString().trim()}`)
        logStartup("server.stderr", data.toString().trim())
    })

    proc.on("exit", (code) => {
        console.log(`Next.js server exited with code ${code}`)
        logStartup("server.exit", String(code))
        // An old server can exit after a new one started; keep the new one
        if (serverProcess === proc) {
            serverProcess = null
        }
    })

    const url = `http://127.0.0.1:${port}`
    const startup = new AbortController()
    const onStartupExit = (code: number) => {
        startup.abort(
            new Error(
                `本地绘图服务提前退出（${code}）。${startupStderr.trim()}`,
            ),
        )
    }
    proc.once("exit", onStartupExit)
    try {
        await waitForLocalServer(url, { signal: startup.signal })
    } finally {
        proc.removeListener("exit", onStartupExit)
    }
    console.log(`Next.js server started at ${url}`)
    logStartup("server.ready", url)

    return url
}

/**
 * Stop the Next.js server process and wait for it to exit
 */
export async function stopNextServer(): Promise<void> {
    const proc = serverProcess
    if (!proc) {
        return
    }
    console.log("Stopping Next.js server...")
    serverProcess = null

    // Resolves true when the process exits, false after the timeout
    const waitForExit = (ms: number) =>
        new Promise<boolean>((resolve) => {
            proc.once("exit", () => resolve(true))
            setTimeout(() => resolve(false), ms)
        })

    proc.kill()

    // Next.js waits for open requests (e.g. a streaming reply) before it
    // exits, so force kill it if it is still running after 5 seconds
    if (!(await waitForExit(5000)) && proc.pid) {
        console.warn("Next.js server did not exit in time, force killing it")
        try {
            process.kill(proc.pid, "SIGKILL")
        } catch (error) {
            console.error("Failed to force kill Next.js server:", error)
        }
        await waitForExit(2000)
    }

    // Additional wait for OS to release port
    await new Promise((resolve) => setTimeout(resolve, 500))
}

/**
 * Wait for the server to fully stop
 */
async function waitForServerStop(timeout = 5000): Promise<void> {
    const port = getAllocatedPort()
    if (port === null) {
        return
    }

    const start = Date.now()
    while (Date.now() - start < timeout) {
        const available = await isPortAvailable(port)
        if (available) {
            return
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    console.warn("Server stop timeout, port may still be in use")
}

/**
 * Restart the Next.js server with new environment variables
 */
export function restartNextServer(): Promise<string> {
    return runExclusive(async () => {
        console.log("Restarting Next.js server...")

        // Stop the current server and wait for it to exit
        await stopNextServer()

        // Wait for the port to be released
        await waitForServerStop()

        // Start the server again, and follow it if it moved to another port
        const url = await startServer()
        setAppUrl(url)
        return url
    })
}
