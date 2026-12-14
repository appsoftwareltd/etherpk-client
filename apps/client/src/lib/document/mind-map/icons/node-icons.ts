/**
 * The icons a [[Node]] of a [[Mind Map]] can carry (ADR 0240): what one is, how its name is written,
 * and the table of them, which is loaded when a map first needs it and not before. A map with no
 * icon, with the picker closed, never loads it.
 *
 * A name is EtherPK's own: Tabler's spelling for a Tabler icon, and `brand-<slug>` for a brand
 * whichever set draws it. It is written into the page, in an `icon` record of the
 * [[Mind Map Block]], so a name the table has is never removed or respelled. A name this build does
 * not know is drawn as no icon, and its record is kept as written.
 *
 * An icon is path data, drawn into `svg` and `path` elements. No markup is read from anywhere.
 */

/** How an icon is drawn: its paths stroked as a line, or filled. */
export type NodeIconDraw = 'line' | 'fill'

export interface NodeIcon {
    draw: NodeIconDraw
    /** The data of each path, on a 24-unit grid. */
    paths: readonly string[]
    /** Of a line icon's paths, those filled as well as drawn: a dot. */
    dots?: readonly number[]
    /** What it is called, where its name does not read well: a brand as the brand writes it. */
    label?: string
}

/** The icons, by name, and the groups the picker shows them in. */
export interface NodeIconTable {
    groups: readonly { name: string; icons: readonly string[] }[]
    icons: Readonly<Record<string, NodeIcon>>
}

/** An icon's name as an `icon` record carries it: lower-case letters and digits in words joined by single hyphens, 64 characters at most. */
export function isIconName(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)
}

/** The side of the square an icon is drawn in, in map units, and the side a filled mark is drawn at inside it: a solid shape reads heavier than a line. */
export const ICON_BOX = 48
export const FILLED_MARK = 40
/** The room a Node's colour takes round its icon, on every side: the colour is a tile behind the icon. */
export const TILE_PAD = 6
/** The width of an icon's line on its 24-unit grid. */
export const ICON_LINE = 1.5
/** How round the corners of the tile behind an icon are, in map units. */
export const TILE_RADIUS = 12
/** How tall the icons to choose from stand at most, in pixels: on a wide View, and on a phone's. The map makes that much room under the Node. */
export const PICKER_HEIGHT = { wide: 384, compact: 352 } as const

/**
 * The icon `table` has under `name`, a name a page wrote. Only an icon of the table's own: a record
 * can be named `constructor`, which every object answers to and which is no icon.
 */
export function iconOf(table: NodeIconTable | null | undefined, name: string): NodeIcon | undefined {
    return table && Object.hasOwn(table.icons, name) ? table.icons[name] : undefined
}

/**
 * A function that gives the table `load` reads, read once for every caller. A load that fails is
 * forgotten, so the next caller asks again. That helps a later print or publication only where
 * the loader itself can ask again: a browser answers a failed part of the app with the same
 * failure while the page is open, and the Headless Client holds the table in its bundle.
 */
export function nodeIconLoader(load: () => Promise<NodeIconTable>): () => Promise<NodeIconTable> {
    let loading: Promise<NodeIconTable> | null = null
    return () => {
        if (loading) return loading
        const asked = load()
        loading = asked
        asked.catch(() => {
            if (loading === asked) loading = null
        })
        return asked
    }
}

/** The table, loaded once. */
export const loadNodeIcons = nodeIconLoader(() => import('./table.generated').then((table) => ({ groups: table.NODE_ICON_GROUPS, icons: table.NODE_ICONS })))

/** What the icon `name` is called, for a button's name and a tooltip: its label, or its name as words. */
export function iconLabel(name: string, icon: NodeIcon | undefined): string {
    if (icon?.label !== undefined) return icon.label
    const words = name.replace(/^brand-/, '').replace(/-/g, ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The icons of `table` whose name, label or group holds every word of `filter`, in the groups' order. Every group with an empty filter. A name is found written with its hyphens or as words. */
export function filterIcons(table: NodeIconTable, filter: string): { name: string; icons: string[] }[] {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length === 0) return table.groups.map((group) => ({ name: group.name, icons: [...group.icons] }))
    return table.groups
        .map((group) => {
            const of = group.name.toLowerCase()
            const icons = group.icons.filter((name) => {
                // The name as a record writes it, and as words: `database-search` and `database search` both find it.
                const said = `${name} ${name.replace(/-/g, ' ')} ${iconLabel(name, table.icons[name]).toLowerCase()} ${of}`
                return words.every((word) => said.includes(word))
            })
            return { name: group.name, icons }
        })
        .filter((group) => group.icons.length > 0)
}
