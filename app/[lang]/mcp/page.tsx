// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
import "@/components/site/site.css"
import type { Metadata } from "next"
import { CopyCommand } from "@/components/site/copy-command"
import { SiteFooter } from "@/components/site/site-footer"
import { SiteHeader } from "@/components/site/site-header"
import {
    MCP_INSTALL,
    PROJECT_URL,
    SITE_TEXTS,
} from "@/components/site/site-texts"
import { hasLocale } from "@/lib/i18n/dictionaries"
import { localeAlternates } from "@/lib/seo"
import { InstallTabs } from "./install-tabs"

type Props = { params: Promise<{ lang: string }> }

const descriptions = {
    en: "Use Chip AI Draw from an MCP client to draw and edit chip diagrams in a live local browser preview.",
    zh: "从 MCP 客户端创建和修改芯片图纸，并在本地浏览器实时预览和手动编辑。",
    "zh-Hant":
        "從 MCP 用戶端建立和修改晶片圖紙，並在本機瀏覽器即時預覽和手動編輯。",
    ja: "MCP クライアントからチップ図面を作成し、ローカルのブラウザーでプレビューや編集ができます。",
}

const clients = {
    claude: "claude mcp add --transport stdio chip-ai-draw -- chip-ai-draw-mcp",
    codex: "codex mcp add chip-ai-draw -- chip-ai-draw-mcp",
    vscode: JSON.stringify(
        {
            servers: {
                "chip-ai-draw": { type: "stdio", command: "chip-ai-draw-mcp" },
            },
        },
        null,
        2,
    ),
    cursor: JSON.stringify(
        { mcpServers: { "chip-ai-draw": { command: "chip-ai-draw-mcp" } } },
        null,
        2,
    ),
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const requested = (await params).lang
    const lang = hasLocale(requested) ? requested : "en"
    return {
        title: "Chip AI Draw MCP",
        description: descriptions[lang],
        alternates: localeAlternates(lang, "/mcp"),
    }
}

export default async function Mcp({ params }: Props) {
    const requested = (await params).lang
    const lang = hasLocale(requested) ? requested : "en"
    const copy = SITE_TEXTS[lang].copy
    const instructions = {
        en: [
            "Install the local .tgz package with Node.js 22+",
            "Connect your MCP client",
            "Setup, Windows configuration and tools",
        ],
        zh: [
            "使用 Node.js 22+ 安装本地 .tgz 包",
            "连接 MCP 客户端",
            "安装步骤、Windows 配置和工具列表",
        ],
        "zh-Hant": [
            "使用 Node.js 22+ 安裝本機 .tgz 套件",
            "連線 MCP 用戶端",
            "安裝步驟、Windows 設定和工具列表",
        ],
        ja: [
            "Node.js 22+ でローカルの .tgz をインストール",
            "MCP クライアントに接続",
            "セットアップ、Windows の設定、ツール一覧",
        ],
    }[lang]
    return (
        <div className="min-h-screen bg-canvas">
            <SiteHeader lang={lang} current="mcp" />
            <main className="mx-auto max-w-4xl space-y-8 px-5 py-12">
                <div>
                    <h1 className="text-4xl font-semibold">Chip AI Draw MCP</h1>
                    <p className="mt-3 text-muted-foreground">
                        {descriptions[lang]}
                    </p>
                </div>
                <section className="space-y-3">
                    <h2 className="text-lg font-semibold">{instructions[0]}</h2>
                    <CopyCommand command={MCP_INSTALL} labels={copy} />
                </section>
                <section className="space-y-3">
                    <h2 className="text-lg font-semibold">{instructions[1]}</h2>
                    <InstallTabs
                        labels={copy}
                        tabs={[
                            {
                                id: "codex",
                                label: "Codex",
                                items: [{ code: clients.codex }],
                            },
                            {
                                id: "claude",
                                label: "Claude Code",
                                items: [{ code: clients.claude }],
                            },
                            {
                                id: "vscode",
                                label: "VS Code",
                                items: [{ code: clients.vscode }],
                            },
                            {
                                id: "cursor",
                                label: "Cursor / Claude Desktop",
                                items: [{ code: clients.cursor }],
                            },
                        ]}
                    />
                </section>
                <a
                    className="inline-block underline"
                    href={
                        PROJECT_URL + "/blob/main/packages/mcp-server/README.md"
                    }
                >
                    {instructions[2]}
                </a>
            </main>
            <SiteFooter lang={lang} path="/mcp" />
        </div>
    )
}
