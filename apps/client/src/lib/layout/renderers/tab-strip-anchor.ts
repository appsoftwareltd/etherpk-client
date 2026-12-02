/**
 * Where a tab strip's scroll goes when the strip changes width.
 *
 * A person resizing a Pane is moving one of its edges, and the tabs beside that edge are the ones
 * they are looking at. So the scroll follows the edge that moved:
 *
 *  - **The right edge moved** (the right Sidebar widened, the sash to a Pane on the right dragged):
 *    the scroll slides by the change in width, so the tab at the right edge keeps its place
 *    against it.
 *  - **The left edge moved**: the scroll stays, which keeps the tab at the left edge in place.
 *
 * Then, if the active tab was in view before and the move would clip it, the scroll shifts just
 * far enough to show it again: the active document never slides out of view under a resize.
 *
 * A tab is also brought into view on its own account (`scrollToShow`): when it becomes the active
 * tab, and when it is pinned or unpinned and so moves to the pinned block at the front of the strip,
 * which may be out of view. The scroll moves the least distance that shows it.
 *
 * Every scroll given back is a whole number of pixels. Layout puts a tab's edges and a strip's
 * width between pixels, and a browser keeps a strip's scroll in whole ones, so a scroll worked out
 * to the fraction loses it there and the tab is cut by what was lost. A scroll that goes to a
 * tab's edge takes the whole pixel on the side that shows all of the tab.
 *
 * Framework-free and DOM-free so the rules can be tested over many strips; the tab strip module
 * (`tab-strip-scrollbar.ts`) measures the strip and applies the result.
 */

/** A strip's left and right edges, in viewport pixels. */
export interface StripEdges {
    left: number
    right: number
}

/** A tab's extent in the strip's scrolled content, in pixels from the first tab's left edge. */
export interface TabExtent {
    start: number
    end: number
}

export interface StripResize {
    before: StripEdges
    after: StripEdges
    /** The scroll the strip had before the resize. */
    scroll: number
    /** The width of all the strip's tabs (`scrollWidth`). */
    contentWidth: number
    /** The active tab, when the strip has one. */
    active: TabExtent | null
}

/** Half a pixel of slack, as sub-pixel layout leaves tab edges a fraction off the strip's. */
const SLACK = 0.5

const widthOf = (edges: StripEdges) => edges.right - edges.left

function inView(scroll: number, width: number, tab: TabExtent): boolean {
    return tab.start >= scroll - SLACK && tab.end <= scroll + width + SLACK
}

/**
 * Whole-pixel scrolls of a strip `width` wide over `contentWidth` of tabs: `clamp` brings any
 * scroll to the nearest one the strip can have. A width between pixels ends the range on the next
 * whole pixel, which a browser holds to its own limit.
 */
function wholeScrolls(contentWidth: number, width: number): (x: number) => number {
    const max = Math.ceil(Math.max(0, contentWidth - width))
    return (x) => Math.max(0, Math.min(max, Math.round(x)))
}

/**
 * The scroll that brings `tab` into a strip `width` wide from `scroll`, moved the least distance:
 * back to the whole pixel at or before its left edge, or on to the whole pixel at or past its
 * right edge. A tab wider than the strip shows its left edge.
 */
function towards(tab: TabExtent, width: number, scroll: number): number {
    const start = Math.floor(tab.start)
    return tab.start < scroll ? start : Math.min(Math.ceil(tab.end - width), start)
}

/** The scroll the strip should have after the resize. */
export function scrollAfterResize({ before, after, scroll, contentWidth, active }: StripResize): number {
    const oldWidth = widthOf(before)
    const newWidth = widthOf(after)
    // A strip that was hidden or is hidden now has no edge a person dragged: keep what it had.
    if (oldWidth <= 0 || newWidth <= 0) return scroll

    const clamp = wholeScrolls(contentWidth, newWidth)

    // When both edges moved (a window resize, a Pane between two that changed), the one that
    // moved further is the one being dragged.
    const rightMoved = Math.abs(after.right - before.right) > Math.abs(after.left - before.left)
    const next = clamp(rightMoved ? scroll + oldWidth - newWidth : scroll)

    // Shift only as far as it takes.
    if (active && inView(scroll, oldWidth, active) && !inView(next, newWidth, active)) return clamp(towards(active, newWidth, next))
    return next
}

/** A strip and the tab to bring into view in it. */
export interface TabReveal {
    /** The scroll the strip has now. */
    scroll: number
    /** The strip's visible width (`clientWidth`). */
    width: number
    /** The width of all the strip's tabs (`scrollWidth`). */
    contentWidth: number
    tab: TabExtent
}

/**
 * The scroll that shows `tab`, moved the least distance from the scroll the strip has: none for a
 * tab already in view, to its left edge for one clipped on the left, to its right edge for one
 * clipped on the right. A tab wider than the strip shows its left edge, and a strip whose tabs all
 * fit rests at its start.
 */
export function scrollToShow({ scroll, width, contentWidth, tab }: TabReveal): number {
    const clamp = wholeScrolls(contentWidth, width)
    if (inView(scroll, width, tab)) return clamp(scroll)
    return clamp(towards(tab, width, scroll))
}

/** A scroll a rule worked out, with the tab it was showing, if it was showing one. */
export interface StripScroll {
    /** The scroll worked out, which may be a fraction of a pixel. */
    scroll: number
    /** The strip's visible width, to the fraction the browser lays it out at. */
    width: number
    /** The width of all the strip's tabs (`scrollWidth`). */
    contentWidth: number
    /** The tab to keep whole, to the fraction it is laid out at: the active one, or the one revealed. */
    tab: TabExtent | null
}

/**
 * The whole-pixel scroll to give a strip for a scroll a rule worked out. A strip scrolls by whole
 * pixels and its tabs are laid out at fractions of one, so rounding to the nearest can cut a
 * fraction of a pixel off a tab that lies against an edge. When `scroll` shows `tab` to within a
 * pixel and the tab fits, the scroll is rounded the way that shows the tab whole: up for a tab
 * against the right edge, down for one against the left. A tab the scroll does not show is left
 * where the scroll puts it, so a strip the person scrolled away from the tab stays there.
 */
export function wholePixelScroll({ scroll, width, contentWidth, tab }: StripScroll): number {
    const max = Math.ceil(Math.max(0, contentWidth - width))
    let next = Math.round(scroll)
    if (tab && tab.end - tab.start <= width && tab.start >= scroll - 1 && tab.end <= scroll + width + 1) {
        if (tab.end > next + width) next = Math.ceil(tab.end - width)
        if (tab.start < next) next = Math.floor(tab.start)
    }
    return Math.max(0, Math.min(max, next))
}
