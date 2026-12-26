import { createHash, randomUUID } from "node:crypto"
import {
    link,
    mkdir,
    readFile,
    rename,
    unlink,
    writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import { parseDrawioFileContent } from "./load-diagram.ts"
import { listPagesFromDoc, parseMxfile } from "./pages.ts"

export const fileHash = (content: string) =>
    createHash("sha256").update(content).digest("hex")
export async function writeDrawingFile(
    path: string,
    xml: string,
    options: { overwrite: boolean; singlePage: boolean; baseline?: string },
) {
    const dir = dirname(path)
    await mkdir(dir, { recursive: true })
    const temp = join(dir, ".chip-drawing-" + randomUUID() + ".tmp")
    try {
        await writeFile(temp, xml, { flag: "wx" })
        try {
            await link(temp, path)
            return
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
        }
        const existing = await readFile(path, "utf8")
        if (options.singlePage) {
            const parsed = parseDrawioFileContent(existing)
            const doc = parsed.ok && parseMxfile(parsed.xml)
            if (!doc || listPagesFromDoc(doc).length !== 1)
                throw new Error(
                    "A single-page export must use a different path from an existing multi-page drawing. Save the selected page to a new file.",
                )
        }
        if (!options.overwrite)
            throw new Error(
                "File exists. Export to a new path or explicitly pass overwrite:true.",
            )
        if (options.baseline && fileHash(existing) !== options.baseline)
            throw new Error(
                "The destination changed since load/export. Reload it before overwriting, or use a new path.",
            )
        await rename(temp, path)
    } finally {
        await unlink(temp).catch((e: NodeJS.ErrnoException) => {
            if (e.code !== "ENOENT") throw e
        })
    }
}
