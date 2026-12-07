import { describe, expect, it } from 'vitest'

import { JUST_OPENED_MS, newVisitState, placeOffer, type PlaceRules, type VisitEffect, type VisitEvent, type VisitState, visitStep } from './reading-place-visit'

/** A position in a made-up file: the page, as a PDF's reader counts. */
interface Page {
    page: number
}

const rules: PlaceRules<Page> = { samePlace: (here, place) => here.page === place.page }
const at = (page: number) => ({ step: page, position: { page } })

/** Run events from a state, answering the state they leave and every effect they asked for. */
function run(state: VisitState<Page>, ...events: VisitEvent<Page>[]): { state: VisitState<Page>; effects: VisitEffect<Page>[] } {
    const effects: VisitEffect<Page>[] = []
    for (const event of events) {
        const next = visitStep(rules, state, event)
        state = next.state
        effects.push(...next.effects)
    }
    return { state, effects }
}

/** A reader that knows the place is page 42, reached at time 100. */
const withPlace = () => run(newVisitState<Page>(), { type: 'stored', place: { page: 42, at: 100 }, forgotAt: undefined, now: 100 }).state
const writes = (effects: VisitEffect<Page>[]) => effects.filter((effect) => effect.type === 'write')

describe('a file opened plainly', () => {
    it('writes nothing until the person moves, then writes where they rest', () => {
        const opened = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 })
        expect(run(opened.state, { type: 'rested', now: 300 }).effects).toEqual([])
        const moved = run(opened.state, { type: 'moved', here: at(43), jump: false, now: 0 }, { type: 'rested', now: 400 })
        expect(moved.effects).toEqual([{ type: 'write', place: { page: 43, at: 400 } }])
        expect(placeOffer(moved.state)).toBeNull()
    })

    it('moves the place with a jump inside the reader, as it always did', () => {
        const { effects } = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }, { type: 'moved', here: at(7), jump: true, now: 0 }, { type: 'rested', now: 400 })
        expect(effects).toEqual([{ type: 'write', place: { page: 7, at: 400 } }])
    })

    it('writes where the person had reached as the tab closes, without waiting for the rest', () => {
        const { effects } = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }, { type: 'moved', here: at(44), jump: false, now: 0 }, { type: 'closing', now: 250 })
        expect(effects).toEqual([{ type: 'write', place: { page: 44, at: 250 } }])
    })
})

describe('a link visit', () => {
    const visiting = () => run(withPlace(), { type: 'opened', here: at(5), link: true, now: 200 }).state

    it('offers the place, and writes nothing on the page it landed on or its neighbour', () => {
        expect(placeOffer(visiting())).toEqual({ place: { page: 42, at: 100 }, elsewhere: false })
        const { state, effects } = run(visiting(), { type: 'rested', now: 300 }, { type: 'moved', here: at(6), jump: false, now: 0 }, { type: 'rested', now: 400 }, { type: 'moved', here: at(4), jump: false, now: 0 }, { type: 'rested', now: 500 })
        expect(effects).toEqual([])
        expect(state.place).toEqual({ page: 42, at: 100 })
        expect(placeOffer(state)).not.toBeNull()
    })

    it('moves the place once the person rests two pages on, and takes the offer away', () => {
        const { state, effects } = run(visiting(), { type: 'moved', here: at(6), jump: false, now: 0 }, { type: 'moved', here: at(7), jump: false, now: 0 }, { type: 'rested', now: 400 })
        expect(effects).toEqual([{ type: 'write', place: { page: 7, at: 400 } }])
        expect(placeOffer(state)).toBeNull()
        // The visit is over: the next page is written as any page is.
        expect(writes(run(state, { type: 'moved', here: at(8), jump: false, now: 0 }, { type: 'rested', now: 500 }).effects)).toHaveLength(1)
    })

    it('moves the place once the person rests two pages back', () => {
        const { effects } = run(visiting(), { type: 'moved', here: at(4), jump: false, now: 0 }, { type: 'moved', here: at(3), jump: false, now: 0 }, { type: 'rested', now: 400 })
        expect(effects).toEqual([{ type: 'write', place: { page: 3, at: 400 } }])
    })

    it('does not count a flick through pages that comes back', () => {
        const flick = [6, 7, 8, 9, 8, 7, 6].map((page): VisitEvent<Page> => ({ type: 'moved', here: at(page), jump: false, now: 0 }))
        expect(run(visiting(), ...flick, { type: 'rested', now: 400 }).effects).toEqual([])
    })

    it('does not write as the tab closes, however far the person had gone', () => {
        expect(run(visiting(), { type: 'moved', here: at(9), jump: false, now: 0 }, { type: 'closing', now: 250 }).effects).toEqual([])
    })

    it('goes on from where a jump inside the reader lands', () => {
        const jumped = run(visiting(), { type: 'moved', here: at(20), jump: true, now: 0 }, { type: 'rested', now: 400 })
        expect(jumped.effects).toEqual([])
        expect(placeOffer(jumped.state)).not.toBeNull()
        expect(run(jumped.state, { type: 'moved', here: at(21), jump: false, now: 0 }, { type: 'rested', now: 500 }).effects).toEqual([])
        expect(writes(run(jumped.state, { type: 'moved', here: at(21), jump: false, now: 0 }, { type: 'moved', here: at(22), jump: false, now: 0 }, { type: 'rested', now: 500 }).effects)).toHaveLength(1)
    })

    it('ends with nothing to offer when the link is to the page the place is on', () => {
        const { state, effects } = run(withPlace(), { type: 'opened', here: at(42), link: true, now: 200 })
        expect(effects).toEqual([])
        expect(state.visit).toBeNull()
        expect(placeOffer(state)).toBeNull()
    })

    it('ends with nothing to offer when the person arrives on the page the place is on', () => {
        const { state, effects } = run(run(withPlace(), { type: 'opened', here: at(43), link: true, now: 200 }).state, { type: 'moved', here: at(42), jump: false, now: 0 })
        expect(effects).toEqual([])
        expect(state.visit).toBeNull()
        expect(placeOffer(state)).toBeNull()
    })

    it('starts when a link moves a file that is already open', () => {
        const reading = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }).state
        const { state, effects } = run(reading, { type: 'linked', here: at(5) }, { type: 'rested', now: 300 })
        expect(effects).toEqual([])
        expect(placeOffer(state)).toEqual({ place: { page: 42, at: 100 }, elsewhere: false })
    })

    it('keeps the place here when the person asks, and ends', () => {
        const { state, effects } = run(visiting(), { type: 'keepHere', now: 300 })
        expect(effects).toEqual([{ type: 'write', place: { page: 5, at: 300 } }])
        expect(placeOffer(state)).toBeNull()
        expect(state.visit).toBeNull()
    })

    it('goes to the place when the person asks, and ends without writing', () => {
        const { state, effects } = run(visiting(), { type: 'goToPlace' })
        expect(effects).toEqual([{ type: 'goTo', place: { page: 42, at: 100 } }])
        expect(placeOffer(state)).toBeNull()
        expect(state.place).toEqual({ page: 42, at: 100 })
    })

    it('with no place yet offers nothing, stores nothing on the landing page, and writes after the rest two pages on', () => {
        const opened = run(newVisitState<Page>(), { type: 'opened', here: at(5), link: true, now: 200 })
        expect(placeOffer(opened.state)).toBeNull()
        expect(run(opened.state, { type: 'rested', now: 300 }, { type: 'moved', here: at(6), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects).toEqual([])
        expect(run(opened.state, { type: 'moved', here: at(7), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects).toEqual([{ type: 'write', place: { page: 7, at: 400 } }])
    })
})

describe('a place written somewhere else', () => {
    const reading = () => run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }, { type: 'moved', here: at(43), jump: false, now: 250 }, { type: 'rested', now: 300 }).state

    it('is offered to a reader that has moved, which then writes only as a link visit does', () => {
        const { state, effects } = run(reading(), { type: 'stored', place: { page: 60, at: 350 }, forgotAt: undefined, now: 360 })
        expect(effects).toEqual([])
        expect(placeOffer(state)).toEqual({ place: { page: 60, at: 350 }, elsewhere: true })
        expect(run(state, { type: 'moved', here: at(44), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects).toEqual([])
        expect(writes(run(state, { type: 'moved', here: at(45), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects)).toHaveLength(1)
    })

    it('starts no visit when the person has moved here since that place was reached, and their rest writes the newer place', () => {
        const opened = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }).state
        // Moved at 400 and not yet rested, when a place reached at 350 arrives late.
        const moved = run(opened, { type: 'moved', here: at(43), jump: false, now: 400 }, { type: 'stored', place: { page: 60, at: 350 }, forgotAt: undefined, now: 410 })
        expect(moved.effects).toEqual([])
        expect(placeOffer(moved.state)).toBeNull()
        expect(run(moved.state, { type: 'rested', now: 500 }).effects).toEqual([{ type: 'write', place: { page: 43, at: 500 } }])
        // A place reached after the move is news, as ever.
        const later = run(opened, { type: 'moved', here: at(43), jump: false, now: 400 }, { type: 'stored', place: { page: 60, at: 450 }, forgotAt: undefined, now: 460 })
        expect(placeOffer(later.state)?.elsewhere).toBe(true)
    })

    it('is gone to by a file just opened and not yet moved', () => {
        const opened = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }).state
        const { state, effects } = run(opened, { type: 'stored', place: { page: 60, at: 350 }, forgotAt: undefined, now: 200 + JUST_OPENED_MS - 1 })
        expect(effects).toEqual([{ type: 'goTo', place: { page: 60, at: 350 } }])
        expect(placeOffer(state)).toBeNull()
    })

    it('is offered, not gone to, once the file has been open a while', () => {
        const opened = run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }).state
        const { state, effects } = run(opened, { type: 'stored', place: { page: 60, at: 350 }, forgotAt: undefined, now: 200 + JUST_OPENED_MS })
        expect(effects).toEqual([])
        expect(placeOffer(state)?.elsewhere).toBe(true)
    })

    it('is offered, not gone to, by a file a link opened', () => {
        const opened = run(withPlace(), { type: 'opened', here: at(42), link: true, now: 200 }).state
        expect(run(opened, { type: 'stored', place: { page: 60, at: 350 }, forgotAt: undefined, now: 210 }).effects).toEqual([])
    })

    it('is nothing new when it is the place this reader wrote, or an older one', () => {
        const state = reading()
        expect(run(state, { type: 'stored', place: state.place!, forgotAt: undefined, now: 400 }).state).toEqual(state)
        expect(run(state, { type: 'stored', place: { page: 9, at: 50 }, forgotAt: undefined, now: 400 }).state).toEqual(state)
    })

    it('ends a link visit when it is on the page in view', () => {
        const visiting = run(withPlace(), { type: 'opened', here: at(5), link: true, now: 200 }).state
        const { state } = run(visiting, { type: 'stored', place: { page: 5, at: 350 }, forgotAt: undefined, now: 360 })
        expect(state.visit).toBeNull()
        expect(state.place).toEqual({ page: 5, at: 350 })
    })
})

describe('forgetting the place', () => {
    const reading = () => run(withPlace(), { type: 'opened', here: at(42), link: false, now: 200 }).state

    it('does nothing when there is no place', () => {
        expect(run(newVisitState<Page>(), { type: 'forget', now: 300 }).effects).toEqual([])
    })

    it('records when, leaves no place, and treats the page in view as a link visit', () => {
        const { state, effects } = run(reading(), { type: 'forget', now: 300 })
        expect(effects).toEqual([{ type: 'forget', at: 300 }])
        expect(state.place).toBeNull()
        expect(placeOffer(state)).toBeNull()
        expect(run(state, { type: 'moved', here: at(43), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects).toEqual([])
        expect(run(state, { type: 'moved', here: at(44), jump: false, now: 0 }, { type: 'rested', now: 400 }).effects).toEqual([{ type: 'write', place: { page: 44, at: 400 } }])
    })

    it('forgets a place whose time is ahead of this device’s clock', () => {
        expect(run(reading(), { type: 'forget', now: 50 }).effects).toEqual([{ type: 'forget', at: 100 }])
    })

    it('never takes back a place written before the forget, however late it arrives', () => {
        const forgotten = run(reading(), { type: 'forget', now: 300 }).state
        const { state } = run(forgotten, { type: 'stored', place: { page: 50, at: 250 }, forgotAt: 300, now: 400 })
        expect(state.place).toBeNull()
        expect(placeOffer(state)).toBeNull()
    })

    it('stamps a place read on to after the forget, when this device’s clock is behind', () => {
        const forgotten = run(reading(), { type: 'forget', now: 300 }).state
        expect(run(forgotten, { type: 'keepHere', now: 120 }).effects).toEqual([{ type: 'write', place: { page: 42, at: 301 } }])
    })

    it('treats the page in view as a link visit when the forget comes from somewhere else', () => {
        const moved = run(reading(), { type: 'moved', here: at(43), jump: false, now: 0 }).state
        const { state, effects } = run(moved, { type: 'stored', place: { page: 42, at: 100 }, forgotAt: 300, now: 310 }, { type: 'rested', now: 400 })
        expect(effects).toEqual([])
        expect(state.place).toBeNull()
        expect(state.visit).toEqual({ landed: 43, elsewhere: false })
    })

    it('brings the place back on undo, and offers it when the person is elsewhere', () => {
        const forgotten = run(reading(), { type: 'moved', here: at(50), jump: true, now: 0 }, { type: 'forget', now: 300 }).state
        const { state, effects } = run(forgotten, { type: 'undoForget' })
        expect(effects).toEqual([{ type: 'unforget' }, { type: 'undone', outcome: 'restored', place: { page: 42, at: 100 } }])
        expect(state.place).toEqual({ page: 42, at: 100 })
        expect(placeOffer(state)).toEqual({ place: { page: 42, at: 100 }, elsewhere: false })
    })

    it('brings the place back on undo with nothing to offer on the page the place is on', () => {
        const { state } = run(reading(), { type: 'forget', now: 300 }, { type: 'undoForget' })
        expect(state.visit).toBeNull()
        expect(state.place).toEqual({ page: 42, at: 100 })
    })

    it('changes nothing on undo when a newer place exists, and says which', () => {
        const readOn = run(reading(), { type: 'forget', now: 300 }, { type: 'moved', here: at(57), jump: true, now: 0 }, { type: 'keepHere', now: 400 }).state
        const { state, effects } = run(readOn, { type: 'undoForget' })
        expect(effects).toEqual([{ type: 'undone', outcome: 'newer', place: { page: 57, at: 400 } }])
        expect(state.place).toEqual({ page: 57, at: 400 })
    })

    it('changes nothing on undo when the place was forgotten again somewhere else', () => {
        const again = run(reading(), { type: 'forget', now: 300 }, { type: 'stored', place: undefined, forgotAt: 350, now: 360 }).state
        expect(run(again, { type: 'undoForget' }).effects).toEqual([{ type: 'undone', outcome: 'gone' }])
    })

    it('has nothing to undo twice', () => {
        const undone = run(reading(), { type: 'forget', now: 300 }, { type: 'undoForget' }).state
        expect(run(undone, { type: 'undoForget' }).effects).toEqual([])
    })
})
