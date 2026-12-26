import { nanoid } from "nanoid"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { listLooseDrafts, readDraft, saveDraft } from "@/lib/composer-drafts"

// The existing session store covers a reload, even if the most recent
// IndexedDB transaction had no time to finish before the page closed.
const bufferKey = "next-ai-draw-io-input"
const scopeKey = "chip-ai-draw-draft-scope"

export function useComposerDraft(warning: string) {
    const [input, setText] = useState("")
    const inputRef = useRef("")
    const scope = useRef("")
    const version = useRef(0)
    const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
    const warn = useCallback(
        () => toast.error(warning, { id: "draft-storage" }),
        [warning],
    )
    const render = useCallback((text: string) => {
        inputRef.current = text
        setText(text)
        try {
            sessionStorage.removeItem(bufferKey)
            sessionStorage.setItem(scopeKey, scope.current)
            if (text) sessionStorage.setItem(bufferKey, text)
        } catch {
            /* Durable storage is independent of sessionStorage. */
        }
    }, [])
    const flush = useCallback(() => {
        if (pending.current === null) return
        clearTimeout(pending.current)
        pending.current = null
        if (scope.current)
            void saveDraft(scope.current, inputRef.current).catch(warn)
    }, [warn])
    useEffect(() => {
        const hidden = () => {
            if (document.hidden) flush()
        }
        window.addEventListener("pagehide", flush)
        document.addEventListener("visibilitychange", hidden)
        return () => {
            window.removeEventListener("pagehide", flush)
            document.removeEventListener("visibilitychange", hidden)
            flush()
        }
    }, [flush])
    const setInput = useCallback(
        (text: string) => {
            ++version.current
            render(text)
            if (pending.current !== null) clearTimeout(pending.current)
            pending.current = setTimeout(flush, 250)
            if (!text) flush()
        },
        [flush, render],
    )
    const activateDraft = useCallback(
        (sessionId?: string, keep = false) => {
            const old = scope.current
            let initial: string | null = null
            let restoredKey: string | null = null
            if (!old) {
                const url = new URL(window.location.href)
                initial = url.searchParams.get("prompt")
                if (initial) {
                    url.searchParams.delete("prompt")
                    window.history.replaceState(
                        window.history.state,
                        "",
                        url.pathname + url.search + url.hash,
                    )
                }
                try {
                    restoredKey = sessionStorage.getItem(scopeKey)
                    if (
                        !restoredKey ||
                        restoredKey ===
                            (sessionId ? "chat/" + sessionId : undefined) ||
                        (!sessionId && restoredKey.startsWith("new/"))
                    )
                        initial ??= sessionStorage.getItem(bufferKey)
                } catch {
                    /* use the persistent draft instead */
                }
            }
            const key = sessionId
                ? "chat/" + sessionId
                : restoredKey?.startsWith("new/")
                  ? restoredKey
                  : "new/" + nanoid()
            if (key === old) return
            flush()
            const generation = ++version.current
            scope.current = key
            if (keep && old && inputRef.current) {
                render(inputRef.current)
                void saveDraft(key, inputRef.current, old).catch(warn)
                return
            }
            if (initial || (!old && inputRef.current)) {
                setInput(initial || inputRef.current)
                return
            }
            render("")
            if (sessionId || key === restoredKey)
                void readDraft(key)
                    .then((text) => {
                        if (text && version.current === generation) render(text)
                    })
                    .catch(warn)
        },
        [flush, render, setInput, warn],
    )
    const looseDrafts = useCallback(() => listLooseDrafts(scope.current), [])
    const recoverDraft = useCallback(
        async (id: string) => {
            if (!id.startsWith("new/") || inputRef.current) return false
            const generation = version.current
            try {
                const text = await readDraft(id)
                if (!text || generation !== version.current || inputRef.current)
                    return false
                ++version.current
                render(text)
                await saveDraft(scope.current, text, id)
                return true
            } catch {
                warn()
                return false
            }
        },
        [render, warn],
    )
    const forgetDraft = useCallback(
        (id: string) => {
            if (scope.current === id) {
                ++version.current
                if (pending.current !== null) clearTimeout(pending.current)
                pending.current = null
                render("")
            }
            return saveDraft(id, "").catch(warn)
        },
        [render, warn],
    )
    return {
        input,
        setInput,
        inputRef,
        activateDraft,
        looseDrafts,
        recoverDraft,
        forgetDraft,
    }
}
