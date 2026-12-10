/**
 * The Visit engine (CONTEXT.md: **Navigation History** / **Visit**; ADR 0023).
 *
 * Drives browser history from Layout changes and vice versa:
 *  - `sync()` — called after any layout change signal; pushes a Visit when the
 *    main region's active *document* View changed. Everything else (sidebar
 *    focus, geometry) falls out as a no-op by construction; a close is never
 *    itself a Visit, but the neighbouring document it reveals becoming active
 *    is one. A close that reveals nothing addressable puts the graph's own
 *    address back in place, so the address never names a closed page (which a
 *    reload would reopen).
 *  - `seed()` — replaceState baseline after a layout restore (bare-URL
 *    normalisation; never a push).
 *  - `apply(state)` — a popped shallow entry (Back/Forward): focus or reopen
 *    the target, restore its per-Visit snapshot (falling back to the Reading
 *    Position).
 *  - `visitFromUrl(concept)` — a *real* navigation carrying a Document URL
 *    (deep link into a running workspace, or post-reload Back/Forward where
 *    shallow state is gone): ensure-open without pushing.
 *
 * Every dependency is an injected seam (router writes, position capture /
 * restore, snapshot + Reading Position lookups), so the engine unit-tests
 * against a real controller + stub renderer with no browser.
 */

import type { LayoutController, ViewRef } from '#lib/layout/index.js'
import { parseViewKey, viewKey } from '#lib/layout/index.js'

import { graphUrl, viewUrl } from './document-url'
import type { GraphAddress } from './graph-address'
import type { ViewPosition } from './position'

/** What a history entry carries (via `page.state.etherpkVisit`). */
export interface VisitState {
    /** Unique per tab; keys the per-Visit snapshot in sessionStorage. */
    id: number
    /** The visited panel (viewKey for singletons). */
    panelId: string
    /** Where it lived — reopen lands here when the pane still exists. */
    paneId?: string
}

export interface HistoryEngineOptions {
    /** The address of the graph the workspace has open: every Visit's address begins with it. */
    graph: GraphAddress
    /** Read lazily — the workspace recreates controllers on presenter swaps. */
    controller: () => LayoutController | undefined
    pushUrl(url: string, state: VisitState): void
    replaceUrl(url: string, state: VisitState): void
    /** Replace the current entry's address with one that names no Visit (the graph's own). */
    replaceUrlWithoutVisit(url: string): void
    capture(viewKey: string): ViewPosition | null
    restore(viewKey: string, position: ViewPosition): void
    readingPosition(viewKey: string): ViewPosition | null
    saveSnapshot(visitId: number, position: ViewPosition | null): void
    loadSnapshot(visitId: number): ViewPosition | null
    /**
     * The View a history entry or an address naming `view` now reaches, when `view` is under a
     * [[Former Name]] (`former-names.ts`), or null when it opens as it is. Absent, nothing is followed.
     */
    formerName?(view: ViewRef): ViewRef | null
    /** A Former Name was followed: `from`, which the entry named, opened as `to`. The workspace says so. */
    followedFormerName?(from: ViewRef, to: ViewRef): void
}

export interface HistoryEngine {
    sync(): void
    seed(): void
    apply(state: VisitState): void
    /** A real navigation landed on an addressable [[View]]'s URL: open it and adopt the entry. */
    visitFromUrl(view: ViewRef): void
    /**
     * The address of the View in `panelId` changed while it stayed open (a [[Block View]]'s Block was
     * edited, ADR 0209): when it is the current Visit, write its address again in place.
     */
    readdress(panelId: string): void
}

/** A forceNew copy's panel id is `key::n`; positions key by the canonical key. */
function canonicalKey(panelId: string): string {
    const marker = panelId.indexOf('::')
    return marker === -1 ? panelId : panelId.slice(0, marker)
}

export function createHistoryEngine(options: HistoryEngineOptions): HistoryEngine {
    const { graph } = options
    // Unique per tab across reloads (ids key sessionStorage snapshots).
    let visitCounter = Date.now()
    let current: VisitState | null = null
    // True while apply()/visitFromUrl() mutate the layout, so the resulting
    // change signals do not push a fresh Visit for a history traversal.
    let applying = false

    function nextId(): number {
        visitCounter += 1
        return visitCounter
    }

    /**
     * The main-region active View **if it has an address**, else null (sidebar focus, empty, or a
     * kind with no URL). What counts as addressable is {@link viewUrl}'s to say - an [[Asset]] tab
     * is as much a place you went as a document is, and before it was addressable, opening one
     * pushed no entry and Back walked straight past it.
     */
    function mainVisit() {
        const active = options.controller()?.activeView()
        if (!active || active.region !== 'main') return null
        const url = viewUrl(graph, active.view)
        return url === null ? null : { ...active, url }
    }

    function leaveCurrent(): void {
        if (!current) return
        options.saveSnapshot(current.id, options.capture(canonicalKey(current.panelId)))
    }

    /**
     * The View an entry naming `named` opens, and the Visit it becomes: under a [[Former Name]],
     * the renamed page's, keeping the entry's id (its snapshot) and Pane; otherwise as it is.
     */
    function following(named: ViewRef, state: VisitState): { view: ViewRef; state: VisitState } {
        const renamed = options.formerName?.(named) ?? null
        if (renamed === null) return { view: named, state }
        return { view: renamed, state: { ...state, panelId: viewKey(renamed) } }
    }

    /**
     * Once an entry under a Former Name has opened the renamed page: the entry is written again
     * under the page's name now, in place, so the address and the next Back there name it, and the
     * workspace says what happened.
     */
    function rewriteFollowed(entry: VisitState, view: ViewRef, state: VisitState): void {
        if (state.panelId === entry.panelId) return
        options.followedFormerName?.(parseViewKey(canonicalKey(entry.panelId)), view)
        const url = viewUrl(graph, view)
        if (url !== null) options.replaceUrl(url, state)
    }

    function restoreFor(state: VisitState): void {
        const key = canonicalKey(state.panelId)
        const position = options.loadSnapshot(state.id) ?? options.readingPosition(key)
        if (position) options.restore(key, position)
    }

    return {
        sync() {
            if (applying) return
            const active = mainVisit()
            if (!active) {
                // The View the address names has closed and nothing addressable took its place:
                // the whole editor area emptied, or an unaddressed View is left in front. The
                // address goes back to the graph's own, replaced in place because a close is not
                // a Visit. By the canonical key, so closing one copy of a page still open in
                // another Pane leaves the address naming it.
                const controller = options.controller()
                if (current && controller && !controller.isOpen(parseViewKey(canonicalKey(current.panelId)))) {
                    current = null
                    options.replaceUrlWithoutVisit(graphUrl(graph))
                }
                return
            }
            if (active.panelId === current?.panelId) return
            leaveCurrent()
            const visit: VisitState = {
                id: nextId(),
                panelId: active.panelId,
                paneId: active.paneId,
            }
            current = visit
            options.pushUrl(active.url, visit)
        },

        seed() {
            const active = mainVisit()
            if (!active) return
            const visit: VisitState = {
                id: nextId(),
                panelId: active.panelId,
                paneId: active.paneId,
            }
            current = visit
            options.replaceUrl(active.url, visit)
        },

        apply(popped) {
            if (popped.id === current?.id) return
            leaveCurrent()
            const controller = options.controller()
            if (!controller) return
            const { view, state } = following(parseViewKey(canonicalKey(popped.panelId)), popped)
            applying = true
            try {
                // openView is exactly Back's contract: focus when open, reopen when
                // closed — original pane if it survives, else natural placement.
                controller.openView(view, {
                    paneId: state.paneId,
                })
            } finally {
                applying = false
            }
            current = state
            rewriteFollowed(popped, view, state)
            restoreFor(state)
        },

        readdress(panelId) {
            if (applying || !current || current.panelId !== panelId) return
            const active = mainVisit()
            if (active?.panelId === panelId) options.replaceUrl(active.url, current)
        },

        visitFromUrl(addressed) {
            if (viewKey(addressed) === (current && canonicalKey(current.panelId))) return
            leaveCurrent()
            const controller = options.controller()
            if (!controller) return
            // A real navigation already created/holds the history entry; adopt it
            // as a fresh Visit (its snapshot accrues under the new id) — no push.
            const adopted: VisitState = { id: nextId(), panelId: viewKey(addressed) }
            const { view, state } = following(addressed, adopted)
            applying = true
            try {
                controller.openView(view)
            } finally {
                applying = false
            }
            current = state
            rewriteFollowed(adopted, view, state)
            restoreFor(current)
        },
    }
}
