/**
 * Which [[Protected Document]]s are on screen, and what that means for a graph whose key is held
 * (ADR 0058, ADR 0246).
 *
 * Masking by navigation once followed the active document alone: making any ordinary document
 * active masked the graph. With two Panes side by side that hid a protected document the person
 * was still reading, the moment the caret went into the other Pane. The rule is now about what is
 * on screen: the graph stays shown while any protected document is in front in its Pane, and is
 * masked, which starts the grace period, once none is and the person is in an ordinary document.
 *
 * A document View cannot say reactively whether its document is protected (the store's text
 * decides, and it changes underneath), so each View is asked when it says something may have
 * changed: its tab came to the front or went behind, its document mounted or seeded, a lock
 * transition. The registry is one per app, as the layout is, so a View needs no service to reach
 * it and can register before the graph's protection has loaded.
 */

export interface ProtectedViewWatch {
    /** What this View would answer may have changed. */
    changed(): void
    /** The View has unmounted. */
    gone(): void
}

export interface ProtectedViews {
    /** Whether any watched View shows a Protected Document on screen now. */
    readonly any: boolean
    /** Watch a View. `showsProtected`: its document is protected and its tab is in front. */
    watch(showsProtected: () => boolean): ProtectedViewWatch
    /** Hear each change of `any`. Returns the release. */
    listen(listener: (any: boolean) => void): () => void
}

export function createProtectedViews(): ProtectedViews {
    const views = new Set<() => boolean>()
    const listeners = new Set<(any: boolean) => void>()
    let last = false
    const any = () => [...views].some((showsProtected) => showsProtected())
    const settle = () => {
        const next = any()
        if (next === last) return
        last = next
        for (const listener of [...listeners]) listener(next)
    }
    return {
        get any() {
            return any()
        },
        watch(showsProtected) {
            views.add(showsProtected)
            settle()
            return {
                changed: settle,
                gone() {
                    views.delete(showsProtected)
                    settle()
                },
            }
        },
        listen(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
}

/** The app's one registry: every document View watches here, and the open graph listens. */
export const protectedViews = createProtectedViews()

/**
 * The active document, as far as masking can tell. `unknown` is a View that is not a document
 * (the Library, a Board) or a document whose text has not arrived, and decides nothing: the
 * active document changes as a View mounts, before its document is open, and masking on that hid
 * the very document being opened.
 */
export type ActiveDocumentKind = 'protected' | 'unprotected' | 'unknown'

/**
 * What a held key's graph does when the documents on screen change: `show` it (subject to the
 * window being attended, which the caller checks), `mask` it, or leave it as it is.
 */
export function attentionStep(state: { protectedOnScreen: boolean; active: ActiveDocumentKind }): 'show' | 'mask' | null {
    if (state.protectedOnScreen) return 'show'
    return state.active === 'unprotected' ? 'mask' : null
}
