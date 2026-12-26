#!/usr/bin/env node
// Only the bundled Electron entry points belong in app.asar. Next's runtime
// dependencies live once in resources/standalone, not duplicated in app.asar.
import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
const target = path.join(root, "electron-app")
fs.mkdirSync(target, { recursive: true })
fs.cpSync(
    path.join(root, "dist-electron"),
    path.join(target, "dist-electron"),
    {
        recursive: true,
    },
)
fs.writeFileSync(
    path.join(target, "package.json"),
    JSON.stringify(
        {
            name: pkg.name,
            productName: "Chip AI Draw",
            version: pkg.version,
            description: pkg.description,
            author: pkg.author,
            license: pkg.license,
            main: pkg.main,
        },
        null,
        2,
    ),
)
console.log("Prepared minimal Electron app in electron-app/")
