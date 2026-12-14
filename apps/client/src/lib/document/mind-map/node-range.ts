/**
 * The lines the [[Mind Map]]'s one editor shows (`shown-range.ts`). The map writes every change it
 * makes through this editor, so a map edit and the words typed in a Node share the document's undo
 * history, as the decisions for ADR 0238 ask.
 *
 * - **Editing a Node**: the editor is anchored on the Node's line (`line-anchor.ts`) and shows that
 *   Node's own lines (`block-part-range.ts`), so the person's keys stay in the Node.
 * - **At rest**: no line is anchored and the editor, which is not drawn, holds the whole document,
 *   so Undo and Redo can take back a map edit anywhere in the page. A run that covers only part of
 *   the page would refuse them.
 *
 * The anchor follows the Node's line through lines added or removed above it and through edits to its
 * words. Where the line itself is taken out (another device deletes the Node, or the page's own tab
 * does), the anchor alone would slide onto the line after it, which is another Node's, and the next
 * key would be typed there. The editor says so ({@link nodeLineGone}), and the map stops typing.
 * Another device deletes the text it knows of: letters typed here that it had not heard of are left
 * standing, and the Node is gone all the same.
 */
import { type EditorState, StateField, type Text } from '@codemirror/state'

import { blockPartRange } from '../view/block-part-range'
import type { ShownPartNames } from '../view/edit-refused'
import { anchoredLine, anchorLine, lineAnchorField } from '../view/line-anchor'
import type { ShownRange, ShownRangeOf } from '../view/shown-range'
import { lineThrough, type PageChange } from './held-lines'

/** How a refused edit's notice names a Node's own lines: "Kept in the node". */
export const NODE_NAMES: ShownPartNames = { field: 'node', line: 'line', above: 'the line above it', owner: 'block' }

/**
 * Whether the anchored line has been taken out of the page since it was anchored, as a Block View
 * tells of its Block (`block-view-range.ts`). Cleared when a line is anchored again, or none is.
 */
const nodeGoneField = StateField.define<boolean>({
    create: () => false,
    update(gone, tr) {
        for (const effect of tr.effects) if (effect.is(anchorLine)) return false
        if (gone || !tr.docChanged) return gone
        const start = tr.startState.field(lineAnchorField, false)
        if (start === null || start === undefined) return false
        // As the map follows every line it holds (`held-lines.ts`): gone with a line break of its own, or with its bullet and
        // the start of its words, whatever letters typed here and not yet heard elsewhere are left of it.
        const line = tr.startState.doc.lineAt(Math.min(start, tr.startState.doc.length)).number - 1
        return lineThrough({ before: tr.startState.doc, changes: tr.changes, after: tr.newDoc })(line) === null
    },
})

/** How many of the editor's last changes are kept for the map to follow its lines through. The map reads after each, so one is the rule. */
const HEARD = 64

/**
 * The editor's last changes, each as it was made: the text before, what changed, the text after. The
 * map follows the lines it holds through them (`held-lines.ts`), whoever made them: a key in a Node,
 * the map itself, an undo, the page's own tab, another device.
 */
const heardField = StateField.define<readonly PageChange[]>({
    create: () => [],
    update: (steps, tr) => (tr.docChanged ? [...steps.slice(1 - HEARD), { before: tr.startState.doc, changes: tr.changes, after: tr.newDoc }] : steps),
})

/**
 * What changed in the editor since its text was `read`: null when nothing did, and undefined when
 * the editor no longer knows (it has heard more changes than it keeps, or `read` was never its text).
 */
export function changeSince(state: EditorState, read: Text): PageChange | null | undefined {
    if (read === state.doc) return null
    const steps = state.field(heardField, false) ?? []
    const first = steps.findIndex((step) => step.before === read)
    if (first === -1) return undefined
    const changes = steps.slice(first + 1).reduce((all, step) => all.compose(step.changes), steps[first].changes)
    return { before: read, changes, after: state.doc }
}

/** Whether the line of the Node being typed in has been taken out of the page: the line the editor is anchored on is then another Node's. */
export function nodeLineGone(state: EditorState): boolean {
    return state.field(nodeGoneField, false) === true
}

export function nodeEditRange(): ShownRangeOf {
    const own = blockPartRange('own', NODE_NAMES)
    const whole = (state: EditorState): ShownRange => ({ from: 0, to: state.doc.length, nestedUnder: 1 })
    return Object.assign((state: EditorState) => (anchoredLine(state) === null ? whole(state) : own(state)), { names: NODE_NAMES, extension: [nodeGoneField, heardField] })
}
