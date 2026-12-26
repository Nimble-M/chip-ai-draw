import { join } from "node:path"
import { createLocalLibraryStore } from "../../chip-core/node-library-store.ts"

export {
    readLibraryFile,
    writeNewFile,
} from "../../chip-core/node-library-store.ts"
export function createMcpCircuitLibrary(dataDir?: string | null) {
    return dataDir === undefined
        ? createLocalLibraryStore()
        : createLocalLibraryStore(
              dataDir ? join(dataDir, "circuit-libraries") : null,
          )
}
