const { existsSync, readdirSync, statSync } = require("node:fs")
const path = require("node:path")
const copyDereferenced = require("./copy-dereferenced.cjs")

// The portable app executes the compiled JavaScript. Type declarations,
// TypeScript sources and development source maps are unnecessary at runtime.
const runtimeFile = (file) => !/\.(?:[cm]?ts|tsx|map)$/i.test(file)

/** Next tracing may discover old build outputs through Markdown/file reads.
 * Select the runtime explicitly so a previous release can never pack itself.
 */
function copyStandaloneRuntime(source, target) {
    for (const required of [
        "server.js",
        "package.json",
        ".next",
        "node_modules",
    ]) {
        if (!existsSync(path.join(source, required)))
            throw new Error(`Incomplete standalone runtime: ${required}`)
    }
    const copied = []
    for (const file of [
        "server.js",
        "package.json",
        "README.md",
        "MODIFICATIONS.md",
    ]) {
        if (existsSync(path.join(source, file))) {
            copyDereferenced(path.join(source, file), path.join(target, file))
            copied.push(file)
        }
    }
    for (const entry of readdirSync(path.join(source, ".next"))) {
        if (
            [
                "cache",
                "dev",
                "standalone",
                "trace",
                "diagnostics",
                "types",
            ].includes(entry)
        )
            continue
        copyDereferenced(
            path.join(source, ".next", entry),
            path.join(target, ".next", entry),
            runtimeFile,
        )
    }
    copyDereferenced(
        path.join(source, "node_modules"),
        path.join(target, "node_modules"),
        runtimeFile,
    )
    function copyDocs(directory, destination) {
        if (!existsSync(directory)) return
        for (const name of readdirSync(directory)) {
            const file = path.join(directory, name)
            if (statSync(file).isDirectory())
                copyDocs(file, path.join(destination, name))
            else if (/\.(md|mdx|png|jpe?g|svg|webp|gif)$/i.test(name))
                copyDereferenced(file, path.join(destination, name))
        }
    }
    copyDocs(path.join(source, "docs"), path.join(target, "docs"))
    for (const name of ["claude-plugin", "dsh-plugin", "mcp-server"]) {
        const relative = path.join("packages", name, "README.md")
        if (existsSync(path.join(source, relative)))
            copyDereferenced(
                path.join(source, relative),
                path.join(target, relative),
            )
    }
    return {
        selected: [
            ...copied,
            ".next",
            "node_modules",
            "docs",
            "packages/*/README.md",
        ],
        excluded: readdirSync(source).filter(
            (name) =>
                ![
                    ...copied,
                    ".next",
                    "node_modules",
                    "docs",
                    "packages",
                ].includes(name),
        ),
    }
}

module.exports = { copyStandaloneRuntime }
