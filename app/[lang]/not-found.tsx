// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import "@/components/site/site.css"
import type { Metadata } from "next"
import { NotFoundPage } from "@/components/site/not-found-page"

// A not-found page gets no params, so its title stays in English
export const metadata: Metadata = {
    title: "Page not found | Chip AI Draw",
}

export default function NotFound() {
    return <NotFoundPage />
}
