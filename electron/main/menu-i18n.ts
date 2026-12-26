// Modified for Chip AI Draw (2026). See MODIFICATIONS.md.
/**
 * Internationalization support for Electron menu
 * Translations for menu labels that don't use Electron's built-in roles
 */

import { getUserLocale, type UserLocale } from "./config-manager"

export type MenuLocale = UserLocale

import en from "../../lib/i18n/dictionaries/en.json"
import ja from "../../lib/i18n/dictionaries/ja.json"
import zh from "../../lib/i18n/dictionaries/zh.json"
import tw from "../../lib/i18n/dictionaries/zh-Hant.json"

const translations = {
    en: {
        ...en.workbench,
        edit: "Edit",
        view: "View",
        window: "Window",
        help: "Help",
        documentation: "Documentation",
        reportIssue: "Report Issue",
        about: "About",
    },
    zh: {
        ...zh.workbench,
        edit: "编辑",
        view: "查看",
        window: "窗口",
        help: "帮助",
        documentation: "文档",
        reportIssue: "报告问题",
        about: "关于",
    },
    ja: {
        ...ja.workbench,
        edit: "編集",
        view: "表示",
        window: "ウインドウ",
        help: "ヘルプ",
        documentation: "ドキュメント",
        reportIssue: "問題を報告",
        about: "製品情報",
    },
    "zh-Hant": {
        ...tw.workbench,
        edit: "編輯",
        view: "檢視",
        window: "視窗",
        help: "說明",
        documentation: "文件",
        reportIssue: "回報問題",
        about: "關於",
    },
}
type MenuTranslations = typeof translations.en

/**
 * Get menu translations for a locale
 */
export function getMenuTranslations(locale: MenuLocale): MenuTranslations {
    return translations[locale]
}

/**
 * Get locale from stored preference or system default
 * Checks config file for user's language preference first
 */
export function getPreferredLocale(appLocale: string): MenuLocale {
    const savedLocale = getUserLocale()
    if (savedLocale) {
        return savedLocale
    }

    const lower = appLocale.toLowerCase()

    // Distinguish Traditional Chinese locales (TW, HK, Hant) from Simplified
    if (
        lower.startsWith("zh-hant") ||
        lower.startsWith("zh-tw") ||
        lower.startsWith("zh-hk")
    ) {
        return "zh-Hant"
    }

    const language = lower.split("-")[0]

    if (language === "zh") return "zh"
    if (language === "ja") return "ja"
    return "en"
}
