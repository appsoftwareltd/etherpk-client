/**
 * The **Activity Bar shortcut** Contribution Point: an icon an extension adds to the [[Activity Bar]]'s
 * shortcuts, as a way in to what it shows for the whole graph (the maps extension's Graph Map, the
 * kanban extension's Graph Kanban). Like a Command Menu row (`command-menu.ts`), a shortcut is a
 * presentation over one Command: pressing it runs `command` through the Command registry, so the
 * same action stays reachable from the menu or a chord.
 *
 * Extensions add shortcuts through their context (`graphSidebar.register`, ADR 0121), which puts the
 * id under the extension's own and takes the shortcut back when the extension stops. The names say
 * "sidebar button" because these were also buttons in the [[Explorer]] until 2026-12-16 (ADR 0198,
 * amended then); the Extension API keeps its name so that existing extensions work unchanged.
 *
 * `sidebarButtonColumns` is the Explorer's own: how its two buttons, Search and Today, lay out.
 */
import type { ContributionRegistry } from './contribution-registry'

/** The point kind under which Activity Bar shortcuts are registered. */
export const GRAPH_SIDEBAR_BUTTON_KIND = 'graph-sidebar-button'

/** One shortcut on the Activity Bar. */
export interface GraphSidebarButton {
    /** Stable, namespaced id, under the extension's id. */
    id: string
    /** The shortcut's name: its tooltip and accessible name. */
    title: string
    /** What pressing it does. Deprecated in the Extension API and not shown: the bar names a shortcut by its title. */
    description?: string
    /** The shortcut's icon, by its name in the icon table. */
    icon?: string
    /** Lower lists earlier; a button without one lists after every button that has one. */
    order?: number
    /**
     * The extension comes with EtherPK. Those list first, whatever `order` another asks for, so that
     * installing an extension adds to the end and moves nothing. Set by the extension host.
     */
    bundled?: boolean
    /**
     * Whether the shortcut shows here, asked each time the Activity Bar draws its shortcuts. Absent
     * means everywhere. The bar draws afresh with its presenter, so a shortcut for the desktop layout
     * alone can ask the layout.
     */
    when?: () => boolean
    /** The Command the button runs. */
    command: string
    /** What the Command is given. */
    args?: unknown
}

/** Add a button; returns its removal. */
export function registerGraphSidebarButton(registry: ContributionRegistry, button: GraphSidebarButton): () => void {
    return registry.register(GRAPH_SIDEBAR_BUTTON_KIND, button.id, button)
}

const buttonOrder = (button: GraphSidebarButton) => button.order ?? Number.MAX_SAFE_INTEGER

/**
 * A shortcut's `when`, where a `when` that throws hides the shortcut: an extension's mistake costs
 * its own shortcut, never the bar.
 */
function showsHere(button: GraphSidebarButton): boolean {
    try {
        return button.when?.() ?? true
    } catch {
        return false
    }
}

/**
 * The shortcuts that show here, in the bar's order: those of the extensions that come with
 * EtherPK, then the others, each by `order` and then the order they were added in.
 */
export function graphSidebarButtons(registry: ContributionRegistry): GraphSidebarButton[] {
    return registry
        .list(GRAPH_SIDEBAR_BUTTON_KIND)
        .map((entry) => entry.value as GraphSidebarButton)
        .filter(showsHere)
        .sort((a, b) => Number(b.bundled ?? false) - Number(a.bundled ?? false) || buttonOrder(a) - buttonOrder(b))
}

/**
 * How many columns the Explorer's buttons take, so that no label is cut short (ADR 0139): one row
 * when every button fits at the widest one's width, two columns when two fit, and one column
 * otherwise. Every column is as wide as every other, so a button left on its own in the last row
 * keeps the width of one column.
 *
 * `widest` is the widest button's natural width and `available` the width the group has, both in
 * px, and `gap` the space between two columns.
 */
export function sidebarButtonColumns({ count, widest, available, gap }: { count: number; widest: number; available: number; gap: number }): number {
    const fits = (columns: number) => columns * widest + (columns - 1) * gap <= available
    if (count <= 1) return 1
    if (fits(count)) return count
    if (count > 2 && fits(2)) return 2
    return 1
}
