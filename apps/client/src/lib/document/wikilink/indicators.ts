/**
 * A link's **indicators**: the icons drawn straight after a wikilink's closing brackets that say
 * what the page it opens is. The star of a [[Favourite]], then the padlock of a [[Protected
 * Document]], the two a document's tab wears after its title, in the tab's order.
 *
 * What they are and which piece of a link they follow, with no DOM and no CodeMirror, so every
 * surface that draws a link draws the same ones: the editor's line and a table's cell
 * (`view/augmentations/wikilink-indicators.ts`) and a quoted line (`view/InlineMarkdown.svelte`).
 */

/** What the page a link opens is: each one is an icon after the link. */
export interface WikilinkIndicators {
    /** The page is a [[Favourite]], under the link's name or the page's own when the link is an alias. */
    favourite: boolean
    /** The page is a [[Protected Document]]. Says nothing of whether it is unlocked. */
    protected: boolean
}

/** Each indicator in the order drawn, with its icon and the words of its tooltip and accessible name. */
export const WIKILINK_INDICATORS: readonly { indicator: keyof WikilinkIndicators; icon: string; label: string }[] = [
    { indicator: 'favourite', icon: 'star', label: 'Favourite' },
    { indicator: 'protected', icon: 'lock', label: 'Protected document' },
]

export function hasIndicators(indicators: WikilinkIndicators): boolean {
    return indicators.favourite || indicators.protected
}

export function sameIndicators(a: WikilinkIndicators, b: WikilinkIndicators): boolean {
    return a.favourite === b.favourite && a.protected === b.protected
}

/**
 * Whether a piece of a link's text holds the link's closing brackets, and so is the piece its indicators
 * follow. A link drawn in pieces (`inline-parts.ts`, one for each stretch a link owns) has one
 * piece ending in `]]`: brackets inside a link's text are balanced, so any other `]]` in it closes
 * a link written inside, and that is a piece of its own.
 */
export function closesWikilink(pieceText: string): boolean {
    return pieceText.endsWith(']]')
}
