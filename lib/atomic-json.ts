import { randomUUID } from "node:crypto"
import {
    closeSync,
    fsyncSync,
    openSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from "node:fs"

// Keep the old file intact until the new contents are flushed. Create the
// staging file exclusively in the same directory for a single rename.
export function writeJsonAtomic(file: string, value: unknown) {
    const text = JSON.stringify(value, null, 2)
    const tmp = file + "." + randomUUID() + ".tmp"
    const fd = openSync(tmp, "wx", 0o600)
    try {
        try {
            writeFileSync(fd, text)
            fsyncSync(fd)
        } finally {
            closeSync(fd)
        }
        renameSync(tmp, file)
    } catch (error) {
        try {
            unlinkSync(tmp)
        } catch {
            /* Preserve the original error. */
        }
        throw error
    }
}
