/**
 * Property tests for the Review kept while its tab is out of sight (`kept-review.ts`). The tab is
 * driven as the Review tab drives it: it shows a scope (a new one closes the one it held), goes away
 * (a phone showing another View, or a closed tab), shows an answer, and the device is a phone or a
 * desktop. Whatever the order, no session is closed twice, at most one is left open, a tab that comes
 * back to the scope it showed on a phone goes on with the same session and its answer, and on a
 * desktop it starts a new one.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createReviewKeeper } from './kept-review'

/**
 * Fixed seed, so CI is deterministic. To hunt for new counterexamples, run with
 * `FLASHCARDS_FUZZ_SEED=<n>` and optionally `FLASHCARDS_FUZZ_RUNS=<n>`.
 */
function fuzz(): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? 300), seed: seed === undefined ? 20261209 : Number(seed) }
}

type Session = { id: number; closes: number; close(): void }

const step = fc.oneof(
    fc.record({ kind: fc.constant('show' as const), key: fc.constantFrom('graph', 'concept:garden', 'concept:kitchen') }),
    fc.record({ kind: fc.constant('hide' as const) }),
    fc.record({ kind: fc.constant('reveal' as const), card: fc.option(fc.constantFrom('card-1', 'card-2'), { nil: null }) }),
    fc.record({ kind: fc.constant('device' as const), phone: fc.boolean() }),
)

describe('the Review kept while its tab is out of sight, through any run of mounts', () => {
    it('closes no session twice, leaves at most one open, and gives a phone tab back its session', () => {
        fc.assert(
            fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
                let phone = true
                const keeper = createReviewKeeper<Session>(() => phone)
                const made: Session[] = []
                const start = () => {
                    const session: Session = {
                        id: made.length,
                        closes: 0,
                        close() {
                            this.closes += 1
                        },
                    }
                    made.push(session)
                    return session
                }
                // What the tab holds, and what it left behind when it last went.
                let tab: { key: string; session: Session } | null = null
                let left: { key: string; session: Session; revealed: string | null; phone: boolean } | null = null

                for (const next of steps) {
                    if (next.kind === 'device') phone = next.phone
                    else if (next.kind === 'reveal') {
                        if (tab) keeper.setRevealed(tab.session, next.card)
                    } else if (next.kind === 'hide') {
                        if (tab) {
                            left = { key: tab.key, session: tab.session, revealed: keeper.revealed(tab.session), phone }
                            keeper.release(tab.session)
                            tab = null
                        }
                    } else {
                        const session = keeper.open(next.key, start)
                        // The tab lets go of what it held for another scope after taking the new one, as the component does.
                        if (tab && tab.session !== session) keeper.release(tab.session)
                        if (!tab && left && left.key === next.key) {
                            if (left.phone) {
                                expect(session).toBe(left.session)
                                expect(keeper.revealed(session)).toBe(left.revealed)
                            } else expect(session).not.toBe(left.session)
                        }
                        if (!tab) left = null
                        tab = { key: next.key, session }
                    }
                    expect(made.every((session) => session.closes <= 1)).toBe(true)
                    expect(made.filter((session) => session.closes === 0).length).toBeLessThanOrEqual(1)
                    // The session the tab shows is never closed under it.
                    if (tab) expect(tab.session.closes).toBe(0)
                }
                keeper.stop()
                expect(made.every((session) => session.closes === 1)).toBe(true)
            }),
            fuzz(),
        )
    })
})
