#!/usr/bin/env node
// Modified for Chip AI Draw (2026): ship the selected runtime without old build outputs.

/**
 * Prepare standalone directory for Electron packaging
 * Copies the Next.js standalone output to a temp directory
 * that electron-builder can properly include
 */

import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import copyDereferenced from "./copy-dereferenced.cjs"
import runtimeSelector from "./standalone-runtime.cjs"

const __dirname = fileURLToPath(new URL(".", import.meta.url))
const rootDir = join(__dirname, "..")

const standaloneDir = join(rootDir, ".next", "standalone")
const staticDir = join(rootDir, ".next", "static")
const targetDir = join(rootDir, "electron-standalone")

console.log("Preparing Electron build...")

// Clean target directory
if (existsSync(targetDir)) {
    console.log("Cleaning previous build...")
    rmSync(targetDir, { recursive: true })
}

// Create target directory
mkdirSync(targetDir, { recursive: true })

// Copy standalone (includes node_modules)
console.log("Copying standalone directory...")
const selection = runtimeSelector.copyStandaloneRuntime(
    standaloneDir,
    targetDir,
)
console.log(`Excluded from runtime: ${selection.excluded.join(", ") || "none"}`)

// Next embeds the build checkout in both the server entry and its manifest.
// The packaged server runs from its standalone directory on the user's PC.
const serverFile = join(targetDir, "server.js")
const manifestFile = join(targetDir, ".next", "required-server-files.json")
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"))
const buildRoots = new Set(
    [rootDir, manifest.appDir, manifest.config?.outputFileTracingRoot].filter(
        Boolean,
    ),
)
const portableManifest = JSON.stringify(manifest, (_key, value) =>
    buildRoots.has(value) ? "." : value,
)
writeFileSync(manifestFile, portableManifest)
let server = readFileSync(serverFile, "utf8")
for (const directory of buildRoots)
    server = server.replaceAll(JSON.stringify(directory), "__dirname")
writeFileSync(serverFile, server)

// Next.js copies the build machine's .env files into standalone; don't ship
// them, they can hold the builder's API keys
for (const entry of readdirSync(targetDir)) {
    if (entry.startsWith(".env")) {
        console.warn(`Removing ${entry} so it is not packaged into the app`)
        rmSync(join(targetDir, entry))
    }
}

// Copy static files
console.log("Copying static files...")
const targetStaticDir = join(targetDir, ".next", "static")
copyDereferenced(staticDir, targetStaticDir, (file) => !file.endsWith(".map"))

// Copy public folder (required for favicons and other assets)
console.log("Copying public folder...")
const publicDir = join(rootDir, "public")
const targetPublicDir = join(targetDir, "public")
if (existsSync(publicDir)) {
    copyDereferenced(
        publicDir,
        targetPublicDir,
        (file) => !file.endsWith(".map"),
    )
}

console.log("Done! Files prepared in electron-standalone/")
