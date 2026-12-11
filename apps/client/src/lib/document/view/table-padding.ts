/**
 * A padded table stays lined up as its cells are typed in (Editor Content Rules → Tables → Text in a
 * cell). Add row below and the other grid commands write a table padded to its widest cells
 * (`buildTable`), so its pipes line up in the markdown. Two rules keep them lined up:
 *
 * - **Text typed into a cell takes the cell's own padding first.** A change inside the cell being
 *   edited that makes it longer takes as many spaces from the padding before its closing pipe,
 *   keeping one, so the row keeps its width while there is padding to take.
 * - **A cell left wider or narrower than its lined-up column lines the column up again** as the
 *   caret leaves it (`columnLinedUp`, table-cells.ts): a column whose other cells share one padded
 *   width. A table written without padding keeps its own spacing.
 *
 * Both ride in the transaction that made them, as Tidy on leave does (`leave-tidy.ts`), so one undo
 * reverses the typing or the move with them. Text from elsewhere (another member, the store, an
 * undo) is never touched.
 */
import { type ChangeSpec, EditorState, type Extension, MapMode, Transaction, type TransactionSpec } from '@codemirror/state'

import { columnLinedUp, HEADER_ROW, tableLineOfRow } from '../table-cells'
import { EXTERNAL } from './cm-document'
import { isOwnEditing } from './own-editing'
import { type ActiveCell, activeCell, fromCell, tableAt } from './table-cell'

/** The spaces to take from the cell's padding for a change that made the cell `grew` characters longer. */
function paddingTaken(tr: Transaction, cell: ActiveCell): ChangeSpec | null {
    const grew = tr.newDoc.length - tr.startState.doc.length
    if (grew <= 0) return null
    let inside = true
    let typedTo = 0
    tr.changes.iterChangedRanges((fromA, toA, _fromB, toB) => {
        if (fromA < cell.open || toA > cell.close) inside = false
        typedTo = Math.max(typedTo, toB)
    })
    if (!inside) return null
    // The closing pipe, after whatever was typed against it, and the padding between the typing and
    // the pipe: only that is taken, keeping one space, so a space just typed stays where it was.
    const pipe = tr.changes.mapPos(cell.close, 1)
    const padding = tr.newDoc.sliceString(typedTo, pipe)
    if (!/^ *$/.test(padding)) return null
    const taken = Math.min(grew, padding.length - 1)
    return taken > 0 ? { from: pipe - taken, to: pipe } : null
}

/** The changes that line the left cell's column up again, in the state the transaction makes. */
function columnChanges(state: EditorState, cell: ActiveCell, tableFrom: number): ChangeSpec[] {
    const table = tableAt(state, tableFrom)
    if (!table) return []
    const header = tableLineOfRow(table, HEADER_ROW)
    const lineNumbers = [header, header + 1, ...table.rows.map((_, row) => tableLineOfRow(table, row))]
    const lines = lineNumbers.map((n) => state.doc.line(n + 1))
    const rows = lines.map((line, i) => ({ text: line.text, start: i === 0 ? table.headerStart : 0 }))
    const edited = cell.row === HEADER_ROW ? 0 : cell.row + 2
    return columnLinedUp(rows, cell.column, edited).map((change) => ({ from: lines[change.row].from + change.from, to: lines[change.row].from + change.to, insert: change.insert }))
}

function sameCell(a: ActiveCell | null, b: ActiveCell, tableFrom: number): boolean {
    return a !== null && a.tableFrom === tableFrom && a.row === b.row && a.column === b.column
}

/** Whether a transaction is the person's own, made here: not text from elsewhere, an undo or a placed caret. */
function ownMove(tr: Transaction): boolean {
    if (!tr.docChanged && !tr.selection) return false
    if (tr.annotation(EXTERNAL) || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.annotation(Transaction.addToHistory) === false) return false
    return !tr.docChanged || isOwnEditing(tr) || tr.annotation(fromCell) === true
}

/** What rides with `tr`: the padding its typing takes, or the column it left lined up again. */
function padded(tr: Transaction): ChangeSpec | ChangeSpec[] | null {
    const was = activeCell(tr.startState)
    if (!was) return null
    const tableFrom = tr.changes.mapPos(was.tableFrom, 1, MapMode.TrackDel)
    if (tableFrom === null) return null
    if (sameCell(activeCell(tr.state), was, tableFrom)) return tr.docChanged ? paddingTaken(tr, was) : null
    // The caret left the cell. A selection being made is not leaving: it may be made to copy. A
    // move that also changed the text is a grid command's (Add row below, a Tab past the last
    // cell), which writes the whole table lined up already (`buildTable`).
    if (!tr.selection || !tr.newSelection.main.empty || tr.docChanged) return null
    const changes = columnChanges(tr.state, was, tableFrom)
    return changes.length === 0 ? null : changes
}

export function tablePadding(): Extension {
    return EditorState.transactionFilter.of((tr): TransactionSpec | readonly TransactionSpec[] => {
        const changes = ownMove(tr) ? padded(tr) : null
        return changes ? [tr, { changes, sequential: true }] : tr
    })
}
