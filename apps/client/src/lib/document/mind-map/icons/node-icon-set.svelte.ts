/**
 * The table of Node icons as a [[Mind Map]]'s View holds it: nothing until the map first needs it (a
 * Node with an icon, or the picker opened), then loading, then the table. A page's `icon` records
 * name icons before the table is in: a Node with one is drawn with the icon's place kept empty for
 * that moment, so the map does not move when the drawing arrives. A Node whose name the table turns
 * out not to have is then drawn as a Node of words, and takes that size.
 */

import { iconOf, loadNodeIcons, type NodeIcon, type NodeIconTable } from './node-icons'

/** How a Node with an `icon` record is drawn: under which name, and with which drawing, null while the table is on its way. */
export interface NodeIconDrawn {
    name: string
    icon: NodeIcon | null
}

export class NodeIconSet {
    /** The table, once it is loaded. */
    table = $state.raw<NodeIconTable | null>(null)
    /**
     * The table could not be loaded: the picker says so. It stays so until the app is started again:
     * a browser answers a part of the app that failed to load with the same failure for as long as
     * the page is open (Chromium and Firefox both do), so asking again here would change nothing.
     */
    failed = $state(false)
    private asked = false

    /** The table is wanted: it is loaded, once. */
    readonly need = (): void => {
        if (this.asked) return
        this.asked = true
        loadNodeIcons().then(
            (table) => (this.table = table),
            (error: unknown) => {
                // The detail for a developer. The picker tells the person, in plain words.
                console.error('[mind map] could not load the icons', error)
                this.failed = true
            },
        )
    }

    /**
     * How a Node whose record names `name` is drawn, or undefined for an ordinary Node: one with no
     * record, one whose name this build's table does not have, and every one when the table could
     * not be loaded.
     */
    drawn(name: string | undefined): NodeIconDrawn | undefined {
        if (name === undefined || this.failed) return undefined
        if (!this.table) return { name, icon: null }
        const icon = iconOf(this.table, name)
        return icon ? { name, icon } : undefined
    }
}
