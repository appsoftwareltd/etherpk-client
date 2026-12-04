/**
 * Property tests for the column selection of a Fenced Code Block (`code-columns.ts`; Editor Content
 * Rules → Fenced Code Blocks → Several carets). `code-columns.test.ts` presses each key once, from
 * Notepad++'s source; these press any run of them over any text and state what must hold after
 * every one, and check two rules against a second way of working them out.
 */

import { EditorSelection } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { COLUMN_KEYS, type ColumnState, columnOf, lineEnd, lineStart, pressColumnKey, projected, rectangleOf, streamOf, typeText } from './code-columns'

/**
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return {
        numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs),
        seed: seed === undefined ? 20261203 : Number(seed),
    }
}

const OPTIONS = { tabSize: 4, indentUnit: 2 }

const lineArb = fc.constantFrom('', '', 'ab', 'water(beans)', '  if (x) {', '\tfeed hens', 'a b  c', '    ', 'x')
const textArb = fc.array(lineArb, { minLength: 1, maxLength: 6 }).map((lines) => lines.join('\n'))

/** Any text with one to four carets or ranges in it. */
const startArb = fc.tuple(textArb, fc.array(fc.tuple(fc.nat(), fc.nat({ max: 3 })), { minLength: 1, maxLength: 4 }), fc.nat()).map(([text, picks, main]): ColumnState => {
    const ranges = picks.map(([at, width]) => {
        const anchor = at % (text.length + 1)
        return { anchor, head: Math.min(text.length, anchor + width) }
    })
    return { text, sel: streamOf(text, ranges, main % ranges.length, OPTIONS.tabSize) }
})

const stepArb = fc.oneof({ weight: 5, arbitrary: fc.constantFrom(...COLUMN_KEYS) }, { weight: 1, arbitrary: fc.constantFrom('type:x', 'type: ', 'type:ab') })

function press(state: ColumnState, step: string): ColumnState {
    return step.startsWith('type:') ? typeText(state, step.slice(5), OPTIONS) : pressColumnKey(state, step, OPTIONS)
}

const said = (state: ColumnState, trail: string[]) => `${trail.join(', ')}\n${JSON.stringify(state)}`

describe('any keys over any column selection', { timeout: 30_000 }, () => {
    it('leave every place inside the text, and past the end of a line only at the end of a line', () => {
        fc.assert(
            fc.property(startArb, fc.array(stepArb, { minLength: 1, maxLength: 12 }), (start, steps) => {
                let state = start
                const trail: string[] = []
                for (const step of steps) {
                    state = press(state, step)
                    trail.push(step)
                    const { text, sel } = state
                    expect(sel.main >= 0 && sel.main < sel.ranges.length, said(state, trail)).toBe(true)
                    for (const range of sel.ranges) {
                        for (const place of [range.anchor, range.caret]) {
                            expect(place.pos >= 0 && place.pos <= text.length, said(state, trail)).toBe(true)
                            if (place.vs > 0) expect(place.pos, `virtual space away from a line's end\n${said(state, trail)}`).toBe(lineEnd(text, place.pos))
                        }
                    }
                }
            }),
            fuzz(1500),
        )
    })

    it('leave a stream selection as CodeMirror holds one, and a rectangle with one range on each of its lines', () => {
        fc.assert(
            fc.property(startArb, fc.array(stepArb, { minLength: 1, maxLength: 12 }), (start, steps) => {
                let state = start
                const trail: string[] = []
                for (const step of steps) {
                    state = press(state, step)
                    trail.push(step)
                    const { text, sel } = state
                    const flat = projected(sel)
                    if (sel.type === 'stream') {
                        // CodeMirror sorts and joins what it is given: given this, it changes nothing.
                        const held = EditorSelection.create(flat.ranges.map((range) => EditorSelection.range(range.anchor, range.head)), flat.main)
                        expect(held.ranges.map((range) => ({ anchor: range.anchor, head: range.head })), said(state, trail)).toEqual(flat.ranges)
                        expect(held.mainIndex, said(state, trail)).toBe(flat.main)
                        expect(sel.rect, said(state, trail)).toBeNull()
                        continue
                    }
                    expect(sel.rect, said(state, trail)).not.toBeNull()
                    // Built again from its two corners, a rectangle is the ranges it has.
                    expect(rectangleOf(text, sel.rect!, sel.type, sel.lastX, OPTIONS.tabSize).ranges, said(state, trail)).toEqual(sel.ranges)
                    const starts = sel.ranges.map((range) => lineStart(text, range.caret.pos))
                    starts.forEach((line, i) => {
                        if (i > 0) expect(line, `rows not on lines one after the other\n${said(state, trail)}`).toBe(lineEnd(text, starts[i - 1]) + 1)
                        expect(lineStart(text, sel.ranges[i].anchor.pos), said(state, trail)).toBe(line)
                    })
                }
            }),
            fuzz(1500),
        )
    })
})

describe('a column of carets', { timeout: 30_000 }, () => {
    /** Text without tabs, a line to start on, a column, and how many lines the column runs down. */
    const columnArb = fc.tuple(fc.array(fc.constantFrom('', 'ab', 'water(beans)', '  if (x) {', 'a b  c', 'x'), { minLength: 2, maxLength: 6 }), fc.nat(), fc.nat({ max: 14 }), fc.integer({ min: 1, max: 5 }))

    it('typed into puts the text at the same column of every row, after spaces on a row too short', () => {
        fc.assert(
            fc.property(columnArb, fc.constantFrom('x', 'ab', '.'), ([lines, from, col, height], typed) => {
                const first = from % lines.length
                const column = Math.min(col, lines[first].length)
                const rows = Math.min(height, lines.length - 1 - first)
                // One caret on the last line is no column.
                fc.pre(rows > 0)
                const text = lines.join('\n')
                const at = lines.slice(0, first).join('\n').length + (first > 0 ? 1 : 0) + column
                let state: ColumnState = { text, sel: streamOf(text, [{ anchor: at, head: at }], 0, OPTIONS.tabSize) }
                for (let row = 0; row < rows; row++) state = pressColumnKey(state, 'rectDown', OPTIONS)
                // A row shorter than the column brings the rectangle's corner in to its end; Alt+Shift+Right
                // takes it back out, so the carets are a straight column again.
                while (columnOf(state.text, (state.sel.rect ?? state.sel.ranges[0]).caret, OPTIONS.tabSize) < column) state = pressColumnKey(state, 'rectRight', OPTIONS)
                state = typeText(state, typed, OPTIONS)
                // The second way: line by line, with no selection at all.
                const expected = lines.map((line, i) => (i < first || i > first + rows ? line : line.slice(0, column).padEnd(column) + typed + line.slice(column)))
                expect(state.text.split('\n')).toEqual(expected)
                // Thin again, every caret one column on.
                expect(state.sel.type).toBe('thin')
                for (const range of state.sel.ranges) expect(columnOf(state.text, range.caret, OPTIONS.tabSize)).toBe(column + typed.length)
            }),
            fuzz(800),
        )
    })

    it('widened by one column and narrowed by one is the selection it was', () => {
        fc.assert(
            fc.property(startArb, fc.array(fc.constantFrom('rectDown', 'rectUp', 'rectRight', 'rectLeft', 'rectEnd', 'rectHome'), { maxLength: 6 }), (start, steps) => {
                let state = start
                for (const step of steps) state = pressColumnKey(state, step, OPTIONS)
                // A rectangle to begin from, whatever the steps left.
                state = pressColumnKey(pressColumnKey(state, 'rectRight', OPTIONS), 'rectLeft', OPTIONS)
                expect(pressColumnKey(pressColumnKey(state, 'rectRight', OPTIONS), 'rectLeft', OPTIONS)).toEqual(state)
            }),
            fuzz(800),
        )
    })

    it('moved by a plain key moves as the same ranges would with no rectangle', () => {
        const plain = ['left', 'right', 'up', 'down', 'home', 'end', 'wordLeft', 'wordRight', 'leftExtend', 'rightExtend', 'backspace', 'enter']
        fc.assert(
            fc.property(startArb, fc.array(fc.constantFrom('rectDown', 'rectUp', 'rectRight', 'rectLeft'), { minLength: 1, maxLength: 5 }), fc.constantFrom(...plain), (start, steps, key) => {
                let state = start
                for (const step of steps) state = pressColumnKey(state, step, OPTIONS)
                const stream: ColumnState = { text: state.text, sel: { ...state.sel, type: 'stream', rect: null } }
                expect(pressColumnKey(state, key, OPTIONS)).toEqual(pressColumnKey(stream, key, OPTIONS))
            }),
            fuzz(800),
        )
    })
})
