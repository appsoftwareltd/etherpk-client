/**
 * What one pointer does on a [[Mind Map]] from its press to its release: a pan, a Node dragged, a
 * [[Pen Line]] drawn, a lasso. One is started for each press, from the tool in hand and what is
 * under the pointer (`map-gestures.ts`), and told where the pointer goes.
 */

/** A point in the View, in px from its top left corner. */
export interface ViewPoint {
    x: number
    y: number
}

export interface Gesture {
    /**
     * Whether the gesture starts with the press. Without it, it starts once the pointer has moved
     * past the slop, so a press that stays put is a press and nothing more.
     */
    immediate?: boolean
    /** The pointer came to `at`. */
    move(at: ViewPoint, event: PointerEvent): void
    /** The pointer came off. `moved` is whether it ever left where it was pressed. */
    up(moved: boolean, event: PointerEvent): void
    /** The press is given up, as when a second finger turns it into a pinch: nothing is written. */
    cancel?(): void
}

/**
 * What is under a press that the map leaves alone: the editor, a bar, the icons to choose from, a link,
 * a button, a tick box. The
 * handle of a Connector's end is a button the map does take: a drag from it is the map's gesture.
 */
export const OWN_PRESS = ".mm-editor, .mm-bar, .mm-icon-picker, .mm-grip, .etherpk-tool-options, .mm-notice, .mm-hint, a, [role='link'], button:not(.mm-link-end), input, audio, video"

/**
 * What stops its press before the map hears it: the editor's resize handle, which keeps the press from the editor
 * so no caret is placed (`resize-handle.ts`). A finger on one still counts towards a pinch, so the map hears it on
 * the way down (`MapPointer.onDownKept`).
 */
export const KEEPS_PRESS = '.cm-md-resize-handle'

/** What in a Node keeps a press wholly to itself: a field, a player, the fold button, a picture's grip. */
export const NEVER_CARRIES = '.mm-editor, .mm-bar, .mm-grip, .mm-fold, input, audio, video, .gk-media'

/** What a menu leaves to the browser: the Node being typed in, a link, a field, a player and the map's own bars. */
export const OWN_MENU = ".mm-editor, .mm-bar, .mm-icon-picker, .etherpk-tool-options, .mm-notice, .mm-hint, .mm-empty, a, [role='link'], input, audio, video, img"

/** The line of the Node at the child end of the [[Branch Line]] a press is on, or null when it is on none. */
export function branchLineNode(target: Element): number | null {
    const line = target.closest<SVGElement>('[data-branch-line]')
    return line ? Number(line.dataset.branchLine) : null
}
