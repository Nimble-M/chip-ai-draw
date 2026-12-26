// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.

import type { Locale } from "@/lib/i18n/config"

export const PROJECT_URL = "https://github.com/Nimble-M/chip-ai-draw"
export const RELEASES_URL = PROJECT_URL + "/releases"
export const MCP_INSTALL = "npm install -g ./chip-ai-draw-mcp.tgz"

// Each language's name in itself, for the language links
export const LANGUAGE_NAMES: Record<Locale, string> = {
    en: "English",
    zh: "简体中文",
    ja: "日本語",
    "zh-Hant": "繁體中文",
}

export type SiteTexts = {
    nav: {
        docs: string
        mcp: string
        gallery: string
        openEditor: string
        language: string
        /** The button that opens the links on a phone */
        menu: string
        /** The docs' list of pages on a phone */
        pages: string
    }
    copy: { copy: string; copied: string }
    footer: {
        tagline: string
        product: string
        editor: string
        desktop: string
        mcp: string
        docs: string
        project: string
        github: string
        issues: string
        license: string
    }
}

export const SITE_TEXTS: Record<Locale, SiteTexts> = {
    en: {
        nav: {
            docs: "Docs",
            mcp: "MCP server",
            gallery: "Gallery",
            openEditor: "Open the editor",
            language: "Language",
            menu: "Menu",
            pages: "All pages",
        },
        copy: { copy: "Copy the command", copied: "Copied" },
        footer: {
            tagline: "Draw and edit draw.io diagrams by chatting with an AI.",
            product: "Product",
            editor: "Editor",
            desktop: "Desktop app",
            mcp: "MCP server",
            docs: "Docs",
            project: "Project",
            github: "GitHub",
            issues: "Report an issue",
            license: "MITNC-1.0 · Apache-2.0",
        },
    },
    zh: {
        nav: {
            docs: "文档",
            mcp: "MCP 服务器",
            gallery: "图库",
            openEditor: "打开编辑器",
            language: "语言",
            menu: "菜单",
            pages: "全部页面",
        },
        copy: { copy: "复制命令", copied: "已复制" },
        footer: {
            tagline: "和 AI 对话，绘制和修改 draw.io 图表。",
            product: "产品",
            editor: "编辑器",
            desktop: "桌面应用",
            mcp: "MCP 服务器",
            docs: "文档",
            project: "项目",
            github: "GitHub",
            issues: "反馈问题",
            license: "MITNC-1.0 · Apache-2.0",
        },
    },
    ja: {
        nav: {
            docs: "ドキュメント",
            mcp: "MCP サーバー",
            gallery: "ギャラリー",
            openEditor: "エディタを開く",
            language: "言語",
            menu: "メニュー",
            pages: "すべてのページ",
        },
        copy: { copy: "コマンドをコピー", copied: "コピーしました" },
        footer: {
            tagline: "AI と話しながら draw.io の図を描いて編集できます。",
            product: "製品",
            editor: "エディタ",
            desktop: "デスクトップアプリ",
            mcp: "MCP サーバー",
            docs: "ドキュメント",
            project: "プロジェクト",
            github: "GitHub",
            issues: "問題を報告",
            license: "MITNC-1.0 · Apache-2.0",
        },
    },
    "zh-Hant": {
        nav: {
            docs: "文件",
            mcp: "MCP 伺服器",
            gallery: "圖庫",
            openEditor: "開啟編輯器",
            language: "語言",
            menu: "選單",
            pages: "所有頁面",
        },
        copy: { copy: "複製指令", copied: "已複製" },
        footer: {
            tagline: "和 AI 對話，繪製和修改 draw.io 圖表。",
            product: "產品",
            editor: "編輯器",
            desktop: "桌面應用程式",
            mcp: "MCP 伺服器",
            docs: "文件",
            project: "專案",
            github: "GitHub",
            issues: "回報問題",
            license: "MITNC-1.0 · Apache-2.0",
        },
    },
}
