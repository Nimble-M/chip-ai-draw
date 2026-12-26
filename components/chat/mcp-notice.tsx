// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useDictionary } from "@/hooks/use-dictionary"

export function McpNotice({ className }: { className?: string }) {
    const { lang } = useParams<{ lang: string }>()
    const { examples } = useDictionary()
    return (
        <p className={className} data-testid="mcp-notice">
            <Link
                href={"/" + lang + "/mcp"}
                className="underline underline-offset-2"
            >
                {examples.mcpServer}
            </Link>
        </p>
    )
}
