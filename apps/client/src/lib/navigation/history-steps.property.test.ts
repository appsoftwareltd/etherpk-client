import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type HistoryStepHost, stepThroughHistory } from './history-steps'
import { queueHistoryWrite } from './history-writes'

/**
 * Back and Forward pressed between Visits, as fast as a person or a script can: each press and each
 * Visit takes effect in the order it was made, whatever the browser's timing, and a press with
 * nowhere to go changes nothing and holds nothing up.
 *
 * Fixed seed and run count, so a failure reproduces. `HISTORY_STEPS_FUZZ_RUNS` and
 * `HISTORY_STEPS_FUZZ_SEED` change them for a longer local run, or to replay a seed a failure printed.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.HISTORY_STEPS_FUZZ_SEED
    return { numRuns: Number(process.env.HISTORY_STEPS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261203 : Number(seed) }
}

type Move = { kind: 'visit'; page: string; writeMs: number } | { kind: 'back' | 'forward'; landMs: number }

const move: fc.Arbitrary<Move> = fc.oneof(
    fc.record({ kind: fc.constant('visit' as const), page: fc.constantFrom('Garden', 'Kitchen', 'Orchard', 'Pantry'), writeMs: fc.integer({ min: 0, max: 30 }) }),
    fc.record({ kind: fc.constantFrom('back' as const, 'forward' as const), landMs: fc.integer({ min: 0, max: 60 }) }),
)

/** Session history as a browser keeps it: a push drops the entries ahead, and a traversal lands later. */
function fakeBrowser(landMs: number[]) {
    const listeners = new Set<() => void>()
    const state = { entries: ['Start'], at: 0 }
    const traverse = (by: number) => {
        // Each traversal takes its own time to land, in the order the presses were made.
        const after = landMs.shift() ?? 0
        const to = state.at + by
        // A traversal with no entry to go to never lands, and says nothing.
        if (to < 0 || to >= state.entries.length) return
        setTimeout(() => {
            state.at = to
            for (const listener of [...listeners]) listener()
        }, after)
    }
    const host: HistoryStepHost = {
        history: { back: () => traverse(-1), forward: () => traverse(1) },
        addEventListener: (_type, listener) => void listeners.add(listener),
        removeEventListener: (_type, listener) => void listeners.delete(listener),
    }
    return {
        host,
        state,
        push(page: string) {
            state.entries = [...state.entries.slice(0, state.at + 1), page]
            state.at += 1
        },
    }
}

/** The same moves made one at a time, each finished before the next. */
function oneAtATime(moves: Move[]): { entries: string[]; at: number } {
    let entries = ['Start']
    let at = 0
    for (const made of moves) {
        if (made.kind === 'visit') {
            entries = [...entries.slice(0, at + 1), made.page]
            at += 1
        } else if (made.kind === 'back') at = Math.max(0, at - 1)
        else at = Math.min(entries.length - 1, at + 1)
    }
    return { entries, at }
}

describe('Back and Forward between Visits', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('leave history as the same moves made one at a time would', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(move, { maxLength: 12 }), async (moves) => {
                const browser = fakeBrowser(moves.flatMap((one) => (one.kind === 'visit' ? [] : [one.landMs])))
                // Every move is made at once, before any has taken effect.
                const made = moves.map((one) =>
                    one.kind === 'visit'
                        ? // A Visit's address is written a little after it is asked for, as a shallow `goto` is.
                          queueHistoryWrite(async () => {
                              await new Promise((resolve) => setTimeout(resolve, one.writeMs))
                              browser.push(one.page)
                          })
                        : stepThroughHistory(one.kind, browser.host),
                )
                await vi.runAllTimersAsync()
                await Promise.all(made)
                expect(browser.state).toEqual(oneAtATime(moves))
            }),
            fuzz(200),
        )
    })
})
