#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const sections = [
    "Chip AI Draw — bundled third-party notices",
    "Next AI Draw.io: Copyright 2024 Dayuan Jiang. Apache-2.0. See LICENSES/Apache-2.0.txt and NOTICE.",
    "draw.io v32.0.2: JGraph Ltd and contributors. See notices below and bundled draw.io files.",
    "Electron/Chromium license texts accompany the application as LICENSE.electron.txt and LICENSES.chromium.html.",
    "The following texts cover production dependencies (including those compiled into Next.js chunks), the standalone runtime, and bundled draw.io assets.",
]
const names = []
function walk(directory, onFile, skipNestedModules = false) {
    if (!fs.existsSync(directory)) return
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            if (skipNestedModules && entry.name === "node_modules") continue
            walk(file, onFile, skipNestedModules)
        } else if (entry.isFile()) onFile(file, entry.name)
    }
}
// A dependency bundled into a Next.js chunk is absent from standalone's
// node_modules but its copyright/license must still travel with the binary.
function resolvePackage(name, from) {
    let directory = from
    while (true) {
        const file = path.join(directory, "node_modules", name, "package.json")
        if (fs.existsSync(file)) return file
        const parent = path.dirname(directory)
        if (parent === directory) return null
        directory = parent
    }
}
const sourcePackage = JSON.parse(fs.readFileSync("package.json", "utf8"))
const pending = Object.keys({
    ...sourcePackage.dependencies,
    ...sourcePackage.optionalDependencies,
})
    .map((name) => resolvePackage(name, root))
    .filter(Boolean)
const visited = new Set()
while (pending.length) {
    const file = pending.pop()
    if (visited.has(file)) continue
    visited.add(file)
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"))
    const directory = path.dirname(file)
    names.push(
        `${pkg.name}@${pkg.version}: ${JSON.stringify(pkg.license ?? pkg.licenses ?? "see bundled package")}`,
    )
    walk(
        directory,
        (noticeFile, name) => {
            if (
                /^(?:.*[-_. ])?(?:licen[cs]e|notice|copying|copyright|unlicense)([.\-_ ]|$)/i.test(
                    name,
                )
            )
                sections.push(
                    `===== Production dependency ${pkg.name}@${pkg.version}/${path.relative(directory, noticeFile)} =====\n${fs.readFileSync(noticeFile, "utf8")}`,
                )
        },
        true,
    )
    for (const name of Object.keys({
        ...pkg.dependencies,
        ...pkg.optionalDependencies,
        ...pkg.peerDependencies,
    })) {
        const dependency = resolvePackage(name, directory)
        if (dependency && !visited.has(dependency)) pending.push(dependency)
    }
}
const runtime = path.join(root, "electron-standalone", "node_modules")
if (!fs.existsSync(runtime)) throw new Error("Run electron:prepare first")
walk(runtime, (file, name) => {
    if (name === "package.json") {
        try {
            const pkg = JSON.parse(fs.readFileSync(file, "utf8"))
            if (pkg.name && pkg.version)
                names.push(
                    `${pkg.name}@${pkg.version}: ${JSON.stringify(pkg.license ?? pkg.licenses ?? "see bundled package")}`,
                )
        } catch {
            // Not every package.json in test fixtures describes a package.
        }
    }
    if (/^(licen[cs]e|notice|copying)([.\-_ ]|$)/i.test(name)) {
        sections.push(
            `===== ${path.relative(path.join(root, "electron-standalone"), file)} =====\n${fs.readFileSync(file, "utf8")}`,
        )
    }
})
walk(path.join(root, "public", "drawio"), (file, name) => {
    if (/^(licen[cs]e|notice|copying)([.\-_ ]|$)/i.test(name))
        sections.push(
            `===== draw.io/${path.relative(path.join(root, "public", "drawio"), file)} =====\n${fs.readFileSync(file, "utf8")}`,
        )
})
sections.splice(
    5,
    0,
    `Runtime package inventory:\n${[...new Set(names)].sort().join("\n")}`,
)
fs.writeFileSync(
    path.join(root, "docs", "third-party-notices.txt"),
    sections
        .join("\n\n")
        .replace(/\r\n/g, "\n")
        .replace(/[ \t]+$/gm, ""),
)
console.log(`Collected notices for ${new Set(names).size} runtime packages`)
