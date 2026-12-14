/**
 * The [[Mind Maps View]]'s identity and its way in: the View listing a graph's [[Mind Map]]s, and
 * the button that opens it.
 *
 * The View opens in a [[Pane]], one to a graph, at `<graph address>/mindmaps`. Its button stands in
 * the [[Explorer]]'s group of action buttons just before the [[Library]]'s, and the [[Activity Bar]]
 * draws it as a shortcut there. Pure: no layout, no store.
 */

import type { ViewRef } from '#lib/layout/view-ref.js'
import type { GraphSidebarButton } from '#lib/surface/graph-sidebar-buttons.js'

export const MIND_MAPS_KIND = 'mindmaps'

/** The address segment of the View, after the graph's address. */
export const MIND_MAPS_SEGMENT = 'mindmaps'

/** What the View is called on its tab, its Explorer button and its Command. */
export const MIND_MAPS_NAME = 'Mind maps'

/** The one View of the kind: a graph has one list of its Mind Maps. */
export const MIND_MAPS_VIEW: ViewRef = { kind: MIND_MAPS_KIND, target: 'all' }

/** Opens the Mind Maps View, or brings it to the front. */
export const MIND_MAPS_OPEN = 'mindmaps.open'

export const MIND_MAPS_BUTTON: GraphSidebarButton = {
    id: 'mind-maps',
    title: MIND_MAPS_NAME,
    description: 'Open the list of mind maps in this graph, to open one or make one',
    icon: 'mindmap',
    command: MIND_MAPS_OPEN,
}

/**
 * The View for a route of the workspace, or null for any other route. The Library once had a Mind
 * maps tab, at `library/mindmaps`: that address opens this View.
 */
export function mindMapsViewOfRoute(routeId: string | null, libraryTab: string | undefined): ViewRef | null {
    if (routeId?.endsWith(`/${MIND_MAPS_SEGMENT}`)) return MIND_MAPS_VIEW
    return routeId?.endsWith('/library/[[tab]]') && libraryTab === 'mindmaps' ? MIND_MAPS_VIEW : null
}
