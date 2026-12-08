/**
 * Opening the [[Library]] and moving between its tabs.
 *
 * A graph has one Library, and the tab in front is the View's target (`library-view.ts`). So
 * opening the Library when it is open goes to that tab, never to a second copy, and choosing a tab
 * re-keys the View in place: the new tab opens in the same Pane, in front if the old one was,
 * and then the old one closes. In the other order a Library alone in its Pane would empty the
 * Pane, which is then removed, and the new tab would open somewhere else (as a renamed document's
 * tab is re-keyed, ADR 0065).
 *
 * Pure over the layout it is handed.
 */

import { type ViewRef, parseViewKey, viewKey } from '#lib/layout/view-ref.js'

import { type LibraryTab, isLibraryView, libraryView } from './library-view'

/** The layout operations this needs: the Layout controller's own. */
export interface LibraryLayout {
    openView(view: ViewRef, options?: { activate?: boolean; paneId?: string }): unknown
    closeView(view: ViewRef): void
    focusView(view: ViewRef): void
    serialize(): { model: { regions: Record<string, { panes: { id: string; views: { panelId: string }[]; activePanelId: string | null }[] }> } }
}

export interface LibraryPlace {
    view: ViewRef
    paneId: string
    /** Whether it is its Pane's front tab. */
    front: boolean
}

/** Every place a Library is open: under its own kind, or the one a Layout saved as All Documents has. */
function libraryPlaces(layout: LibraryLayout): LibraryPlace[] {
    const places: LibraryPlace[] = []
    for (const region of Object.values(layout.serialize().model.regions)) {
        for (const pane of region.panes) {
            for (const shown of pane.views) {
                const view = parseViewKey(shown.panelId)
                if (isLibraryView(view)) places.push({ view, paneId: pane.id, front: pane.activePanelId === shown.panelId })
            }
        }
    }
    return places
}

/** Where the Library is open, or null. */
export function libraryPlace(layout: LibraryLayout): LibraryPlace | null {
    return libraryPlaces(layout)[0] ?? null
}

/**
 * Close every Library but `keep`. An address can open the Library on one tab while a saved Layout
 * holds it on another (a link followed, a reload on a tab's address): the one just opened is the
 * one asked for, and a graph has one Library.
 */
export function keepOneLibrary(layout: LibraryLayout, keep: ViewRef): void {
    for (const place of libraryPlaces(layout)) {
        if (viewKey(place.view) !== viewKey(keep)) layout.closeView(place.view)
    }
}

/**
 * Whether the tab row should take the keyboard when the next Library mounts. Choosing a tab
 * remounts the View, and without this the focus that was on the tab pressed would fall to the
 * page: the next arrow key would do nothing.
 */
let focusTabNext = false

/** Say that the tab about to mount was chosen from the tab row with the keyboard or a press. */
export function keepTabFocus(): void {
    focusTabNext = true
}

/** Whether the mounting Library should focus its tab, asked once. */
export function takeTabFocus(): boolean {
    const take = focusTabNext
    focusTabNext = false
    return take
}

/** Put `to` where `place` is, and close what was there. */
function rekey(layout: LibraryLayout, place: LibraryPlace, to: ViewRef, activate: boolean): void {
    if (viewKey(place.view) === viewKey(to)) {
        if (activate) layout.focusView(to)
        return
    }
    layout.openView(to, { activate, paneId: place.paneId })
    layout.closeView(place.view)
}

/**
 * Open the Library. With a tab, on that tab; without one, on the tab it already shows, or on
 * Documents when it is not open. The Library is brought to the front either way.
 */
export function openLibrary(layout: LibraryLayout, tab?: LibraryTab): void {
    const place = libraryPlace(layout)
    if (!place) {
        layout.openView(libraryView(tab ?? 'documents'))
        return
    }
    if (tab === undefined) layout.focusView(place.view)
    else rekey(layout, place, libraryView(tab), true)
}

/**
 * Show another tab of the Library that is open as `from`, where it is: in front if it was in
 * front, behind if a person chose the tab's address while another View had the Pane.
 */
export function switchLibraryTab(layout: LibraryLayout, from: ViewRef, to: LibraryTab): void {
    const place = libraryPlaces(layout).find((held) => viewKey(held.view) === viewKey(from))
    if (!place) {
        // The View asking is not the one in the Layout (it closed under the click): open afresh.
        openLibrary(layout, to)
        return
    }
    rekey(layout, place, libraryView(to), place.front)
}
