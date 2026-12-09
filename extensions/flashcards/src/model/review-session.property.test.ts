/**
 * The designed Review workflows, as rules that hold after every step of any run of a person's
 * actions: answers, Undo, Skip, Suspend, Resume, Reset, Review it now, and time passing, over a made-
 * up graph with Flashcards with answers, a bullet of two blanks and an unfinished one.
 *
 * - The Review never shows a Flashcard before its moment, or one skipped within the hour, unless the
 *   person asked to see the steps waiting (Review it now) or an Undo brought it back.
 * - Whatever is due is shown: the Review is never empty while the queue holds something.
 * - The count on the Activity Bar is what the Review of the whole graph would show now.
 * - "N left" counts what the Review will show: the queue, the steps asked for early, the one shown.
 * - The interval on each answer's button is the one the answer saves.
 * - Undo is offered for exactly the changes of the Review not yet undone.
 *
 * And for a bullet chosen with the button after its marker: its Flashcards come in order, each once
 * unless an Undo brings it back or it is answered Again; one answered Again stays in the Review,
 * coming back when its step comes or at once when asked for (Review it now), and is answered then,
 * so the Review ends only once each is answered Hard, Good or Easy; one new or due when it is first
 * shown is reviewed, one not due or suspended then is a Preview, and stays one whatever the clock
 * does, until a Resume or Suspend changes its record; and nothing done to a Preview (an answer, Done,
 * Skip, Suspend, Reset) is ever saved.
 *
 * Wherever a Review ends, it offers a next step: the Review of what waits elsewhere, with its count,
 * or Close when nothing waits anywhere.
 *
 * Fixed seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt further or replay a failure.
 */
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'

import { localDay, MS_PER_DAY } from '../scheduler/days'
import { formatInterval, isDue, type FlashcardState } from '../scheduler/fsrs'
import { endOffers } from '../views/end-offers'
import { LiveFlashcardsModel } from './flashcards-model'
import type { ReviewSession } from './model'
import { WHOLE_GRAPH, type ReviewScope } from './scope'
import { bullet, fakeContext } from './testing'

function fuzz(runs = 120): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261206 : Number(seed) }
}

const MINUTE = 60_000

/** Two pages: answers under the concept Vegetables, a bullet of two blanks, an unfinished one, and a journal's. */
const GRAPH = [
    {
        name: 'Garden',
        kind: 'page' as const,
        references: [
            bullet(1, [['What do [[Vegetables]] need each morning? [[Flashcard]]'], ['Water at the roots', '1']], ['Beds']),
            bullet(3, [['Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']]),
            bullet(5, [['Which [[Vegetables]] grow in shade? [[Flashcard]]'], ['Chard', '1'], ['Kale', '1']]),
            bullet(8, [['Which herbs come back every spring? [[Flashcard]]']]),
        ],
    },
    { name: '2026-12-04', kind: 'journal' as const, references: [bullet(0, [['When are leeks lifted? [[Flashcard]]'], ['In winter', '1']])] },
]

const SCOPES: ReviewScope[] = [WHOLE_GRAPH, { kind: 'concept', key: 'garden', name: 'Garden' }, { kind: 'concept', key: 'vegetables', name: 'Vegetables' }]

type Step =
    | { kind: 'answer'; rating: 1 | 2 | 3 | 4 }
    | { kind: 'skip' | 'suspend' | 'reset' | 'undo' | 'early' | 'resume' }
    | { kind: 'wait'; ms: number }

const stepArb: fc.Arbitrary<Step> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ kind: fc.constant('answer' as const), rating: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom('skip' as const, 'suspend' as const, 'reset' as const, 'resume' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('undo' as const, 'early' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.constantFrom(MINUTE, 5 * MINUTE, 11 * MINUTE, 61 * MINUTE, 24 * 60 * MINUTE) }) },
)

let started: LiveFlashcardsModel[] = []
afterEach(() => {
    for (const model of started) model.stop()
    started = []
})

/** The newest record of a Flashcard in the records the model keeps, as the history reads it. */
function savedRecord(records: Map<string, unknown> | undefined, id: string): { state: FlashcardState; suspended?: boolean } | null {
    let newest: { at: number; state: FlashcardState; suspended?: boolean } | null = null
    for (const [key, value] of records ?? []) {
        if (!key.startsWith(`${id}:`)) continue
        const record = value as { at: number; state: FlashcardState; suspended?: boolean }
        if (newest === null || record.at > newest.at) newest = record
    }
    return newest
}

/** Whether a record says its Flashcard is to be reviewed now: never reviewed, new, or due, and not suspended. */
function readyNow(record: { state: FlashcardState; suspended?: boolean } | null, now: number): boolean {
    if (record?.suspended === true) return false
    const state = record?.state ?? null
    return state === null || state.phase === 'new' || (state.phase === 'review' ? isDue(state, now) : state.due <= now)
}

function savedState(records: Map<string, unknown> | undefined, id: string): FlashcardState | null {
    return savedRecord(records, id)?.state ?? null
}

/** A Review that has ended offers a next step: the Review of what waits elsewhere, with its count, or Close. */
function expectANextStep(model: LiveFlashcardsModel, session: ReviewSession, now: number, after: string): void {
    const next = model.nextReview(session.scope)
    const last = endOffers(session, next, now).at(-1)!
    if (next === null) {
        expect(last.kind, `${after}: Close when nothing waits`).toBe('close')
        const elsewhere = session.scope.kind === 'graph' ? [] : [WHOLE_GRAPH]
        for (const scope of elsewhere) expect(model.queue(scope).entries.length, `${after}: Close while some wait`).toBe(0)
    } else {
        expect(last.kind, `${after}: the Review of what waits elsewhere`).toBe('review')
        expect(next.scope.kind, `${after}: never the scope just reviewed`).not.toBe(session.scope.kind === 'graph' ? 'graph' : 'chosen')
        expect(next.count, `${after}: the count waiting there`).toBe(model.queue(next.scope).entries.length)
        expect(next.count, `${after}: a Review of something`).toBeGreaterThan(0)
    }
}

describe('a Review, step by step', () => {
    it('keeps every designed rule after every step of any run', async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...SCOPES), fc.array(stepArb, { minLength: 1, maxLength: 40 }), async (scope, steps) => {
                let now = new Date(2026, 11, 4, 9).getTime()
                const { context, records } = fakeContext(GRAPH)
                const model = new LiveFlashcardsModel(context, { now: () => now })
                started.push(model)
                await model.start()
                const session: ReviewSession = model.session(scope)
                /** What the rules expect, kept beside the session: the Undo brought back, the steps asked for early, the changes to undo. */
                let pinned: string | null = null
                let early = new Set<string>()
                let undoable = 0
                const skipped = new Map<string, number>()
                /** The Flashcard on screen after the last step: it stays while its own record says it is due. */
                let onScreen: string | null = null

                const check = (after: string) => {
                    const queue = model.queue(scope)
                    const due = new Set(queue.entries.map((entry) => entry.flashcard.id))
                    const current = session.current
                    if (current) {
                        const held = current.id === onScreen && readyNow(savedRecord(records.collections.get('flashcards'), current.id), now) && (skipped.get(current.id) ?? 0) <= now
                        const allowed = due.has(current.id) || held || current.id === pinned || (early.has(current.id) && queue.waiting.some((entry) => entry.flashcard.id === current.id))
                        expect(allowed, `${after}: showed ${current.id}, which is not due, asked for early or undone`).toBe(true)
                        // Checked against the saved schedule itself, not the queue's word for it.
                        const state = savedState(records.collections.get('flashcards'), current.id)
                        const ready = state === null || state.phase === 'new' || (state.phase === 'review' ? isDue(state, now) : state.due <= now)
                        const askedFor = current.id === pinned || early.has(current.id)
                        if (!askedFor) {
                            expect(ready, `${after}: showed ${current.id} before its moment`).toBe(true)
                            expect((skipped.get(current.id) ?? 0) > now, `${after}: showed ${current.id} within its skipped hour`).toBe(false)
                        }
                    } else {
                        expect(due.size, `${after}: nothing shown while ${due.size} are due`).toBe(0)
                        expectANextStep(model, session, now, after)
                    }
                    const whole = model.queue(WHOLE_GRAPH).entries.length
                    expect(model.waiting, `${after}: the badge`).toBe(whole)
                    const left = new Set([...due, ...queue.waiting.filter((entry) => early.has(entry.flashcard.id)).map((entry) => entry.flashcard.id)])
                    if (current) left.add(current.id)
                    expect(session.remaining, `${after}: N left`).toBe(left.size)
                    expect(session.undoable, `${after}: Undo`).toBe(undoable)
                    // The one message a run without refused writes can give: an Undo of a change made again since (a Resume).
                    if (session.failure !== null) expect(session.failure, `${after}: a failure`).toMatch(/^Nothing was undone, because you changed this Flashcard again after that\.$/)
                    onScreen = current?.id ?? null
                }

                check('the start')
                for (const step of steps) {
                    const card = session.current
                    const label = card?.intervals
                    switch (step.kind) {
                        case 'answer': {
                            await session.answer(step.rating)
                            if (!card) break
                            const state = savedState(records.collections.get('flashcards'), card.id)
                            expect(state, 'the answer was saved').not.toBeNull()
                            // A step is minutes from now; a review comes on a day, from its start (local midnight).
                            const saved = state!.phase === 'review' ? formatInterval((localDay(state!.due) - localDay(now)) * MS_PER_DAY) : formatInterval(state!.due - now)
                            expect(saved, `the interval on ${['Again', 'Hard', 'Good', 'Easy'][step.rating - 1]}`).toBe(label![step.rating])
                            undoable += 1
                            pinned = null
                            early.delete(card.id)
                            break
                        }
                        case 'skip':
                        case 'suspend':
                        case 'reset':
                            if (step.kind === 'skip') session.skip()
                            else await session[step.kind]()
                            if (!card) break
                            if (step.kind === 'skip') skipped.set(card.id, now + 60 * MINUTE)
                            if (step.kind !== 'skip') undoable += 1
                            pinned = null
                            early.delete(card.id)
                            break
                        case 'undo': {
                            const before = session.undoable
                            await session.undo()
                            if (before > 0) {
                                undoable -= 1
                                // The Flashcard whose change was taken back is shown next, whatever its schedule, a skipped one too.
                                pinned = session.current?.id ?? null
                                if (pinned) skipped.delete(pinned)
                            }
                            break
                        }
                        case 'early':
                            session.reviewEarly()
                            early = new Set(model.queue(scope).waiting.map((entry) => entry.flashcard.id))
                            break
                        case 'resume': {
                            const suspended = model.suspended(WHOLE_GRAPH)[0]
                            if (suspended) await model.resume(suspended.id)
                            break
                        }
                        case 'wait':
                            now += step.ms
                            model.touch()
                            break
                    }
                    check(`after ${step.kind}${'rating' in step ? ` ${step.rating}` : ''}`)
                }
                session.close()
                model.stop()
            }),
            fuzz(),
        )
    })
})

/**
 * A step of a chosen bullet's Review. `resume` is the Resume on a suspended Preview's banner (the
 * Flashcard on screen); `suspendAll` and `resumeAll` are the marker's menu rows, over the bullet.
 */
type ChosenStep = { kind: 'answer'; rating: 1 | 2 | 3 | 4 } | { kind: 'done' | 'undo' | 'skip' | 'suspend' | 'reset' | 'early' | 'resume' | 'suspendAll' | 'resumeAll' } | { kind: 'wait'; ms: number }

const chosenStepArb: fc.Arbitrary<ChosenStep> = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('answer' as const), rating: fc.constantFrom(1 as const, 1 as const, 2 as const, 3 as const, 4 as const) }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constantFrom('done' as const, 'undo' as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom('skip' as const, 'suspend' as const, 'reset' as const, 'early' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('resume' as const, 'resume' as const, 'suspendAll' as const, 'resumeAll' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.constantFrom(MINUTE, MINUTE, 11 * MINUTE, 24 * 60 * MINUTE, 5 * 24 * 60 * MINUTE) }) },
)

describe("a chosen bullet's Review, step by step", () => {
    it('reviews what is new or due, previews the rest, keeps what is answered Again until answered otherwise, and never saves anything for a Preview', async () => {
        let cameBack = 0
        let resumed = 0
        await fc.assert(
            fc.asyncProperty(fc.array(stepArb, { maxLength: 20 }), fc.constantFrom(1, 3, 5), fc.array(chosenStepArb, { minLength: 1, maxLength: 25 }), async (before, line, steps) => {
                let now = new Date(2026, 11, 4, 9).getTime()
                const { context, records } = fakeContext(GRAPH)
                const model = new LiveFlashcardsModel(context, { now: () => now })
                started.push(model)
                await model.start()
                // A Review of the whole graph first, so the bullet's Flashcards hold schedules of every kind.
                const warmUp = model.session(WHOLE_GRAPH)
                for (const step of before) {
                    if (step.kind === 'answer') await warmUp.answer(step.rating)
                    else if (step.kind === 'skip') warmUp.skip()
                    else if (step.kind === 'suspend' || step.kind === 'reset' || step.kind === 'undo') await warmUp[step.kind]()
                    else if (step.kind === 'resume') {
                        const suspended = model.suspended(WHOLE_GRAPH)[0]
                        if (suspended) await model.resume(suspended.id)
                    } else if (step.kind === 'wait') {
                        now += step.ms
                        model.touch()
                    }
                }
                warmUp.close()

                const here = model.flashcardsAt('Garden', line)!
                const session = model.session({ kind: 'chosen', ids: here.ids, name: here.words })
                /** The chosen Flashcards the person has gone past, and the one an Undo brought back. */
                const passed = new Set<string>()
                let pinned: string | null = null
                let undoable = 0
                /** Those answered Again and not answered otherwise since, and those of them asked for now (Review it now). */
                const again = new Set<string>()
                let early = new Set<string>()
                /** The Flashcard on screen after the last step: it stays until the person acts on it. */
                let onScreen: string | null = null
                /** The Flashcard whose Suspend the tab confirms, until the next action. */
                let notice: string | null = null
                let undid = false
                const saved = () => JSON.stringify([...(records.collections.get('flashcards')?.entries() ?? [])])

                /** Why the Flashcard should be a Preview, from its saved record alone, or null when it is reviewed. */
                const expectedPreview = (id: string): string | null => {
                    const record = savedRecord(records.collections.get('flashcards'), id)
                    if (record?.suspended === true) return 'suspended'
                    const state = record?.state ?? null
                    if (state === null || state.phase === 'new') return null
                    const due = state.phase === 'review' ? isDue(state, now) : state.due <= now
                    return due ? null : 'not-due'
                }

                /** What each Flashcard on screen was decided to be when first shown, for the record it then had. */
                const decided = new Map<string, { preview: string | null; record: string }>()
                const check = (after: string) => {
                    // One answered Again comes only once its step has come, or the person asked for it now.
                    const left = here.ids.filter((id) => !passed.has(id) && (!again.has(id) || early.has(id) || expectedPreview(id) === null))
                    const waiting = here.ids.filter((id) => again.has(id) && !passed.has(id) && !early.has(id) && expectedPreview(id) === 'not-due')
                    const expected = pinned ?? (onScreen !== null && left.includes(onScreen) ? onScreen : (left[0] ?? null))
                    const current = session.current
                    expect(current?.id ?? null, `${after}: the Flashcard shown`).toBe(expected)
                    if (current) {
                        if (again.has(current.id) && onScreen !== current.id && !early.has(current.id)) cameBack += 1
                        const record = JSON.stringify(savedRecord(records.collections.get('flashcards'), current.id))
                        const held = decided.get(current.id)
                        // One answered in this Review (Again, or brought back by an Undo) is answered again unless it is suspended.
                        const answered = again.has(current.id) || current.id === pinned
                        // Decided once: only a new record, never the clock, decides it again.
                        const preview = answered ? (expectedPreview(current.id) === 'suspended' ? 'suspended' : null) : held && held.record === record ? held.preview : expectedPreview(current.id)
                        if (!answered) decided.set(current.id, { preview, record })
                        expect(current.preview?.kind ?? null, `${after}: Preview or Review of ${current.id}`).toBe(preview)
                    } else {
                        // The Review says when those answered Again come back, and offers them now.
                        expect(session.early, `${after}: those answered Again that wait`).toBe(waiting.length)
                        const dues = waiting.map((id) => savedState(records.collections.get('flashcards'), id)!.due)
                        expect(session.nextAt, `${after}: when the first comes back`).toBe(dues.length === 0 ? null : Math.min(...dues))
                        expectANextStep(model, session, now, after)
                    }
                    expect(session.remaining, `${after}: N left`).toBe(new Set([...left, ...(current ? [current.id] : [])]).size)
                    expect(session.undoable, `${after}: Undo`).toBe(undoable)
                    onScreen = current?.id ?? null
                }

                check('the start')
                for (const step of steps) {
                    const card = session.current
                    const was = saved()
                    switch (step.kind) {
                        case 'answer':
                            await session.answer(step.rating)
                            if (!card) break
                            if (card.preview) {
                                expect(saved(), 'an answer to a Preview is never saved').toBe(was)
                                break
                            }
                            undoable += 1
                            // Again keeps it in the Review; Hard, Good or Easy is done with it.
                            if (step.rating === 1) again.add(card.id)
                            else {
                                again.delete(card.id)
                                passed.add(card.id)
                            }
                            early.delete(card.id)
                            decided.delete(card.id)
                            pinned = null
                            onScreen = null
                            break
                        case 'done':
                            session.finishPreview()
                            expect(saved(), 'Done saves nothing').toBe(was)
                            if (card?.preview) {
                                passed.add(card.id)
                                decided.delete(card.id)
                                pinned = null
                                onScreen = null
                            }
                            break
                        case 'skip':
                        case 'suspend':
                        case 'reset':
                            if (step.kind === 'skip') session.skip()
                            else await session[step.kind]()
                            if (!card) break
                            if (card.preview) {
                                // A Preview saves nothing, and stays until Done.
                                expect(saved(), `${step.kind} on a Preview saves nothing`).toBe(was)
                                break
                            }
                            if (step.kind !== 'skip') undoable += 1
                            passed.add(card.id)
                            again.delete(card.id)
                            early.delete(card.id)
                            decided.delete(card.id)
                            pinned = null
                            onScreen = null
                            break
                        case 'undo': {
                            const had = session.undoable
                            await session.undo()
                            undid = had > 0
                            if (had > 0) {
                                undoable -= 1
                                pinned = session.current?.id ?? null
                                if (pinned) {
                                    passed.delete(pinned)
                                    again.delete(pinned)
                                    decided.delete(pinned)
                                }
                            }
                            break
                        }
                        case 'early':
                            session.reviewEarly()
                            early = new Set(here.ids.filter((id) => again.has(id) && !passed.has(id) && expectedPreview(id) === 'not-due'))
                            break
                        case 'resume':
                            // The Resume on a suspended Preview's banner: its record changes, so it is decided again.
                            if (card?.preview?.kind === 'suspended') {
                                await model.resume(card.id)
                                resumed += 1
                            }
                            break
                        case 'suspendAll':
                        case 'resumeAll': {
                            const now = model.flashcardsAt('Garden', line)!
                            if (step.kind === 'suspendAll') await model.suspend(now.ids.filter((id) => !now.suspendedIds.includes(id)))
                            else if (now.suspendedIds.length > 0) await model.resume(now.suspendedIds[0])
                            break
                        }
                        case 'wait':
                            now += step.ms
                            model.touch()
                            break
                    }
                    // A Suspend is confirmed until the next action that does something; a wait, a Resume or a menu row is none.
                    const acted = card !== null && (step.kind === 'done' ? card.preview !== null : ['answer', 'skip', 'reset', 'suspend'].includes(step.kind) && card.preview === null)
                    if (step.kind === 'suspend' && acted) notice = card.id
                    else if (acted || step.kind === 'early' || (step.kind === 'undo' && undid)) notice = null
                    // Only while that Flashcard is still suspended: resumed from a menu, there is nothing to confirm.
                    const stillSuspended = notice !== null && savedRecord(records.collections.get('flashcards'), notice)?.suspended === true
                    expect(session.notice, `after ${step.kind}: the Suspend confirmed`).toBe(stillSuspended ? 'suspended' : null)
                    check(`after ${step.kind}${'rating' in step ? ` ${step.rating}` : ''}`)
                }
                session.close()
                model.stop()
            }),
            fuzz(),
        )
        // The runs reached what the rules are about.
        expect(cameBack, 'Flashcards answered Again that came back').toBeGreaterThan(0)
        expect(resumed, 'Resumes from a Preview’s banner').toBeGreaterThan(0)
    })
})

type ModeStep = { kind: 'answer'; rating: 1 | 2 | 3 | 4 } | { kind: 'done' | 'undo' | 'ahead' | 'previewAll' | 'stop' | 'early' } | { kind: 'wait'; ms: number }

const modeStepArb: fc.Arbitrary<ModeStep> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ kind: fc.constant('answer' as const), rating: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const) }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constantFrom('done' as const, 'undo' as const) }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constantFrom('ahead' as const, 'previewAll' as const) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constantFrom('stop' as const, 'early' as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.constantFrom(MINUTE, 11 * MINUTE, 24 * 60 * MINUTE) }) },
)

/**
 * Review Ahead and Preview all, as rules that hold after every step:
 *
 * - Review Ahead takes exactly the Flashcards found when it was asked for: in review, due on the
 *   next day that has any, and not reviewed today. One is shown only once nothing waits today, in
 *   the order found, and its answer is saved as given ahead.
 * - An answer given ahead never changes what any scope may review today, outside its own bullet.
 * - A Preview all shows each Flashcard that is not suspended once, the same one until Done whatever
 *   the clock does, and saves nothing.
 * - Undo, after any mix of the two, gives back the records and the log as they were.
 */
describe('Review Ahead and Preview all, step by step', () => {
    it('keeps their rules after every step of any run', async () => {
        let aheadAnswers = 0
        let previewsDone = 0
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...SCOPES), fc.array(fc.constantFrom(3 as const, 4 as const), { minLength: 1, maxLength: 6 }), fc.array(modeStepArb, { minLength: 1, maxLength: 40 }), async (scope, warm, steps) => {
                let now = new Date(2026, 11, 4, 9).getTime()
                const { context, records } = fakeContext(GRAPH)
                const model = new LiveFlashcardsModel(context, { now: () => now })
                started.push(model)
                await model.start()
                // A day of Reviews first, so the Flashcards hold schedules due on later days.
                const warmUp = model.session(WHOLE_GRAPH)
                for (let i = 0; i < 30; i++) {
                    if (!warmUp.current) warmUp.reviewEarly()
                    if (!warmUp.current) break
                    await warmUp.answer(warm[i % warm.length])
                }
                warmUp.close()
                now += 24 * 60 * MINUTE
                model.touch()

                const session: ReviewSession = model.session(scope)
                const everything = () => JSON.stringify([[...(records.collections.get('flashcards')?.entries() ?? [])], [...(records.collections.get('reviews-2026-12')?.entries() ?? [])]])
                const recordOf = (id: string) => JSON.stringify(savedRecord(records.collections.get('flashcards'), id))
                const bulletOf = (id: string) => {
                    const card = model.card(id)!
                    return `${card.document}\n${card.line}`
                }
                /** For each scope, what waits today outside one bullet. */
                const waitingElsewhere = (bullet: string) => JSON.stringify(SCOPES.map((each) => model.queue(each).entries.map((entry) => entry.flashcard.id).filter((id) => bulletOf(id) !== bullet)))

                let pinned: string | null = null
                let early = new Set<string>()
                let undoable = 0
                const snapshots: string[] = []
                let captured: { id: string; record: string }[] = []
                const aheadDone = new Set<string>()
                let allCount = 0
                const allDone = new Set<string>()
                let allCurrent: string | null = null
                let onScreen: string | null = null

                const check = (after: string) => {
                    const queue = model.queue(scope)
                    const due = new Set(queue.entries.map((entry) => entry.flashcard.id))
                    const earlyLeft = queue.waiting.map((entry) => entry.flashcard.id).filter((id) => early.has(id))
                    const aheadLeft = captured.filter(({ id, record }) => !aheadDone.has(id) && recordOf(id) === record).map(({ id }) => id)
                    const previewing = allDone.size < allCount
                    const current = session.current
                    expect(session.previewingAll, `${after}: previewing all`).toBe(previewing)
                    if (pinned !== null) {
                        expect(current?.id, `${after}: the Flashcard an Undo brought back`).toBe(pinned)
                        expect(current?.preview ?? null, `${after}: an undone Flashcard is reviewed`).toBeNull()
                    } else if (previewing) {
                        expect(current, `${after}: a Preview all shows a Flashcard while any is left`).not.toBeNull()
                        expect(current!.preview, `${after}: a Preview all previews`).toEqual({ kind: 'all' })
                        expect(allDone.has(current!.id), `${after}: a Preview all shows each Flashcard once`).toBe(false)
                        if (allCurrent !== null) expect(current!.id, `${after}: the Flashcard previewed stays until Done`).toBe(allCurrent)
                        allCurrent = current!.id
                    } else if (current) {
                        expect(current.preview ?? null, `${after}: outside a Preview all every Flashcard is reviewed`).toBeNull()
                        // The one on screen stays while its own record says it is due, though the queue has let it go.
                        const held = current.id === onScreen && readyNow(savedRecord(records.collections.get('flashcards'), current.id), now)
                        const today = due.has(current.id) || earlyLeft.includes(current.id) || held
                        expect(today || aheadLeft.includes(current.id), `${after}: showed ${current.id}, which is not due, asked for early or asked for ahead`).toBe(true)
                        if (!today && onScreen !== current.id) {
                            expect(due.size + earlyLeft.length, `${after}: one asked for ahead came before what waits today`).toBe(0)
                            expect(current.id, `${after}: those asked for ahead come in the order found`).toBe(aheadLeft[0])
                        }
                    } else {
                        expect(due.size + earlyLeft.length + aheadLeft.length, `${after}: nothing shown while some are left`).toBe(0)
                    }
                    if (current && !current.preview) expect(current.ahead !== null, `${after}: ${current.id} is marked as reviewed ahead`).toBe(aheadLeft.includes(current.id) && !due.has(current.id))
                    const left = new Set(previewing ? [] : [...due, ...earlyLeft, ...aheadLeft])
                    if (current) left.add(current.id)
                    const more = previewing ? allCount - allDone.size - (current && !allDone.has(current.id) ? 1 : 0) : 0
                    expect(session.remaining, `${after}: N left`).toBe(left.size + more)
                    expect(session.undoable, `${after}: Undo`).toBe(undoable)
                    expect(session.failure, `${after}: a failure`).toBeNull()
                    onScreen = current?.id ?? null
                }

                check('the start')
                for (const step of steps) {
                    const card = session.current
                    const was = everything()
                    switch (step.kind) {
                        case 'answer': {
                            const elsewhere = card ? waitingElsewhere(bulletOf(card.id)) : ''
                            await session.answer(step.rating)
                            if (!card || card.preview) {
                                expect(everything(), 'an answer to a Preview, or to nothing, saves nothing').toBe(was)
                                break
                            }
                            snapshots.push(was)
                            undoable += 1
                            pinned = null
                            early.delete(card.id)
                            if (captured.some(({ id }) => id === card.id)) aheadDone.add(card.id)
                            const entries = [...(records.collections.get('reviews-2026-12')?.values() ?? [])] as { flashcard: string; at: number; ahead?: boolean }[]
                            // The newest of them: the same Flashcard may be answered twice within one moment of the test's clock.
                            const entry = entries.filter((each) => each.flashcard === card.id && each.at === now).at(-1)
                            expect(entry?.ahead === true, 'an answer given ahead is saved as one, and no other is').toBe(card.ahead !== null)
                            if (card.ahead) {
                                aheadAnswers += 1
                                expect(waitingElsewhere(bulletOf(card.id)), 'an answer given ahead leaves what waits today alone').toBe(elsewhere)
                            }
                            break
                        }
                        case 'done':
                            session.finishPreview()
                            expect(everything(), 'Done saves nothing').toBe(was)
                            if (card?.preview) {
                                allDone.add(card.id)
                                allCurrent = null
                                previewsDone += 1
                            }
                            break
                        case 'undo':
                            if (session.undoable === 0) break
                            await session.undo()
                            undoable -= 1
                            expect(everything(), 'Undo gives back the records and the log').toBe(snapshots.pop())
                            pinned = session.current?.id ?? null
                            if (pinned) aheadDone.delete(pinned)
                            break
                        case 'ahead': {
                            session.reviewAhead()
                            captured = model.aheadSet(scope).map(({ id }) => ({ id, record: recordOf(id) }))
                            aheadDone.clear()
                            allCount = 0
                            allDone.clear()
                            allCurrent = null
                            const today = localDay(now)
                            const days = new Set<number>()
                            for (const { id } of captured) {
                                const state = savedState(records.collections.get('flashcards'), id)!
                                expect(state.phase, 'only a Flashcard in review is asked for ahead').toBe('review')
                                expect(localDay(state.due), 'one asked for ahead is due on a later day').toBeGreaterThan(today)
                                days.add(localDay(state.due))
                                const reviewedToday = ([...(records.collections.get('reviews-2026-12')?.values() ?? [])] as { flashcard: string; day: number }[]).some((entry) => entry.flashcard === id && entry.day === today)
                                expect(reviewedToday, 'one reviewed today is not asked for ahead').toBe(false)
                            }
                            expect(days.size, 'those asked for ahead are due on one day').toBeLessThanOrEqual(1)
                            break
                        }
                        case 'previewAll':
                            allCount = session.previewable
                            session.previewAll()
                            allDone.clear()
                            allCurrent = null
                            pinned = null
                            break
                        case 'stop':
                            session.stopPreviewAll()
                            allCount = 0
                            allDone.clear()
                            allCurrent = null
                            break
                        case 'early':
                            session.reviewEarly()
                            early = new Set(model.queue(scope).waiting.map((entry) => entry.flashcard.id))
                            allCount = 0
                            allDone.clear()
                            allCurrent = null
                            break
                        case 'wait':
                            now += step.ms
                            model.touch()
                            break
                    }
                    check(`after ${step.kind}${'rating' in step ? ` ${step.rating}` : ''}`)
                }
                session.close()
                model.stop()
            }),
            fuzz(),
        )
        // The runs reached what the rules are about.
        expect(aheadAnswers, 'answers given ahead').toBeGreaterThan(0)
        expect(previewsDone, 'Previews of a Preview all').toBeGreaterThan(0)
    })
})
