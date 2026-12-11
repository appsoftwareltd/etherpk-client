/**
 * A padded table stays lined up as its cells are typed in (`table-padding.ts`). For any table the
 * grid commands wrote (`buildTable`), any cell, and any words typed and deleted in it a key at a
 * time: once the caret leaves the cell, every line of the table has its pipes at the same columns,
 * and the cells read what was typed, the other cells as they were.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { findTables } from '../markdown-table'
import { buildTable } from '../markdown-table-edit'
import { rowCellSpans } from '../table-cells'
import { markdownTableAugmentation } from './augmentations/markdown-table'
import { editorFixture } from './testing/editor-state-fixture'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

const word = fc.constantFrom('', 'Kale', 'Beans', 'April', 'Carrots', 'sow', 'x', 'Broad beans')
const tables = fc.integer({ min: 1, max: 3 }).chain((columns) =>
    fc.record({
        header: fc.array(word.filter((w) => w !== ''), { minLength: columns, maxLength: columns }),
        rows: fc.array(fc.array(word, { minLength: columns, maxLength: columns }), { minLength: 1, maxLength: 3 }),
    }),
)
/** A key: a character typed, or Backspace. */
const keys = fc.array(fc.constantFrom('a', 'b', ' ', 'Backspace'), { maxLength: 16 })

/** The columns of each line's pipes. */
const pipes = (line: string): number[] => [...line].flatMap((char, i) => (char === '|' ? [i] : []))

describe('a padded table typed into', () => {
    it('lines up again once the caret leaves the cell, and holds what was typed', () => {
        fc.assert(
            fc.property(tables, fc.nat(), fc.nat(), keys, ({ header, rows }, rowPick, columnPick, presses) => {
                const columns = header.length
                const table = buildTable({ header, align: header.map(() => null), rows, startLine: 0, endLine: 0, headerStart: 0 } as never)
                const lines = table.split('\n')
                const line = 2 + (rowPick % rows.length)
                const column = columnPick % columns
                const cell = rowCellSpans(lines[line])[column]
                const lineStart = lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0)
                const doc = `${table}\n\nafter¦`
                const editor = editorFixture(doc, { caret: '¦', extensions: [markdownTableAugmentation()] })
                editor.select(lineStart + cell.to)
                let text = lines[line].slice(cell.from, cell.to)
                for (const key of presses) {
                    if (key === 'Backspace') {
                        if (text === '') continue
                        editor.key('Backspace')
                        text = text.slice(0, -1)
                    } else {
                        editor.type(key)
                        text += key
                    }
                }
                editor.select(editor.text().indexOf('after'))

                const now = editor.text().split('\n').slice(0, lines.length)
                // Every line of the table has its pipes at the same columns.
                for (const l of now) expect(pipes(l)).toEqual(pipes(now[0]))
                // The table reads what was typed, the other cells as they were.
                const read = findTables(now.join('\n'))[0]
                expect(read.rows[line - 2][column]).toBe(text.trim())
                rows.forEach((row, r) => row.forEach((value, c) => (r === line - 2 && c === column) || expect(read.rows[r][c]).toBe(value)))
            }),
            fuzz(200),
        )
    })
})
