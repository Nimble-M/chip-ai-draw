#!/usr/bin/env node
// Render the repository-native SVG once; generated PNG/ICO are committed.
import fs from "node:fs"
import sharp from "sharp"

const png = await sharp("resources/chip-icon.svg")
    .resize(256, 256)
    .png()
    .toBuffer()
fs.writeFileSync("resources/chip-icon.png", png)
const header = Buffer.alloc(22)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(1, 4)
header.writeUInt16LE(1, 10)
header.writeUInt16LE(32, 12)
header.writeUInt32LE(png.length, 14)
header.writeUInt32LE(22, 18)
fs.writeFileSync("resources/chip-icon.ico", Buffer.concat([header, png]))
