/**
 * Where text hidden from its end backwards stops, for a widget drawn just after a link: the wikilink
 * augmentation's indicators and the buttons extensions draw after links (`link-actions.ts`). Kept
 * once here so both hide with the text they follow.
 */
import { foldedRanges } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

import { analysisFor } from '../analysis/editor-analysis'

/**
 * The offsets where text hidden from its end backwards stops: the end of each fold, and of each
 * table a bullet holds, whose text the grid stands in for (base-renderer.ts). A widget standing at
 * such an offset is not hidden with the text before it, so a link that ends there is given none,
 * or its widget would be drawn beside a folded bullet or after a grid, naming a link nobody can see.
 * A bullet's table shown as text loses the widgets of a link at its very end; its grid's cell has them.
 */
export function hiddenTextEnds(state: EditorState): Set<number> {
    const ends = new Set<number>()
    foldedRanges(state).between(0, state.doc.length, (_from, to) => {
        ends.add(to)
    })
    for (const table of analysisFor(state).tables) {
        if (table.headerStart > 0) ends.add(state.doc.line(table.endLine + 1).to)
    }
    return ends
}

/**
 * Whether a link that ends just before `pos` is one nobody can see: `pos` is inside a fold or at
 * its end, or inside a table a bullet holds or at its end. What {@link hiddenTextEnds} says of the
 * ends, and the text before them too, for a reader that must not ask about a hidden link at all
 * (`link-actions.ts`): the wikilink indicators draw a widget there, which CodeMirror leaves out with
 * the text it hides.
 */
export function hiddenBefore(state: EditorState, pos: number): boolean {
    let hidden = false
    // A fold starts at the end of its bullet's line, which stays on screen, and runs to the end
    // of the last line it hides.
    foldedRanges(state).between(pos, pos, (from, to) => {
        if (from < pos && pos <= to) hidden = true
    })
    if (hidden) return true
    const line = state.doc.lineAt(pos)
    const index = line.number - 1
    for (const table of analysisFor(state).tables) {
        if (table.startLine > index) break
        if (table.headerStart === 0 || table.endLine < index) continue
        // The bullet's marker on the table's first line stays as text: only what follows is the grid's.
        return index > table.startLine || pos > line.from + table.headerStart
    }
    return false
}

/**
 * Whether the folds differ between two states. An edit maps the folds to a set of its own whatever
 * it holds, so across one only the count is compared: a fold the edit itself made or opened.
 */
export function foldsChanged(before: EditorState, after: EditorState, docChanged: boolean): boolean {
    const [was, now] = [foldedRanges(before), foldedRanges(after)]
    return docChanged ? was.size !== now.size : was !== now
}
