// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
// Copy non-TypeScript assets into dist/ after tsc, so they ship in the npm
// package ("files": ["dist"]).
import { cpSync, mkdirSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..")

// Shape library docs live at the repository root, shared with the web app
const libSrc = join(pkg, "../../docs/shape-libraries")
const libDest = join(pkg, "dist/shape-libraries")
mkdirSync(libDest, { recursive: true })
for (const file of readdirSync(libSrc)) {
    if (file.endsWith(".md") && file !== "README.md") {
        cpSync(join(libSrc, file), join(libDest, file))
    }
}

// Browser preview page (HTML, CSS and script)
cpSync(join(pkg, "src/preview"), join(pkg, "dist/preview"), {
    recursive: true,
})

// Include the upstream license, attribution and modification notices in every tarball.
for (const file of ["LICENSE", "NOTICE", "MODIFICATIONS.md"]) {
    cpSync(join(pkg, "../..", file), join(pkg, "dist", file))
}

for (const file of ["LICENSE", "NOTICE", "MODIFICATIONS.md", "LICENSES"]) {
    cpSync(join(pkg, "../..", file), join(pkg, file), { recursive: true })
}
cpSync(join(pkg, "../../LICENSES"), join(pkg, "dist/LICENSES"), {
    recursive: true,
})
