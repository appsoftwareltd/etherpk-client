/**
 * The [[Library]]'s way in: a shortcut on the [[Activity Bar]], and the Command it runs.
 *
 * The Library opens a [[View]] in a [[Pane]] and no Sidebar View, so it is a shortcut and never one
 * of the bar's Views. It stands after the shortcuts of the extensions that come with EtherPK (Graph
 * Kanban, Graph Map) and before any a person installed, so installing an extension adds to the end
 * and moves nothing.
 */

import type { GraphSidebarButton } from '#lib/surface/graph-sidebar-buttons.js'

import { LIBRARY_NAME } from './library-view'

/** Opens the Library. Its argument is a tab (`documents`, `files`, `deleted`), or nothing for the tab it shows. */
export const LIBRARY_OPEN = 'library.open'

export const LIBRARY_BUTTON: GraphSidebarButton = {
    id: 'library',
    title: LIBRARY_NAME,
    description: 'Open the Library, which lists every document and file in this graph',
    icon: 'library',
    command: LIBRARY_OPEN,
}

/**
 * The extensions' shortcuts with the Library's among them. `before` are the Client's own shortcuts
 * that stand just before the Library's: the [[Mind Maps View]]'s.
 */
export function withLibraryButton(buttons: readonly GraphSidebarButton[], before: readonly GraphSidebarButton[] = []): GraphSidebarButton[] {
    const at = buttons.findLastIndex((button) => button.bundled === true) + 1
    return [...buttons.slice(0, at), ...before, LIBRARY_BUTTON, ...buttons.slice(at)]
}
