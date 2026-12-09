/**
 * Review Ahead, Preview all and the rules a review of the work pinned on 2026-12-07: a Preview that
 * stays one, a model that starts again after a failed open, tomorrow's count within tomorrow's
 * limits, and the editor's buttons hearing only what changes them.
 */
import type { DocumentBacklink, ExtensionContext } from '@appsoftwareltd/etherpk-extension-api'
import { afterEach, describe, expect, it } from 'vitest'

import { MS_PER_DAY } from '../scheduler/days'
import { LiveFlashcardsModel } from './flashcards-model'
import { WHOLE_GRAPH } from './scope'
import { bullet, fakeContext, memoryRecords } from './testing'

const MINUTE = 60_000

/** Two pages of Flashcards with answers, and a bullet of two blanks. */
const GRAPH: DocumentBacklink[] = [
    {
        name: 'Garden',
        kind: 'page',
        references: [
            bullet(1, [['What do beans climb? [[Flashcard]]'], ['Poles', '1']]),
            bullet(3, [['When are leeks lifted? [[Flashcard]]'], ['In winter', '1']]),
            bullet(5, [['Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']]),
        ],
    },
    { name: 'Kitchen', kind: 'page', references: [bullet(0, [['Which herb keeps its flavour when dried? [[Flashcard]]'], ['Oregano', '1']])] },
]

let started: LiveFlashcardsModel[] = []
afterEach(() => {
    for (const model of started) model.stop()
    started = []
})

interface Started {
    model: LiveFlashcardsModel
    records: ReturnType<typeof memoryRecords>
    context: ExtensionContext
    clock: { now: number }
}

async function start(options: { backlinks?: DocumentBacklink[]; settings?: Record<string, string>; records?: ReturnType<typeof memoryRecords>; prefix?: string; clock?: { now: number } } = {}): Promise<Started> {
    const clock = options.clock ?? { now: new Date(2026, 11, 4, 9).getTime() }
    const { context, records } = fakeContext(options.backlinks ?? GRAPH, options.records)
    const settings = options.settings ?? {}
    ;(context as { settings: unknown }).settings = { get: (key: string) => settings[key], subscribe: () => () => {} }
    let n = 0
    let seed = 7
    // A fixed run of numbers, so a Preview all's order is the same on every run of the tests.
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const model = new LiveFlashcardsModel(context, { now: () => clock.now, newId: () => `${options.prefix ?? 'id'}-${++n}`, random })
    started.push(model)
    await model.start()
    return { model, records, context, clock }
}

/** Answer everything waiting Easy, which takes a new Flashcard straight to days away, burying off. */
async function learnAll(model: LiveFlashcardsModel): Promise<void> {
    const session = model.session(WHOLE_GRAPH)
    for (let i = 0; i < 20 && session.current; i++) await session.answer(4)
    session.close()
}

const saved = (records: ReturnType<typeof memoryRecords>, name = 'flashcards') => JSON.stringify([...(records.collections.get(name)?.entries() ?? [])])

describe('the title of a Cloze bullet reviewed from its marker', () => {
    it('hides every blank, so the Review tab never shows the answers above the Question', async () => {
        const { model } = await start()
        expect(model.flashcardsAt('Garden', 5)!.words).toBe('Beans climb […] and peas climb […]')
    })
})

describe('Try again after the Review History only partly opened', () => {
    it('starts again from nothing, keeps each Flashcard its id and saves an answer', async () => {
        const records = memoryRecords()
        const open = records.api.open
        let fail = true
        let opened = 0
        let closed = 0
        records.api.open = async (name: string) => {
            if (name === 'anchors' && fail) throw new Error('the anchors could not be read')
            const collection = await open(name)
            opened += 1
            return { ...collection, close: () => void (closed += 1) }
        }
        const { model } = await start({ records })
        expect(model.status).toBe('error')
        // What did open was closed again: nothing is left half open behind the message.
        expect(closed).toBe(opened)
        fail = false
        model.refresh()
        await expect.poll(() => model.status).toBe('ready')
        const id = model.flashcardsAt('Garden', 1)!.ids[0]
        model.refresh()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(model.flashcardsAt('Garden', 1)!.ids[0]).toBe(id)
        const session = model.session(WHOLE_GRAPH)
        await session.answer(3)
        expect(session.failure).toBeNull()
        expect(records.collections.get('flashcards')?.size).toBe(1)
        session.close()
        model.stop()
        expect(closed).toBe(opened)
    })
})

describe('what comes tomorrow', () => {
    it('is never more than tomorrow’s limits let through, and the rest is said to wait for the limits', async () => {
        const references = Array.from({ length: 9 }, (_, index) => bullet(index * 2, [[`Which bed gets crop ${index}? [[Flashcard]]`], ['The back bed', '1']]))
        const { model } = await start({ backlinks: [{ name: 'Garden', kind: 'page', references }], settings: { 'new-per-day': '2' } })
        const counts = model.counts(WHOLE_GRAPH)
        expect(counts).toMatchObject({ new: 2, held: 7, limited: 5 })
        // Two more tomorrow, not the seven held back.
        expect(model.upcoming(WHOLE_GRAPH).slice(0, 2)).toEqual([2, 2])
    })

    it('counts what comes back later today in today’s bar', async () => {
        const { model, clock } = await start({ settings: { 'bury-related': 'false' } })
        const session = model.session(model.conceptScope('Kitchen'))
        // Good puts a new Flashcard in a ten-minute step.
        await session.answer(3)
        session.close()
        clock.now += MINUTE
        model.touch()
        expect(model.counts(model.conceptScope('Kitchen'))).toMatchObject({ learning: 0, later: 1 })
        expect(model.upcoming(model.conceptScope('Kitchen'))[0]).toBe(1)
    })
})

describe('a Preview from the button after a marker', () => {
    it('stays a Preview when the Flashcard’s moment comes, until its record changes', async () => {
        const { model, clock, records } = await start()
        const { ids, words } = model.flashcardsAt('Garden', 1)!
        const learn = model.session({ kind: 'chosen', ids, name: words })
        await learn.answer(3)
        learn.close()
        clock.now += MINUTE
        model.touch()
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.preview?.kind).toBe('not-due')
        // The ten-minute step comes due while the Preview is on screen: Done must not become four answers.
        clock.now += 11 * MINUTE
        model.touch()
        expect(session.current?.preview?.kind).toBe('not-due')
        const before = saved(records)
        await session.answer(3)
        expect(saved(records)).toBe(before)
        session.close()
        // Asked for again, it is due, and reviewed.
        const again = model.session({ kind: 'chosen', ids, name: words })
        expect(again.current?.preview).toBeNull()
        again.close()
    })

    it('saves nothing for Skip, Suspend or Reset', async () => {
        const { model, clock, records } = await start()
        const { ids, words } = model.flashcardsAt('Garden', 1)!
        const learn = model.session({ kind: 'chosen', ids, name: words })
        await learn.answer(4)
        learn.close()
        clock.now += MINUTE
        model.touch()
        const session = model.session({ kind: 'chosen', ids, name: words })
        const before = saved(records)
        session.skip()
        await session.suspend()
        await session.reset()
        expect(saved(records)).toBe(before)
        expect(session.undoable).toBe(0)
        expect(session.current?.id).toBe(ids[0])
        session.close()
    })

    it('says the Flashcards are lost when none of them is in the text any more', async () => {
        const { model } = await start()
        const session = model.session({ kind: 'chosen', ids: ['gone-1', 'gone-2'], name: 'A bullet edited away' })
        expect(session.current).toBeNull()
        expect(session.lost).toBe(true)
        const found = model.session({ kind: 'chosen', ids: model.flashcardsAt('Garden', 1)!.ids, name: 'x' })
        expect(found.lost).toBe(false)
        session.close()
        found.close()
    })
})

describe('Review Ahead', () => {
    it('offers the next day that has any, leaving out what was reviewed today', async () => {
        const { model, clock } = await start({ settings: { 'bury-related': 'false' } })
        expect(model.ahead(WHOLE_GRAPH)).toBeNull()
        await learnAll(model)
        // Just answered: due on a later day, but reviewed today, so not offered again.
        expect(model.ahead(WHOLE_GRAPH)).toBeNull()
        clock.now += MS_PER_DAY
        model.touch()
        const offer = model.ahead(WHOLE_GRAPH)!
        expect(offer.count).toBeGreaterThan(0)
        expect(offer.at).toBeGreaterThan(clock.now)
        expect(model.ahead(model.conceptScope('Kitchen'))!.count).toBe(1)
    })

    it('shows them after what waits today, saves each answer as given ahead and leaves the limits alone', async () => {
        const { model, clock, records } = await start({ settings: { 'bury-related': 'false', 'reviews-per-day': '1' } })
        await learnAll(model)
        clock.now += MS_PER_DAY
        model.touch()
        const session = model.session(WHOLE_GRAPH)
        expect(session.current).toBeNull()
        const offer = session.ahead!
        session.reviewAhead()
        expect(session.remaining).toBe(offer.count)
        const card = session.current!
        expect(card.ahead).toEqual({ due: card.due })
        await session.answer(3)
        const entries = [...(records.collections.get('reviews-2026-12')?.values() ?? [])] as { flashcard: string; ahead?: boolean; day: number }[]
        expect(entries.filter((entry) => entry.flashcard === card.id && entry.ahead === true)).toHaveLength(1)
        // Reviewed today, and yet today's one review is still allowed: the answer was given ahead.
        expect(model.reviewedToday(WHOLE_GRAPH)).toBe(1)
        expect(model.queue(WHOLE_GRAPH).counts.heldReviews).toBe(0)
        expect(session.remaining).toBe(offer.count - 1)
        // Undo gives the record back, and the Flashcard is shown again, still ahead.
        await session.undo()
        expect(session.current?.id).toBe(card.id)
        expect(session.current?.ahead).toEqual({ due: card.due })
        expect(model.reviewedToday(WHOLE_GRAPH)).toBe(0)
        session.close()
    })

    it('never uses up the day’s reviews, so another concept’s Flashcard due today still comes', async () => {
        const { model, clock } = await start({ settings: { 'bury-related': 'false', 'reviews-per-day': '1' } })
        await learnAll(model)
        const kitchen = model.conceptScope('Kitchen')
        const garden = model.conceptScope('Garden')
        const dueOf = (id: string) => model.card(id)!.due!
        const kitchenDue = dueOf(model.flashcardsAt('Kitchen', 0)!.ids[0])
        const gardenDue = Math.min(...[1, 3, 5].flatMap((line) => model.flashcardsAt('Garden', line)!.ids).map(dueOf))
        // The day the first of them comes due: one concept has a Flashcard due, and the other's come later.
        clock.now = Math.min(kitchenDue, gardenDue) + MINUTE
        model.touch()
        const [today, later] = kitchenDue < gardenDue ? [kitchen, garden] : [garden, kitchen]
        expect(model.queue(today).entries.length).toBeGreaterThan(0)
        const waiting = model.queue(today).entries.map((entry) => entry.flashcard.id)
        const session = model.session(later)
        expect(session.current).toBeNull()
        session.reviewAhead()
        expect(session.current?.ahead).not.toBeNull()
        await session.answer(3)
        session.close()
        // The one review the day allows is still to give.
        expect(model.queue(today).entries.map((entry) => entry.flashcard.id)).toEqual(waiting)
    })

    it('leaves out a Flashcard answered in another tab since it was asked for', async () => {
        const shared = memoryRecords()
        const clock = { now: new Date(2026, 11, 4, 9).getTime() }
        const here = await start({ records: shared, clock, settings: { 'bury-related': 'false' } })
        await learnAll(here.model)
        clock.now += MS_PER_DAY
        here.model.touch()
        const session = here.model.session(here.model.conceptScope('Kitchen'))
        session.reviewAhead()
        const card = session.current!
        const other = await start({ records: shared, clock, prefix: 'other', settings: { 'bury-related': 'false' } })
        const theirs = other.model.session(other.model.conceptScope('Kitchen'))
        theirs.reviewAhead()
        expect(theirs.current?.id).toBe(card.id)
        await theirs.answer(3)
        theirs.close()
        here.model.touch()
        expect(session.current).toBeNull()
        session.close()
    })
})

describe('Preview all', () => {
    it('shows every Flashcard not suspended once, in an order the clock does not change, and saves nothing', async () => {
        const { model, clock, records } = await start({ settings: { 'bury-related': 'false' } })
        const suspending = model.session(model.conceptScope('Kitchen'))
        await suspending.suspend()
        suspending.close()
        const session = model.session(WHOLE_GRAPH)
        const waiting = session.remaining
        expect(session.previewable).toBe(4)
        const before = [saved(records), saved(records, 'reviews-2026-12')]
        session.previewAll()
        expect(session.previewingAll).toBe(true)
        const order = model.previewOrder(WHOLE_GRAPH)
        const shown: string[] = []
        for (let i = 0; i < 10 && session.current; i++) {
            const card = session.current
            expect(card.preview).toEqual({ kind: 'all' })
            shown.push(card.id)
            clock.now += MINUTE
            model.touch()
            expect(session.current.id).toBe(card.id)
            await session.answer(3)
            session.skip()
            expect(session.current.id).toBe(card.id)
            session.finishPreview()
            if (!session.previewingAll) break
        }
        expect(shown).toHaveLength(4)
        expect(new Set(shown).size).toBe(4)
        expect([...shown].sort()).toEqual([...order].sort())
        expect([saved(records), saved(records, 'reviews-2026-12')]).toEqual(before)
        expect(session.previewed).toEqual({ shown: 4 })
        // Put away, the Review goes on where it was.
        session.stopPreviewAll()
        expect(session.previewed).toBeNull()
        expect(session.remaining).toBe(waiting)
        expect(session.current?.preview).toBeNull()
        session.close()
    })

    it('keeps the Undo of the Review it interrupts', async () => {
        const { model } = await start({ settings: { 'bury-related': 'false' } })
        const session = model.session(WHOLE_GRAPH)
        const first = session.current!.id
        await session.answer(4)
        session.previewAll()
        expect(session.undoable).toBe(1)
        await session.undo()
        // The Flashcard an Undo brings back is reviewed, not previewed.
        expect(session.current?.id).toBe(first)
        expect(session.current?.preview).toBeNull()
        session.close()
    })
})

describe('the editor’s buttons', () => {
    it('hear nothing from the clock alone, and hear when a Flashcard stops being due', async () => {
        const { model, clock } = await start()
        let heard = 0
        const stop = model.subscribeMarkers(() => heard++)
        clock.now += MINUTE
        model.touch()
        model.touch()
        expect(heard).toBe(0)
        const session = model.session(model.conceptScope('Kitchen'))
        await session.answer(4)
        session.close()
        expect(heard).toBeGreaterThan(0)
        const after = heard
        stop()
        model.touch()
        expect(heard).toBe(after)
    })
})

describe('Again in a Review of one Flashcard (the button after its marker)', () => {
    it('keeps the Flashcard in the Review: it says when it comes back, shows it then by itself, and ends on Good', async () => {
        const { model, clock } = await start()
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.preview).toBeNull()
        await session.answer(1)
        // Its one-minute step waits: nothing shown, and the tab can say when it comes back and offer it now.
        expect(session.current).toBeNull()
        expect(session.lost).toBe(false)
        expect(session.nextAt).toBe(clock.now + MINUTE)
        expect(session.early).toBe(1)
        clock.now += MINUTE
        model.touch()
        expect(session.current?.id).toBe(ids[0])
        expect(session.current?.preview).toBeNull()
        await session.answer(3)
        expect(session.current).toBeNull()
        expect(session.nextAt).toBeNull()
        expect(session.early).toBe(0)
        session.close()
    })

    it('shows it at once, to be answered, when the person asks for it now', async () => {
        const { model } = await start()
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        await session.answer(1)
        session.reviewEarly()
        expect(session.current?.id).toBe(ids[0])
        expect(session.current?.preview).toBeNull()
        // Again once more: the new step waits like any other.
        await session.answer(1)
        expect(session.current).toBeNull()
        expect(session.early).toBe(1)
        session.reviewEarly()
        await session.answer(2)
        expect(session.current).toBeNull()
        expect(session.early).toBe(0)
        session.close()
    })

    it('keeps the Flashcard on screen when Review it now is asked for twice (found by the session property)', async () => {
        const { model } = await start()
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        await session.answer(1)
        session.reviewEarly()
        session.reviewEarly()
        expect(session.current?.id).toBe(ids[0])
        session.close()
    })

    it('keeps Undo: an Again taken back shows the Flashcard again, and so does a Good after it, to be answered', async () => {
        const { model, clock } = await start()
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        await session.answer(1)
        await session.undo()
        expect(session.current?.id).toBe(ids[0])
        expect(session.current?.preview).toBeNull()
        await session.answer(1)
        clock.now += MINUTE
        model.touch()
        await session.answer(3)
        expect(session.current).toBeNull()
        await session.undo()
        expect(session.current?.id).toBe(ids[0])
        expect(session.current?.preview).toBeNull()
        // The second Again, then the Good taken back: one left to undo.
        expect(session.undoable).toBe(1)
        session.close()
    })

    it('goes on with the bullet’s other Flashcards while one waits', async () => {
        const { model, clock } = await start()
        const { ids, words } = model.flashcardsAt('Garden', 5)!
        expect(ids).toHaveLength(2)
        const session = model.session({ kind: 'chosen', ids, name: words })
        await session.answer(1)
        expect(session.current?.id).toBe(ids[1])
        await session.answer(3)
        expect(session.current).toBeNull()
        expect(session.early).toBe(1)
        clock.now += MINUTE
        model.touch()
        expect(session.current?.id).toBe(ids[0])
        await session.answer(4)
        expect(session.current).toBeNull()
        expect(session.nextAt).toBeNull()
        session.close()
    })
})

describe('the next Review offered where one ends', () => {
    it('is the due Flashcards of the chosen Flashcard’s document, then of the graph, then none', async () => {
        const { model } = await start({ settings: { 'bury-related': 'false' } })
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        const chosen = { kind: 'chosen' as const, ids, name: words }
        // Kitchen holds one Flashcard, new: it is what waits under Kitchen.
        expect(model.nextReview(chosen)).toEqual({ scope: model.conceptScope('Kitchen'), count: 1 })
        const session = model.session(chosen)
        await session.answer(4)
        session.close()
        // Kitchen has none left, so the graph's: Garden's three answers and two blanks.
        expect(model.nextReview(chosen)).toEqual({ scope: WHOLE_GRAPH, count: 4 })
        expect(model.nextReview(model.conceptScope('Kitchen'))).toEqual({ scope: WHOLE_GRAPH, count: 4 })
        await learnAll(model)
        expect(model.nextReview(chosen)).toBeNull()
        expect(model.nextReview(WHOLE_GRAPH)).toBeNull()
    })

    it('is never the whole graph’s from a Review of the whole graph', async () => {
        const { model } = await start({ settings: { 'bury-related': 'false' } })
        expect(model.nextReview(WHOLE_GRAPH)).toBeNull()
    })
})

describe('a Cloze with an answer', () => {
    it('hides its words and shows the answer’s blocks with them', async () => {
        const backlinks: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(0, [['Beans need ==water== [[Flashcard]]'], ['at the roots', '1'], ['in the morning', '2']])] }]
        const { model } = await start({ backlinks })
        const card = model.card(model.flashcardsAt('Garden', 0)!.ids[0])!
        expect(card.cloze).toBe(true)
        expect(card.question).toEqual([{ text: 'Beans need ==[…]==', depth: 0 }])
        expect(card.revealed).toEqual([{ text: 'Beans need ==water==', depth: 0 }])
        expect(card.answer).toEqual([
            { text: 'at the roots', depth: 0 },
            { text: 'in the morning', depth: 1 },
        ])
    })

    it('keeps the schedule of the question and answer it was, on its first blank', async () => {
        const records = memoryRecords()
        const clock = { now: new Date(2026, 11, 4, 9).getTime() }
        const plain: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(2, [['Beans need water and sun [[Flashcard]]'], ['daily', '1']])] }]
        const before = await start({ backlinks: plain, records, clock })
        const old = before.model.flashcardsAt('Garden', 2)!.ids[0]
        const session = before.model.session(WHOLE_GRAPH)
        await session.answer(4)
        session.close()
        const due = before.model.card(old)!.due
        before.model.stop()
        const highlighted: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(2, [['Beans need ==water== and ==sun== [[Flashcard]]'], ['daily', '1']])] }]
        const after = await start({ backlinks: highlighted, records, clock, prefix: 'later' })
        const [first, second] = after.model.flashcardsAt('Garden', 2)!.ids
        expect(first).toBe(old)
        expect(after.model.card(first)!.due).toBe(due)
        expect(after.model.card(second)!.due).toBeNull()
    })
})

describe('Suspend and Resume', () => {
    it('confirms a Suspend in the Review until the next action, which Undo takes back', async () => {
        const { model } = await start({ settings: { 'bury-related': 'false' } })
        const session = model.session(WHOLE_GRAPH)
        const first = session.current!.id
        expect(session.notice).toBeNull()
        await session.suspend()
        expect(session.notice).toBe('suspended')
        expect(session.current?.id).not.toBe(first)
        await session.undo()
        expect(session.notice).toBeNull()
        expect(session.current?.id).toBe(first)
        await session.suspend()
        expect(session.notice).toBe('suspended')
        await session.answer(3)
        expect(session.notice).toBeNull()
        session.close()
    })

    it('stops confirming a Suspend once the Flashcard is resumed from the side bar', async () => {
        const { model } = await start({ settings: { 'bury-related': 'false' } })
        const session = model.session(WHOLE_GRAPH)
        const first = session.current!.id
        await session.suspend()
        expect(session.notice).toBe('suspended')
        await model.resume(first)
        expect(session.notice).toBeNull()
        session.close()
    })

    it('suspends and resumes a bullet’s Flashcards from its marker, and says which are suspended', async () => {
        const { model } = await start()
        const { ids } = model.flashcardsAt('Garden', 5)!
        expect(model.flashcardsAt('Garden', 5)!.suspendedIds).toEqual([])
        await model.suspend(ids)
        expect(model.flashcardsAt('Garden', 5)).toMatchObject({ suspended: true, suspendedIds: ids })
        expect(model.suspended(WHOLE_GRAPH).map((row) => row.id).sort()).toEqual([...ids].sort())
        await model.resume(ids[0])
        expect(model.flashcardsAt('Garden', 5)).toMatchObject({ suspended: false, suspendedIds: [ids[1]] })
    })

    it('turns a suspended Flashcard previewed from its marker into a Review once it is resumed', async () => {
        const { model } = await start()
        const { ids, words } = model.flashcardsAt('Kitchen', 0)!
        await model.suspend(ids)
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.preview).toEqual({ kind: 'suspended' })
        await model.resume(ids[0])
        expect(session.current?.id).toBe(ids[0])
        expect(session.current?.preview).toBeNull()
        session.close()
    })
})
