/**
 * The [[Library]] View's identity: its kind, its tabs and the View each tab is.
 *
 * The Library is one View with a tab for each thing a graph holds: its documents, its files and,
 * on a synced graph, what was deleted. The tab is the View's target, so the tab in front is part
 * of the View's address (`<graph address>/library/<tab>`): Back returns to the tab a person
 * left, and a link opens on the tab it names. Only one Library is open at a time, and choosing
 * another tab re-keys that one in place (`library-open.ts`).
 *
 * Pure: no layout, no store.
 */

import type { ViewRef } from '#lib/layout/view-ref.js'

export const LIBRARY_KIND = 'library'

/** What the View is called on its tab, its Activity Bar shortcut and its Command. */
export const LIBRARY_NAME = 'Library'

/**
 * The kind All Documents had before the Library took its place. A Layout saved then still names
 * it, so it stays registered and shows the Library's Documents tab (see MAINTENANCE.md).
 */
export const ALL_DOCUMENTS_KIND = 'all-documents'

export type LibraryTab = 'documents' | 'files' | 'deleted'

/** Every tab, in the order they are drawn. */
export const LIBRARY_TABS: readonly { id: LibraryTab; label: string }[] = [
    { id: 'documents', label: 'Documents' },
    { id: 'files', label: 'Files' },
    { id: 'deleted', label: 'Deleted' },
]

/** What the open graph can show a tab for. */
export interface LibraryReach {
    /** The graph lists its files: one with asset storage. */
    files: boolean
    /** The graph keeps what was deleted: a synced graph with [[Version History]]. A folder graph deletes for good. */
    deleted: boolean
}

/** The tabs this graph has, in order. Documents is always there. */
export function libraryTabs(reach: LibraryReach): { id: LibraryTab; label: string }[] {
    return LIBRARY_TABS.filter((tab) => tab.id === 'documents' || reach[tab.id])
}

/** The tab a View shows: the one its target names where the graph has it, else Documents. */
export function libraryTabOf(view: ViewRef, reach: LibraryReach): LibraryTab {
    const named = libraryTabs(reach).find((tab) => tab.id === view.target)
    return view.kind === LIBRARY_KIND && named ? named.id : 'documents'
}

/** The View of a tab. */
export function libraryView(tab: LibraryTab): ViewRef {
    return { kind: LIBRARY_KIND, target: tab }
}

/** Whether a View is the Library, under its own kind or the one All Documents had. */
export function isLibraryView(view: { kind: string }): boolean {
    return view.kind === LIBRARY_KIND || view.kind === ALL_DOCUMENTS_KIND
}

/** The tab an address segment names, or null for one that names no tab. */
export function libraryTabFromAddress(segment: string | undefined): LibraryTab | null {
    return LIBRARY_TABS.find((tab) => tab.id === segment)?.id ?? null
}

/**
 * The Library's View for a route of the workspace, or null for any other route. The Library's
 * route ends `/library/[[tab]]`, and an address with no tab, or with a word that is no tab, is
 * the Documents tab.
 */
export function libraryViewOfRoute(routeId: string | null, tab: string | undefined): ViewRef | null {
    if (!routeId?.endsWith('/library/[[tab]]')) return null
    return libraryView(libraryTabFromAddress(tab) ?? 'documents')
}
