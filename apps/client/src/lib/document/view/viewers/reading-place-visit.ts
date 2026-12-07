/**
 * When a reader moves a person's [[Reading Place]] (CONTEXT.md), for a PDF and an EBook alike. Pure:
 * events in, the next state and what to do out, so the rule is one thing to test, and
 * `spec/reading-place` models the same steps for two readers of one file.
 *
 * **A link visit** is a file opened at, or moved to, a set place from outside its reader: a link
 * with `#page=5` in a Document, a Flashcard's source, a Search result, a bookmark in the Sidebar.
 * The person asked to look at that place, not to read on from there, so a link visit does not
 * move the Reading Place. The visit ends, and the reader writes the place as it always did, when:
 *
 * - the person rests two or more steps from where the visit landed (`VISIT_REST_STEPS`). A step is
 *   a page of a PDF, or a page turn of an EBook, and resting is the reader's delay before it writes
 *   a place, so a flick through pages and back writes nothing;
 * - they press **Keep my place here** or **Go to …** on the bar the reader shows (`placeOffer`);
 * - they arrive where the place is, or the link led there, which leaves nothing to offer.
 *
 * A jump inside the reader during a visit (its contents, the page box, Find, Back) moves no place:
 * the visit goes on from where the jump lands. A place written in another tab or on another device
 * while this reader is somewhere else starts a visit too, as does forgetting the place, so a reader
 * that is not where the place is never writes over the place without the person reading on. The
 * one exception is a place reached before the person last moved here: they are reading on here, and
 * where they rest is the newer place.
 *
 * What is stored, and when a stored place is in force, is `document/reading-place.ts`.
 */
import { placeInForce, type Stamped } from '#lib/document/reading-place.js'

/** How far a person rests from where a link visit landed before the place moves there: pages of a PDF, page turns of an EBook. */
export const VISIT_REST_STEPS = 2
/** A place arriving this soon after a plain open, with nothing read yet, is gone to rather than offered. */
export const JUST_OPENED_MS = 10_000

/** Where a reader is. */
export interface Here<Q> {
    /** Pages (a PDF) or page turns (an EBook), from wherever the reader counts them: only differences are read. */
    step: number
    /** What would be stored as the place, without its time. */
    position: Q
}

/** What differs between the readers. */
export interface PlaceRules<Q> {
    /** Whether a position is where a place is: the same page of a PDF, about the same passage of an EBook. */
    samePlace(here: Q, place: Q): boolean
}

export interface VisitState<Q> {
    /** The Reading Place in force, as this reader last knew it. */
    place: (Q & Stamped) | null
    /** When the place was last forgotten, as this reader last knew it. */
    forgotAt: number | undefined
    /** Null until the file is up. */
    here: Here<Q> | null
    /**
     * The visit in progress: the step it landed on, or a jump inside the reader moved it to, and
     * whether it began with a place written somewhere else. Null while the person is reading on,
     * when a rest writes the place.
     */
    visit: { landed: number; elsewhere: boolean } | null
    /** The person has moved since the file opened. One only opened writes no place, or a second device would write over the place reached on the first. */
    moved: boolean
    /** When the person last moved here, or null when they have not since the file opened. */
    movedAt: number | null
    /** Until when a place from somewhere else is gone to: a file opened plainly and not yet moved. Null otherwise. */
    followsUntil: number | null
    /** The forget this reader made last, for its Undo: when, the forget time before it, and the place it hid. */
    forgot: { at: number; before: number | undefined; place: Q & Stamped } | null
}

export type VisitEvent<Q> =
    /** The file is up, at `here`: opened plainly (at the place, or at the start) or by a link. */
    | { type: 'opened'; here: Here<Q>; link: boolean; now: number }
    /** A link moved a file that was already open to `here`. */
    | { type: 'linked'; here: Here<Q> }
    /** The person moved to `here`: by reading on (a scroll, a page turn) or by a jump inside the reader. */
    | { type: 'moved'; here: Here<Q>; jump: boolean; now: number }
    /** The reader's delay has passed since the last move. */
    | { type: 'rested'; now: number }
    /** The tab is closing with a move it has not rested on. */
    | { type: 'closing'; now: number }
    /** **Keep my place here**. */
    | { type: 'keepHere'; now: number }
    /** **Go to …**, the place. */
    | { type: 'goToPlace' }
    /** What the store holds, as it opens and whenever it changes: this reader's own writes come back this way too. */
    | { type: 'stored'; place: (Q & Stamped) | null | undefined; forgotAt: number | undefined; now: number }
    /** **Forget my place**. */
    | { type: 'forget'; now: number }
    /** Undo, on the notice that follows **Forget my place**. */
    | { type: 'undoForget' }

/** What an Undo of **Forget my place** came to. */
export type UndoForgetOutcome<Q> =
    /** The place is back. */
    | { outcome: 'restored'; place: Q & Stamped }
    /** A newer place exists, so nothing changed. */
    | { outcome: 'newer'; place: Q & Stamped }
    /** The place was forgotten again somewhere else, so nothing changed. */
    | { outcome: 'gone' }

export type VisitEffect<Q> =
    /** Store this as the place. */
    | { type: 'write'; place: Q & Stamped }
    /** Show this place. */
    | { type: 'goTo'; place: Q & Stamped }
    /** Store that the place was forgotten at this time. */
    | { type: 'forget'; at: number }
    /** Lift the forget this reader made last. */
    | { type: 'unforget' }
    /** Tell the person what the Undo came to. */
    | ({ type: 'undone' } & UndoForgetOutcome<Q>)

/** What the bar offers: the place, and whether it was written somewhere else while this file was open. */
export interface PlaceOffer<Q> {
    place: Q & Stamped
    elsewhere: boolean
}

export function newVisitState<Q>(): VisitState<Q> {
    return { place: null, forgotAt: undefined, here: null, visit: null, moved: false, movedAt: null, followsUntil: null, forgot: null }
}

/**
 * What the bar offers. A visit with a place is always away from the place, because arriving where the
 * place is ends the visit, so these two are all there is to ask.
 */
export function placeOffer<Q>(state: VisitState<Q>): PlaceOffer<Q> | null {
    return state.visit && state.place ? { place: state.place, elsewhere: state.visit.elsewhere } : null
}

interface Step<Q> {
    state: VisitState<Q>
    effects: VisitEffect<Q>[]
}

const unchanged = <Q>(state: VisitState<Q>): Step<Q> => ({ state, effects: [] })

/** A link landed at `here`: a visit, unless that is where the place is. */
function landed<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, here: Here<Q>): VisitState<Q>['visit'] {
    return state.place && rules.samePlace(here.position, state.place) ? null : { landed: here.step, elsewhere: false }
}

/**
 * The time a place written now carries: after the last forget and after the place it replaces, so a
 * device whose clock is behind still writes a place that stands.
 */
function stampFor<Q>(state: VisitState<Q>, now: number): number {
    return Math.max(now, (state.forgotAt ?? -1) + 1, (state.place?.at ?? -1) + 1)
}

/** Write where the reader is as the place, which ends any visit. */
function writeHere<Q>(state: VisitState<Q>, here: Here<Q>, now: number): Step<Q> {
    const place = { ...here.position, at: stampFor(state, now) }
    return { state: { ...state, place, visit: null, moved: true, followsUntil: null }, effects: [{ type: 'write', place }] }
}

function moved<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, here: Here<Q>, jump: boolean, now: number): Step<Q> {
    const next: VisitState<Q> = { ...state, here, moved: true, movedAt: now, followsUntil: null }
    if (!state.visit) return unchanged(next)
    // Arriving where the place is ends the visit: there is nothing left to offer.
    if (state.place && rules.samePlace(here.position, state.place)) return unchanged({ ...next, visit: null })
    return unchanged(jump ? { ...next, visit: { ...state.visit, landed: here.step } } : next)
}

function rested<Q>(state: VisitState<Q>, now: number, closing: boolean): Step<Q> {
    const { here, visit } = state
    if (!here) return unchanged(state)
    if (visit) {
        // A tab that closes has not rested, however far from the landing it is.
        if (closing || Math.abs(here.step - visit.landed) < VISIT_REST_STEPS) return unchanged(state)
        return writeHere(state, here, now)
    }
    return state.moved ? writeHere(state, here, now) : unchanged(state)
}

/** The store holds no place in force: forgotten somewhere else, so this reader starts again from the page it is on. */
function storedNone<Q>(state: VisitState<Q>, next: VisitState<Q>): Step<Q> {
    if (!state.place) return unchanged(next)
    return unchanged({ ...next, place: null, followsUntil: null, visit: state.here ? { landed: state.here.step, elsewhere: false } : null })
}

/** The store holds a place this reader did not know: written in another tab or on another device, or brought back there. */
function storedElsewhere<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, adopted: VisitState<Q>, here: Here<Q>, now: number): Step<Q> {
    const place = adopted.place!
    if (rules.samePlace(here.position, place)) return unchanged({ ...adopted, visit: null })
    // The person has moved here since that place was reached, and is reading on: where they rest is the newer place.
    if (!state.visit && state.movedAt !== null && place.at <= state.movedAt) return unchanged(adopted)
    // Nothing read here yet, so nothing moves under anyone: this is where they meant to be.
    if (state.followsUntil !== null && now < state.followsUntil) return { state: { ...adopted, visit: null }, effects: [{ type: 'goTo', place }] }
    // A page must not move under someone reading it, and their page is not where the place now is.
    return unchanged({ ...adopted, followsUntil: null, visit: { landed: state.visit?.landed ?? here.step, elsewhere: true } })
}

function stored<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, event: Extract<VisitEvent<Q>, { type: 'stored' }>): Step<Q> {
    const inForce = placeInForce(event.place, event.forgotAt) ?? null
    const next: VisitState<Q> = { ...state, forgotAt: event.forgotAt }
    if (!inForce) return storedNone(state, next)
    // This reader's own write coming back, or an older place arriving late.
    if (state.place && inForce.at <= state.place.at) return unchanged(next)
    const adopted: VisitState<Q> = { ...next, place: inForce }
    return state.here ? storedElsewhere(rules, state, adopted, state.here, event.now) : unchanged(adopted)
}

function forget<Q>(state: VisitState<Q>, now: number): Step<Q> {
    const { place, here } = state
    if (!place) return unchanged(state)
    // At or after the place's own time, whatever this device's clock says, or the place would stand.
    const at = Math.max(now, place.at)
    return {
        state: { ...state, place: null, forgotAt: at, followsUntil: null, forgot: { at, before: state.forgotAt, place }, visit: here ? { landed: here.step, elsewhere: false } : null },
        effects: [{ type: 'forget', at }],
    }
}

function undoForget<Q>(rules: PlaceRules<Q>, state: VisitState<Q>): Step<Q> {
    const { forgot, here } = state
    if (!forgot) return unchanged(state)
    const next: VisitState<Q> = { ...state, forgot: null }
    if (state.place) return { state: next, effects: [{ type: 'undone', outcome: 'newer', place: state.place }] }
    if (state.forgotAt !== forgot.at) return { state: next, effects: [{ type: 'undone', outcome: 'gone' }] }
    const place = forgot.place
    const away = here && !rules.samePlace(here.position, place)
    return {
        state: { ...next, place, forgotAt: forgot.before, visit: away ? (state.visit ?? { landed: here.step, elsewhere: false }) : null },
        effects: [{ type: 'unforget' }, { type: 'undone', outcome: 'restored', place }],
    }
}

function opened<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, event: Extract<VisitEvent<Q>, { type: 'opened' }>): Step<Q> {
    const visit = event.link ? landed(rules, state, event.here) : null
    return unchanged({ ...state, here: event.here, moved: false, movedAt: null, visit, followsUntil: event.link ? null : event.now + JUST_OPENED_MS })
}

function goToPlace<Q>(state: VisitState<Q>): Step<Q> {
    if (!state.place) return unchanged(state)
    return { state: { ...state, visit: null, followsUntil: null }, effects: [{ type: 'goTo', place: state.place }] }
}

/** What the person asks of the place itself, and what the store says of it. */
function placeStep<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, event: Extract<VisitEvent<Q>, { type: 'keepHere' | 'goToPlace' | 'stored' | 'forget' | 'undoForget' }>): Step<Q> {
    switch (event.type) {
        case 'keepHere':
            return state.here ? writeHere(state, state.here, event.now) : unchanged(state)
        case 'goToPlace':
            return goToPlace(state)
        case 'stored':
            return stored(rules, state, event)
        case 'forget':
            return forget(state, event.now)
        case 'undoForget':
            return undoForget(rules, state)
    }
}

/** One event: the state it leaves, and what the reader does about it, in order. */
export function visitStep<Q>(rules: PlaceRules<Q>, state: VisitState<Q>, event: VisitEvent<Q>): Step<Q> {
    switch (event.type) {
        case 'opened':
            return opened(rules, state, event)
        case 'linked':
            return unchanged({ ...state, here: event.here, followsUntil: null, visit: landed(rules, state, event.here) })
        case 'moved':
            return moved(rules, state, event.here, event.jump, event.now)
        case 'rested':
            return rested(state, event.now, false)
        case 'closing':
            return rested(state, event.now, true)
        default:
            return placeStep(rules, state, event)
    }
}
