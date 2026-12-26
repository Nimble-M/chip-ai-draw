import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

const exampleDirectory = join(process.cwd(), "examples", "chip")

export const dynamic = "force-static"
export const dynamicParams = false

export async function generateStaticParams() {
    return (await readdir(exampleDirectory))
        .filter((name) => /^[a-z0-9-]+\.(?:drawio|chiplib\.json)$/.test(name))
        .map((name) => ({ name }))
}

export async function GET(
    _request: Request,
    { params }: { params: Promise<{ name: string }> },
) {
    const { name } = await params
    const examples = await generateStaticParams()
    if (!examples.some((example) => example.name === name)) {
        return new Response(null, { status: 404 })
    }
    const xml = await readFile(join(exampleDirectory, name), "utf8")
    return new Response(xml, {
        headers: {
            "Content-Type": name.endsWith(".json")
                ? "application/json; charset=utf-8"
                : "application/xml; charset=utf-8",
            "Content-Disposition": `attachment; filename="${name}"`,
        },
    })
}
