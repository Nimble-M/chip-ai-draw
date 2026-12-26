const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

// Check expanded Electron resources before NSIS compresses them. Print only
// the package member, since the sensitive value itself should stay local.
function checkReleasePrivacy(directory, project) {
    const privatePaths = [path.resolve(project), os.homedir()]
    const forms = new Set()
    for (const value of privatePaths) {
        if (value.length <= 3) continue
        forms.add(value)
        forms.add(value.replaceAll("\\", "/"))
        forms.add(JSON.stringify(value).slice(1, -1))
    }
    const needles = [...forms].flatMap((s) => [
        Buffer.from(s),
        Buffer.from(s, "utf16le"),
    ])
    function inspect(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                inspect(file)
                continue
            }
            if (!entry.isFile())
                throw Error("Unexpected link in release resources")
            const data = fs.readFileSync(file)
            if (needles.some((needle) => data.includes(needle)))
                throw Error(
                    `Private path in release member ${path.relative(directory, file)}`,
                )
        }
    }
    inspect(directory)
}
module.exports = { checkReleasePrivacy }
