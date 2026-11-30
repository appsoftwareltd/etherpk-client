/**
 * Where `/map` puts a new, empty [[Map Block]] (ADR 0118), worked out from the caret's line. It
 * follows where a code block goes (`insertCodeBlock`, editor-commands.ts), a table
 * (`table-insert.ts`) and any block `insertBlock` puts in (`block-insert.ts`, whose rule this
 * repeats, since an extension reaches the Client only through the Extension API):
 *
 * - an empty bullet takes the map's opener as its content (`- ```map`, form 1), so the map is drawn
 *   beside the bullet's dot;
 * - an empty line is replaced, at its own indentation;
 * - any other line keeps the caret, and the map goes on new lines beneath it at its content column,
 *   so beneath a bullet it is the bullet's own.
 *
 * The new map's search box takes the keyboard. The editor's caret still waits outside the map, since
 * the caret touching a fence shows its text (interactive-fence-state.ts) and the map would not be
 * drawn. A map that took its line has a line added under it for the caret, in the bullet or at the
 * indentation of the line it took, so the caret stays where the person was rather than moving on
 * to the line after, which beside a last child was its parent's next sibling (decided 2026-11-30).
 * Where the bullet has text of its own under that line, the caret goes to that text instead.
 */
import { MAP_FENCE_INFO } from '#lib/document/map-text.js'
import { bulletContent, contentColumn, isBulletLine, lineIndent, taskDone } from '#lib/document/outliner.js'

export interface MapInsertPlan {
    from: number
    to: number
    insert: string
    /** Where the caret goes once the map is in. */
    caret: number
}

const FENCE = '```'

/** A line that opens a block of its own (a fence, a table, a picture), where the caret would show the block's text. */
const BLOCK_OPENER = /^(?:```|~~~|\||!\[)/

/** Whether `next` is text of the bullet the map took the line of, written under it (`ownTextUnder`, block-insert.ts). */
function ownTextUnder(next: string | null, column: number): boolean {
    if (next === null || column === 0 || next.trim() === '' || isBulletLine(next)) return false
    const indent = lineIndent(next)
    return indent >= column && !BLOCK_OPENER.test(next.slice(indent))
}

/**
 * The edit that adds an empty Map Block at the caret's line. `next` is the text of the line after
 * it, null at the document's end.
 */
export function planMapInsert(line: { from: number; to: number; text: string }, next: string | null): MapInsertPlan {
    // A task's marker is no fence's bullet: `- [ ] ` before the backticks is not an opener.
    const emptyBullet = isBulletLine(line.text) && taskDone(line.text) === undefined && bulletContent(line.text).trim() === ''
    if (emptyBullet || line.text.trim() === '') {
        // The map takes the line: an empty bullet keeps its marker and opens the map after it.
        const column = emptyBullet ? contentColumn(line.text) : lineIndent(line.text)
        const opener = emptyBullet ? line.text.slice(0, column) : ' '.repeat(column)
        const map = `${opener}${FENCE}${MAP_FENCE_INFO}\n${' '.repeat(column)}${FENCE}`
        // The bullet's own text under the line is where the caret goes, with no line added.
        if (ownTextUnder(next, column)) return { from: line.from, to: line.to, insert: map, caret: line.from + map.length + 1 + lineIndent(next!) }
        // Else the caret's line under the map, at the same column.
        const insert = `${map}\n${' '.repeat(column)}`
        return { from: line.from, to: line.to, insert, caret: line.from + insert.length }
    }
    const indent = ' '.repeat(contentColumn(line.text))
    return { from: line.to, to: line.to, insert: `\n${indent}${FENCE}${MAP_FENCE_INFO}\n${indent}${FENCE}`, caret: line.to }
}
