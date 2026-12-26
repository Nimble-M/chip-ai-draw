// Build from the native x64 Linux electron-builder directory. No signing or upload.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import {
    chmod,
    cp,
    mkdir,
    mkdtemp,
    readFile,
    rm,
    writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const version = JSON.parse(await readFile("package.json", "utf8")).version
if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    !/^\d+\.\d+\.\d+$/.test(version)
)
    throw Error("Expected Linux x64 and a numeric release version")
const release = resolve("release")
const source = join(release, "linux-unpacked")
const staging = await mkdtemp(join(tmpdir(), "chip-ai-draw-linux-"))
const label = `ChipAIDraw-Linux-x86_64-v${version}`
async function digest(file) {
    const hash = createHash("sha256")
    for await (const chunk of createReadStream(join(release, file)))
        hash.update(chunk)
    return hash.digest("hex") + "  " + file + "\n"
}
try {
    const deb = join(staging, "root")
    const app = join(deb, "opt", "chip-ai-draw")
    const write = async (file, text) => {
        const dest = join(deb, file)
        await mkdir(join(dest, ".."), { recursive: true })
        await writeFile(dest, text)
    }
    await cp(source, app, { recursive: true, verbatimSymlinks: true })
    await chmod(join(app, "chip-ai-draw"), 0o755)
    await chmod(join(app, "chrome-sandbox"), 0o4755)
    await write(
        "DEBIAN/control",
        `Package: chip-ai-draw
Version: ${version}
Architecture: amd64
Section: graphics
Priority: optional
Maintainer: Chip AI Draw <Nimble-M@users.noreply.github.com>
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libasound2 | libasound2t64, libgbm1, libx11-6, libxkbcommon0, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libcups2 | libcups2t64, libdrm2, libnotify4, libxtst6, xdg-utils
Description: Editable HBM and DRAM diagrams with optional AI assistance
`,
    )
    await write(
        "usr/share/applications/chip-ai-draw.desktop",
        `[Desktop Entry]
Name=Chip AI Draw
Type=Application
Exec=/opt/chip-ai-draw/chip-ai-draw
Icon=/opt/chip-ai-draw/resources/icon.png
Terminal=false
Categories=Graphics;Engineering;
`,
    )
    await write(
        "usr/bin/chip-ai-draw",
        '#!/bin/sh\nexec /opt/chip-ai-draw/chip-ai-draw "$@"\n',
    )
    await chmod(join(deb, "usr/bin/chip-ai-draw"), 0o755)
    execFileSync(
        "dpkg-deb",
        [
            "--root-owner-group",
            "-Zgzip",
            "-z3",
            "--build",
            deb,
            join(release, label + ".deb"),
        ],
        { stdio: "inherit" },
    )
    // The portable copy relies on the user namespace sandbox.
    await chmod(join(app, "chrome-sandbox"), 0o755)
    execFileSync(
        "tar",
        [
            "--owner=0",
            "--group=0",
            "--numeric-owner",
            "-czf",
            join(release, label + ".tar.gz"),
            "-C",
            join(deb, "opt"),
            "chip-ai-draw",
        ],
        { stdio: "inherit" },
    )
    await writeFile(
        join(release, label + ".sha256"),
        (await digest(label + ".deb")) + (await digest(label + ".tar.gz")),
    )
    console.log("Linux packages written to", release)
} finally {
    await rm(staging, { recursive: true, force: true })
}
