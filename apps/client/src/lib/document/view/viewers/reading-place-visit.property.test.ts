import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { placeInForce } from '#lib/document/reading-place.js'

import { newVisitState, placeOffer, type PlaceRules, type VisitEffect, type VisitEvent, type VisitState, VISIT_REST_STEPS, visitStep } from './reading-place-visit'

/**
 * Over any run of what a person, a link, another tab and another device can do to one file:
 *
 * - the Reading Place is written only as the rule allows: by a rest while reading on, by a rest two
 *   or more pages from where a visit landed, or by **Keep my place here**;
 * - a link that lands on the page the place is on starts no visit and offers nothing, and no offer
 *   ever shows while the reader is on that page;
 * - a place reached at or before a forget that still stands never comes back, however late it
 *   arrives, and an Undo never puts an older place over a newer one.
 *
 * The store is a model of the real ones: one place, the later write standing, and every forget kept
 * until its own undo. Fixed seed and run count, so a failure reproduces. `READER_FUZZ_RUNS` and
 * `READER_FUZZ_SEED` change them for a longer run, or to replay a failure.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.READER_FUZZ_SEED
    return { numRuns: Number(process.env.READER_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

interface Page {
    page: number
}
type Place = Page & { at: number }

const rules: PlaceRules<Page> = { samePlace: (here, place) => here.page === place.page }
const at = (page: number) => ({ step: page, position: { page } })

/** What a run does, one step at a time. `wait` is how long passes first. */
type Action =
    | { kind: 'open'; page: number; link: boolean }
    | { kind: 'link'; page: number }
    | { kind: 'move'; page: number; jump: boolean }
    | { kind: 'rest' | 'close' | 'keep' | 'go' | 'forget' | 'undo' }
    /** Another tab or device writes a place: `ago` is how long before now it was reached. */
    | { kind: 'placeElsewhere'; page: number; ago: number }
    | { kind: 'forgetElsewhere' }

const page = fc.integer({ min: 1, max: 9 })
const action: fc.Arbitrary<Action> = fc.oneof(
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('open' as const), page, link: fc.boolean() }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('link' as const), page }) },
    { weight: 6, arbitrary: fc.record({ kind: fc.constant('move' as const), page, jump: fc.boolean() }) },
    { weight: 6, arbitrary: fc.record({ kind: fc.constantFrom('rest' as const, 'close' as const, 'keep' as const, 'go' as const, 'forget' as const, 'undo' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('placeElsewhere' as const), page, ago: fc.integer({ min: 0, max: 40 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('forgetElsewhere' as const) }) },
)
const run = fc.array(fc.tuple(action, fc.integer({ min: 1, max: 12 })), { minLength: 1, maxLength: 40 })

/** The stores, as one: a place, and each forget until it is undone. */
class ModelStore {
    place: Place | null = null
    forgets: number[] = []
    private mine: number | null = null

    forgotAt(): number | undefined {
        return this.forgets.length === 0 ? undefined : Math.max(...this.forgets)
    }

    apply(effect: VisitEffect<Page>): void {
        if (effect.type === 'write') this.place = effect.place
        if (effect.type === 'forget') {
            this.forgets.push(effect.at)
            this.mine = effect.at
        }
        if (effect.type === 'unforget' && this.mine !== null) {
            this.forgets.splice(this.forgets.indexOf(this.mine), 1)
            this.mine = null
        }
    }
}

/** The event an action is, for the reader. Null for what happens somewhere else. */
function eventOf(step: Action, state: VisitState<Page>, now: number): VisitEvent<Page> | null {
    switch (step.kind) {
        case 'open':
            return { type: 'opened', here: at(step.page), link: step.link, now }
        case 'link':
            return state.here ? { type: 'linked', here: at(step.page) } : null
        case 'move':
            return state.here ? { type: 'moved', here: at(step.page), jump: step.jump, now } : null
        case 'rest':
            return { type: 'rested', now }
        case 'close':
            return { type: 'closing', now }
        case 'keep':
            return { type: 'keepHere', now }
        case 'go':
            return { type: 'goToPlace' }
        case 'forget':
            return { type: 'forget', now }
        case 'undo':
            return { type: 'undoForget' }
        default:
            return null
    }
}

/** Whether the rule lets `event` write the place from `before`. */
function mayWrite(before: VisitState<Page>, event: VisitEvent<Page>): boolean {
    if (!before.here) return false
    if (event.type === 'keepHere') return true
    if (event.type !== 'rested' && event.type !== 'closing') return false
    if (!before.visit) return before.moved
    return event.type === 'rested' && Math.abs(before.here.step - before.visit.landed) >= VISIT_REST_STEPS
}

describe('the Reading Place over any run of events', () => {
    it('is written only as the rule allows, offers nothing on the page the place is on, and never takes back a forgotten place', () => {
        fc.assert(
            fc.property(run, (steps) => {
                const store = new ModelStore()
                let state = newVisitState<Page>()
                let now = 100

                /** One event through the rule, with what it asked for done, and every check that holds after any event. */
                const dispatch = (event: VisitEvent<Page>): void => {
                    const before = state
                    const next = visitStep(rules, state, event)
                    state = next.state
                    const wrote = next.effects.filter((effect) => effect.type === 'write')

                    // Written only as the rule allows, once, where the reader is, and newer than what it replaces.
                    if (wrote.length > 0) {
                        expect(mayWrite(before, event)).toBe(true)
                        expect(wrote).toHaveLength(1)
                        expect(wrote[0].place.page).toBe(before.here!.position.page)
                        expect(wrote[0].place.at).toBeGreaterThan(Math.max(before.forgotAt ?? -1, before.place?.at ?? -1))
                    }
                    // The place this reader knows changes only with a write, a forget and its undo, or news from the store.
                    if (state.place !== before.place) expect(wrote.length > 0 || ['stored', 'forget', 'undoForget'].includes(event.type)).toBe(true)

                    // A link to the page the place is on starts no visit and asks for nothing.
                    const linkedToPlace = (event.type === 'linked' || (event.type === 'opened' && event.link)) && before.place !== null && rules.samePlace(event.here.position, before.place)
                    if (linkedToPlace) expect([state.visit, next.effects]).toEqual([null, []])
                    // No offer while the reader is where the place is.
                    const offer = placeOffer(state)
                    if (offer && state.here) expect(rules.samePlace(state.here.position, offer.place)).toBe(false)

                    // An Undo with a newer place in force lifts nothing and leaves that place.
                    if (event.type === 'undoForget' && before.place) expect([state.place, next.effects.some((effect) => effect.type === 'unforget')]).toEqual([before.place, false])

                    for (const effect of next.effects) {
                        store.apply(effect)
                        // The reader shows the place it was told to, which reaches the rule as a jump.
                        if (effect.type === 'goTo') dispatch({ type: 'moved', here: at(effect.place.page), jump: true, now })
                    }
                }

                /** What the store holds reaches the reader, after its own writes and after anything from somewhere else. */
                const hear = (): void => {
                    dispatch({ type: 'stored', place: store.place, forgotAt: store.forgotAt(), now })
                    // A place at or before a forget that stands is never the reader's place.
                    if (state.place) expect(state.place.at).toBeGreaterThan(store.forgotAt() ?? -1)
                    // And the reader never holds a place the store has none in force for, unless it wrote a newer one itself.
                    if (state.place && !placeInForce(store.place, store.forgotAt())) expect(state.place.at).toBeGreaterThan(store.place?.at ?? -1)
                }

                for (const [step, wait] of steps) {
                    now += wait
                    if (step.kind === 'placeElsewhere') store.place = { page: step.page, at: now - step.ago }
                    else if (step.kind === 'forgetElsewhere') store.forgets.push(now)
                    else {
                        const event = eventOf(step, state, now)
                        if (event) dispatch(event)
                    }
                    hear()
                }
            }),
            fuzz(2000),
        )
    })
})
