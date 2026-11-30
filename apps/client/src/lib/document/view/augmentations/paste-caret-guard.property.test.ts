/**
 * Property test over the caret guard after a paste (paste-caret-guard.ts): for any order of pastes,
 * keys or touches, time passing and caret moves, a move read from the page is refused exactly while
 * a paste is settling, and every other move goes where it was sent. The example tests pin the cases
 * found on a phone; this hunts the orders nobody tried, such as a second paste after a key.
 */
import { EditorSelection } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { editorFixture } from '../testing/editor-state-fixture'
import { keepCaretAfterPaste, PASTE_SETTLE_MS, PasteMoment } from './paste-caret-guard'

/** A fixed seed keeps CI deterministic; `EDITOR_FUZZ_SEED` and `EDITOR_FUZZ_RUNS` hunt further. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261130 : Number(seed) }
}

const DOC = 'garden beans\nwater the peas\nshed'

const step = fc.oneof(
    fc.constant({ kind: 'paste' as const }),
    fc.constant({ kind: 'gesture' as const }),
    // Around the limit as often as far from it.
    fc.oneof(fc.integer({ min: 0, max: 50 }), fc.integer({ min: PASTE_SETTLE_MS - 2, max: PASTE_SETTLE_MS + 2 }), fc.integer({ min: 0, max: 3 * PASTE_SETTLE_MS })).map((ms) => ({ kind: 'wait' as const, ms })),
    fc.record({ kind: fc.constant('page-move' as const), to: fc.integer({ min: 0, max: DOC.length }) }),
    fc.record({ kind: fc.constant('pointer-move' as const), to: fc.integer({ min: 0, max: DOC.length }) }),
    fc.record({ kind: fc.constant('command-move' as const), to: fc.integer({ min: 0, max: DOC.length }) }),
)

describe('the caret guard after a paste', () => {
    it('refuses a move read from the page exactly while a paste is settling, and no other move', () => {
        fc.assert(
            fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
                const moment = new PasteMoment()
                let now = 5000
                // No other filter: the guard alone decides where the caret is.
                const editor = editorFixture(`|${DOC}`, { withoutFilters: true, extensions: [keepCaretAfterPaste(moment, () => now)] })
                // The model: when the last paste was, with no key or touch since, and where the caret is.
                let pastedAt: number | null = null
                let caret = 0
                for (const each of steps) {
                    if (each.kind === 'paste') {
                        moment.pasted(now)
                        pastedAt = now
                    } else if (each.kind === 'gesture') {
                        moment.gesture()
                        pastedAt = null
                    } else if (each.kind === 'wait') {
                        now += each.ms
                    } else {
                        const userEvent = each.kind === 'page-move' ? 'select' : each.kind === 'pointer-move' ? 'select.pointer' : undefined
                        editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(each.to), ...(userEvent ? { userEvent } : {}) }))
                        const settling = pastedAt !== null && now - pastedAt <= PASTE_SETTLE_MS
                        if (!(each.kind === 'page-move' && settling)) caret = each.to
                    }
                    expect(editor.state.selection.main.head, JSON.stringify(steps)).toBe(caret)
                }
                expect(editor.text()).toBe(DOC)
            }),
            fuzz(300),
        )
    })
})
