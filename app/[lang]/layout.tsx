// Modified for Chip AI Draw (2026): chip drawing and desktop support. See MODIFICATIONS.md.
import { GoogleAnalytics } from "@next/third-parties/google"
import type { Metadata, Viewport } from "next"
import localFont from "next/font/local"
import { notFound } from "next/navigation"
import Script from "next/script"
import { LocaleProvider } from "@/components/canvas/locale-context"
import { AppToaster } from "@/components/workspace/app-toaster"
import { DiagramProvider } from "@/contexts/diagram-context"
import { DictionaryProvider } from "@/hooks/use-dictionary"
import type { Locale } from "@/lib/i18n/config"
import { i18n } from "@/lib/i18n/config"
import { getDictionary, hasLocale } from "@/lib/i18n/dictionaries"
import { localeAlternates, OG_IMAGE, OG_LOCALE, SITE_URL } from "@/lib/seo"
import { THEME_INIT_SCRIPT } from "@/stores/settings-store"

import "../globals.css"

const instrumentSans = localFont({
    variable: "--font-latin",
    src: "../../node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
    weight: "400 700",
    // Chinese and Japanese text falls through to system fonts, in the
    // order globals.css picks for the page's language
    fallback: [],
})

const jetbrainsMono = localFont({
    variable: "--font-mono",
    src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
    weight: "100 800",
})

export const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    maximumScale: 1,
    userScalable: false,
}

// Generate static params for all locales
export async function generateStaticParams() {
    return i18n.locales.map((locale) => ({ lang: locale }))
}

// Generate metadata per locale
export async function generateMetadata({
    params,
}: {
    params: Promise<{ lang: string }>
}): Promise<Metadata> {
    const { lang: rawLang } = await params
    const lang: Locale = hasLocale(rawLang) ? rawLang : i18n.defaultLocale

    const titles: Record<Locale, string> = {
        en: "Chip AI Draw - HBM & DRAM Diagrams",
        zh: "Chip AI Draw - HBM / DRAM 芯片绘图",
        ja: "Chip AI Draw - HBM / DRAM ダイアグラム",
        "zh-Hant": "Chip AI Draw - HBM / DRAM 晶片繪圖",
    }

    const descriptions: Record<Locale, string> = {
        en: "Draw HBM and DRAM architecture and parametric chip arrays with an AI assistant and a native draw.io canvas.",
        zh: "面向 HBM、DRAM 的芯片绘图工具：TSV、Pad、µbump 参数化示意图和架构图，支持 AI 生成、手动编辑与对话修改。",
        ja: "AI アシスタントと draw.io キャンバスで、HBM・DRAM の構成図やパラメトリック配列を編集できます。",
        "zh-Hant":
            "使用 AI 與 draw.io 畫布編輯 HBM、DRAM 架構圖和參數化晶片陣列。",
    }

    return {
        title: titles[lang],
        description: descriptions[lang],
        keywords: [
            "AI diagram generator",
            "AWS architecture",
            "flowchart creator",
            "draw.io",
            "AI drawing tool",
            "technical diagrams",
            "diagram automation",
            "free diagram generator",
            "online diagram maker",
        ],
        authors: [{ name: "Nimble_Minion" }],
        creator: "Chip AI Draw",
        publisher: "Chip AI Draw",
        metadataBase: new URL(SITE_URL),
        openGraph: {
            title: titles[lang],
            description: descriptions[lang],
            type: "website",
            url: `/${lang}`,
            siteName: "Chip AI Draw",
            locale: OG_LOCALE[lang],
            images: [
                {
                    ...OG_IMAGE,
                    alt: "Chip AI Draw - AI-powered diagram creation tool",
                },
            ],
        },
        twitter: {
            card: "summary_large_image",
            title: titles[lang],
            description: descriptions[lang],
            images: ["/architecture.png"],
        },
        robots: {
            index: true,
            follow: true,
            googleBot: {
                index: true,
                follow: true,
                "max-video-preview": -1,
                "max-image-preview": "large",
                "max-snippet": -1,
            },
        },
        icons: {
            icon: "/favicon.ico",
        },
        // The home page's; other pages set their own
        alternates: localeAlternates(lang, ""),
    }
}

export default async function RootLayout({
    children,
    params,
}: Readonly<{
    children: React.ReactNode
    params: Promise<{ lang: string }>
}>) {
    const { lang } = await params
    if (!hasLocale(lang)) notFound()
    const validLang = lang as Locale
    const dictionary = await getDictionary(validLang)

    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: "Chip AI Draw",
        applicationCategory: "DesignApplication",
        operatingSystem: "Web, Windows, macOS, Linux",
        description:
            "Draw and edit HBM and DRAM architectures and parametric arrays with an AI assistant. Chip AI Draw includes a desktop workspace and a local MCP server.",
        url: SITE_URL,
        sameAs: ["https://github.com/Nimble-M/chip-ai-draw"],
        inLanguage: validLang,
        offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD",
        },
    }

    return (
        <html lang={validLang} suppressHydrationWarning>
            <head>
                {/* Apply dark mode before the first paint (no white flash) */}
                <Script id="theme-init" strategy="beforeInteractive">
                    {THEME_INIT_SCRIPT}
                </Script>
                <script
                    type="application/ld+json"
                    dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
                />
            </head>
            <body
                className={`${instrumentSans.variable} ${jetbrainsMono.variable} antialiased`}
            >
                <DictionaryProvider dictionary={dictionary}>
                    <LocaleProvider locale={validLang}>
                        <DiagramProvider>{children}</DiagramProvider>
                    </LocaleProvider>
                    {/* Inside: toasts such as the quota one read the dictionary */}
                    <AppToaster />
                </DictionaryProvider>
            </body>
            {process.env.NEXT_PUBLIC_GA_ID && (
                <GoogleAnalytics gaId={process.env.NEXT_PUBLIC_GA_ID} />
            )}
        </html>
    )
}
