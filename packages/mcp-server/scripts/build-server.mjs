// Bundle the shared chip core with the server, retaining the existing
// dist/index.js executable and dist asset layout in the distributable package.
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..")
const rootRequire = createRequire(join(pkg, "../../package.json"))
const { build } = await import(rootRequire.resolve("esbuild"))
await build({
    entryPoints: [join(pkg, "src/index.ts")],
    outfile: join(pkg, "dist/index.js"),
    platform: "node",
    target: "node18",
    format: "esm",
    bundle: true,
    packages: "external",
    sourcemap: true,
})
