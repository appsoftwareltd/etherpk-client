import type { DocumentBacklink } from '@appsoftwareltd/etherpk-extension-api'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HISTORY_DELETED } from '../history/review-history'
import { LiveFlashcardsModel } from './flashcards-model'
import { WHOLE_GRAPH } from './scope'
import { bullet, deviceRecords, fakeContext, GARDEN, memoryRecords } from './testing'

let started: LiveFlashcardsModel[] = []
afterEach(() => {
    for (const model of started) model.stop()
    started = []
})

async function startModel(backlinks?: DocumentBacklink[], now = () => Date.UTC(2026, 11, 4, 9), shared?: ReturnType<typeof memoryRecords>, prefix = 'id', newId?: () => string) {
    const { context, records, texts } = fakeContext(backlinks, shared)
    let n = 0
    const model = new LiveFlashcardsModel(context, { now, newId: newId ?? (() => `${prefix}-${++n}`) })
    started.push(model)
    await model.start()
    return { model, records, texts }
}

describe('the Flashcards model', () => {
    it('finds the Flashcards and counts them as new', async () => {
        const { model } = await startModel()
        expect(model.status).toBe('ready')
        // One Flashcard with an Answer and two Clozes, buried together while the bullet is shared.
        expect(model.counts(WHOLE_GRAPH).total).toBe(3)
        expect(model.counts(WHOLE_GRAPH).new).toBe(2)
    })

    it('keeps an anchor for each Flashcard, so its history follows it', async () => {
        const { records } = await startModel()
        expect([...(records.collections.get('anchors')?.keys() ?? [])]).toHaveLength(3)
    })

    it('shows a Flashcard with its context, Question and Answer, and an interval on each answer', async () => {
        const { model } = await startModel()
        const session = model.session(model.conceptScope('Garden'))
        const card = session.current!
        expect(card.question[0].text).toBe('What do [[Vegetables]] need each morning?')
        expect(card.answer).toEqual([{ text: 'Water at the roots', depth: 0 }])
        expect(card.context).toEqual(['Beds'])
        expect(card.intervals[1]).toBe('1 minute')
        session.close()
    })

    it('records an answer, takes it back with Undo, and shows the Flashcard again', async () => {
        const { model, records } = await startModel()
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        const first = session.current!.id
        await session.answer(3)
        expect(records.collections.get('flashcards')?.size).toBe(1)
        expect([...(records.collections.get('reviews-2026-12')?.keys() ?? [])]).toHaveLength(1)
        expect(model.reviewedToday(WHOLE_GRAPH)).toBe(1)
        expect(session.undoable).toBe(1)
        await session.undo()
        expect(records.collections.get('flashcards')?.size).toBe(0)
        expect(session.current?.id).toBe(first)
        expect(model.reviewedToday(WHOLE_GRAPH)).toBe(0)
        session.close()
    })

    // Found by the random UI run (2026-12-08, `pnpm verify:ui flashcards`): a Cloze answered, then
    // given an answer in the Flashcard Editor, is another Flashcard (ADR 0222). Undo still takes the
    // answer back, and the Review goes on with what is in the text rather than a Cloze that is gone.
    it('keeps a Cloze, and its history, when an answer is nested under it (ADR 0226)', async () => {
        const backlinks: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(3, [['Bread rises in a ==warm== place [[Flashcard]]']])] }]
        const { model } = await startModel(backlinks)
        const session = model.session(WHOLE_GRAPH)
        const cloze = session.current!
        await session.answer(3)
        backlinks[0].references[0] = bullet(3, [['Bread rises in a ==warm== place [[Flashcard]]'], ['near the oven', '1']])
        model.refresh()
        await vi.waitFor(() => expect(model.card(cloze.id)?.answer).toEqual([{ text: 'near the oven', depth: 0 }]))
        expect(model.card(cloze.id)!.cloze).toBe(true)
        expect(model.card(cloze.id)!.due).not.toBeNull()
        session.close()
    })

    it('undoes an answer to a Cloze whose highlight was since taken away, and shows a Flashcard still in the text', async () => {
        const backlinks: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(3, [['Bread rises in a ==warm== place [[Flashcard]]']])] }]
        const { model, records } = await startModel(backlinks)
        const session = model.session(WHOLE_GRAPH)
        const cloze = session.current!
        expect(cloze.cloze).toBe(true)
        await session.answer(3)
        // Edited: the highlight taken away, so it has nothing to ask now.
        backlinks[0].references[0] = bullet(3, [['Bread rises in a warm place [[Flashcard]]']])
        model.refresh()
        await vi.waitFor(() => expect(model.has(cloze.id)).toBe(false))
        await session.undo()
        expect(records.collections.get('flashcards')?.size ?? 0).toBe(0)
        expect(session.current?.id).not.toBe(cloze.id)
        expect(session.current === null || model.has(session.current.id)).toBe(true)
        session.close()
    })

    it('shows a Cloze with its words hidden, then shown', async () => {
        const { model } = await startModel()
        const session = model.session(WHOLE_GRAPH)
        await session.skip()
        const cloze = model.session(WHOLE_GRAPH).current!
        expect(cloze.cloze).toBe(true)
        expect(cloze.question[0].text).toBe('Beans climb ==[…]== and peas climb netting')
        expect(cloze.revealed[0].text).toBe('Beans climb ==poles== and peas climb netting')
        expect(cloze.answer).toEqual([])
    })

    it('suspends a Flashcard, lists it, and brings it back', async () => {
        const { model } = await startModel()
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        await session.suspend()
        expect(session.current).toBeNull()
        expect(model.suspended(WHOLE_GRAPH).map((row) => row.words)).toEqual(['What do Vegetables need each morning?'])
        session.close()
        await model.resume(model.suspended(WHOLE_GRAPH)[0].id)
        expect(model.suspended(WHOLE_GRAPH)).toEqual([])
        expect(model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' }).current).not.toBeNull()
    })

    it('reviews one concept by Block Concept, from the Flashcard line and its ancestors', async () => {
        const { model } = await startModel()
        // Named as the person typed it, scoped by its key, titled as the page is.
        expect(model.conceptScope('vegetables')).toEqual({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        expect(model.counts(model.conceptScope('Vegetables')).total).toBe(1)
    })

    it('shows the Flashcard an Undo took back, even when it would not be next', async () => {
        const { model } = await startModel()
        const session = model.session(WHOLE_GRAPH)
        const first = session.current!.id
        await session.reset()
        session.skip()
        expect(session.current?.id).not.toBe(first)
        await session.undo()
        // The Reset is taken back on the skipped Flashcard, and that Flashcard is the one shown.
        expect(session.current?.id).toBe(first)
        session.close()
    })

    it('shows the undone Clozes sibling, not the one burying holds for today', async () => {
        const { model } = await startModel()
        const cloze = (session: ReturnType<typeof model.session>) => {
            while (session.current && !session.current.cloze) session.skip()
            return session.current!.id
        }
        const session = model.session(WHOLE_GRAPH)
        const p = cloze(session)
        await session.suspend()
        const q = cloze(session)
        expect(q).not.toBe(p)
        await session.suspend()
        await model.resume(p)
        await session.undo()
        expect(session.current?.id).toBe(q)
        session.close()
    })

    it('keeps the Flashcard on screen when another comes due, until the person acts on it', async () => {
        let now = Date.UTC(2026, 11, 4, 9)
        const { model } = await startModel(undefined, () => now)
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        const vegetables = session.current!.id
        await session.answer(1)
        const whole = model.session(WHOLE_GRAPH)
        const shown = whole.current!.id
        expect(shown).not.toBe(vegetables)
        // The Again step of a minute comes due while another Flashcard is on screen.
        now += 2 * 60_000
        model.touch()
        expect(whole.current?.id).toBe(shown)
        await whole.answer(3)
        session.close()
        whole.close()
    })

    it('says plainly when an Undo found the Flashcard changed again on this device', async () => {
        const { model } = await startModel()
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        const id = session.current!.id
        await session.suspend()
        await model.resume(id)
        await session.undo()
        expect(session.failure).not.toMatch(/another device/)
        expect(session.failure).toMatch(/Nothing was undone, because you changed this Flashcard again/)
        session.close()
    })

    it('tells two Clozes of one bullet apart in a list', async () => {
        const { model } = await startModel()
        const session = model.session(WHOLE_GRAPH)
        const suspendNextCloze = async () => {
            while (session.current && !session.current.cloze) session.skip()
            await session.suspend()
        }
        await suspendNextCloze()
        await suspendNextCloze()
        const rows = model.suspended(WHOLE_GRAPH).map((row) => row.words)
        expect(rows).toHaveLength(2)
        // Each Cloze is named by its own blank, so Resume says which one it brings back.
        expect(new Set(rows).size).toBe(2)
        session.close()
    })

    it('says what failed to load, in words, when the graph cannot be read', async () => {
        const { context } = fakeContext()
        vi.mocked(context.documents.backlinks).mockRejectedValueOnce(new Error('index closed'))
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const model = new LiveFlashcardsModel(context)
        started.push(model)
        await model.start()
        expect(model.status).toBe('error')
        expect(model.error).toMatch(/could not be found/)
        error.mockRestore()
    })

    it('never shows a step before its moment: Good on the last new Flashcard waits ten minutes, and says so', async () => {
        let now = Date.UTC(2026, 11, 4, 9)
        const { model } = await startModel(undefined, () => now)
        const scope = { kind: 'concept' as const, key: 'vegetables', name: 'Vegetables' }
        const session = model.session(scope)
        const id = session.current!.id
        await session.answer(3)
        expect(session.current).toBeNull()
        expect(session.nextAt).toBe(now + 10 * 60_000)
        expect(session.early).toBe(1)
        expect(model.counts(scope)).toMatchObject({ learning: 0, later: 1, nextAt: now + 10 * 60_000 })
        // Ten minutes on, it is due, and shown.
        now += 10 * 60_000
        model.touch()
        expect(session.current?.id).toBe(id)
        expect(model.counts(scope).learning).toBe(1)
        session.close()
    })

    it('shows the waiting steps early when the person asks, and a step answered early waits again', async () => {
        const now = Date.UTC(2026, 11, 4, 9)
        const { model } = await startModel(undefined, () => now)
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        const id = session.current!.id
        await session.answer(3)
        session.reviewEarly()
        expect(session.current?.id).toBe(id)
        expect(session.remaining).toBe(1)
        await session.answer(1)
        // Again gives a step of a minute, which waits like any other: no Review it now loop.
        expect(session.current).toBeNull()
        expect(session.nextAt).toBe(now + 60_000)
        session.close()
    })

    it('moves on from a Flashcard answered in another tab', async () => {
        const records = memoryRecords()
        const now = () => Date.UTC(2026, 11, 4, 9)
        const { model: first } = await startModel(undefined, now, records, 'a')
        const { model: second } = await startModel(undefined, now, records, 'b')
        const scope = { kind: 'concept' as const, key: 'vegetables', name: 'Vegetables' }
        const here = first.session(scope)
        const there = second.session(scope)
        expect(here.current?.id).toBe(there.current?.id)
        await there.answer(4)
        first.touch()
        // Answered Easy elsewhere, it is no longer due here: the tab does not keep it, with new intervals.
        expect(here.current).toBeNull()
        here.close()
        there.close()
    })

    it('keeps an Undo that could not be saved, says so, and lets it be tried again', async () => {
        const { model, records } = await startModel()
        const session = model.session({ kind: 'concept', key: 'vegetables', name: 'Vegetables' })
        await session.answer(3)
        const flashcards = records.collections.get('flashcards')!
        const remove = flashcards.delete.bind(flashcards)
        const set = flashcards.set.bind(flashcards)
        flashcards.delete = () => {
            throw new Error('the disk is full')
        }
        flashcards.set = () => {
            throw new Error('the disk is full')
        }
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        await session.undo()
        expect(session.failure).toMatch(/could not be undone, so nothing changed/)
        expect(session.undoable).toBe(1)
        flashcards.delete = remove
        flashcards.set = set
        await session.undo()
        expect(session.failure).toBeNull()
        expect(session.undoable).toBe(0)
        expect(flashcards.size).toBe(0)
        error.mockRestore()
        session.close()
    })

    it('brings back a Flashcard Reset after its Review today, while burying holds its siblings', async () => {
        let now = Date.UTC(2026, 11, 4, 9)
        const { model } = await startModel(undefined, () => now)
        const session = model.session(model.conceptScope('Garden'))
        while (session.current && !session.current.cloze) session.skip()
        const cloze = session.current!.id
        await session.answer(3)
        now += 11 * 60_000
        model.touch()
        expect(session.current?.id).toBe(cloze)
        await session.reset()
        expect(session.current?.id).toBe(cloze)
        session.close()
    })

    it('leaves out a Flashcard whose schedule it cannot read, and says why, so the Review goes on', async () => {
        const { model, records } = await startModel()
        const first = model.session(WHOLE_GRAPH).current!.id
        records.collections.get('flashcards')!.set(`${first}:other-device`, { flashcard: first, device: 'other-device', at: Date.UTC(2026, 11, 4, 8), state: { v: 2, phase: 'review', due: 0 } })
        model.touch()
        const session = model.session(WHOLE_GRAPH)
        expect(session.current?.id).not.toBe(first)
        expect(model.counts(WHOLE_GRAPH).total).toBe(2)
        expect(model.notes.join(' ')).toMatch(/1 Flashcard was last reviewed with a newer version of EtherPK/)
        session.close()
    })

    it('says what holds back the rest: suspended, unfinished, and waiting until tomorrow', async () => {
        const { model } = await startModel([
            {
                name: 'Garden',
                kind: 'page',
                references: [bullet(1, [['Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']]), bullet(3, [['Which herbs come back every spring? [[Flashcard]]']])],
            },
        ])
        const scope = model.conceptScope('Garden')
        // Burying holds the second blank of the bullet for tomorrow.
        expect(model.counts(scope)).toMatchObject({ new: 1, held: 1, total: 2, suspended: 0, unfinished: 1 })
        expect(model.upcoming(scope)[1]).toBe(1)
    })

    it('filters to a journal day by its date, as the Tasks View does', async () => {
        const { model } = await startModel([
            { name: '2026-12-04', kind: 'journal', references: [bullet(0, [['What do [[Vegetables]] need? [[Flashcard]]'], ['Water', '1']])] },
        ])
        expect(model.counts(model.conceptScope('2026-12-04')).total).toBe(1)
        expect(model.counts(model.conceptScope('Vegetables')).total).toBe(1)
    })

    it('takes new Flashcards found in one scan in the order they are written', async () => {
        // Ids that sort backwards, as random ones may: the order must still be the page's.
        let n = 1000
        const { model: written } = await startModel([
            {
                name: 'Garden',
                kind: 'page',
                references: ['Sow', 'Water', 'Weed', 'Pick'].map((word, index) => bullet(index, [[`${word} when? [[Flashcard]]`], ['Soon', '1']])),
            },
        ], undefined, undefined, undefined, () => `z-${--n}`)
        const order: string[] = []
        const session = written.session(WHOLE_GRAPH)
        while (session.current) {
            order.push(session.current.question[0].text)
            session.skip()
        }
        expect(order).toEqual(['Sow when?', 'Water when?', 'Weed when?', 'Pick when?'])
    })

    it('is loading while the history is deleted, then finds the Flashcards again, and moves its generation on', async () => {
        const { model, records } = await startModel()
        const session = model.session(WHOLE_GRAPH)
        await session.answer(3)
        const generation = model.generation
        const deleting = model.deleteHistory()
        // Nothing can be answered under an id about to be dropped.
        expect(model.status).toBe('loading')
        expect(model.generation).toBe(generation + 1)
        await deleting
        expect(model.status).toBe('ready')
        // Every record gone, and the deletion's mark left, for the person's other devices to hear.
        expect([...(records.collections.get('flashcards')?.keys() ?? [])]).toEqual([HISTORY_DELETED])
        expect(model.counts(WHOLE_GRAPH).new).toBe(2)
        session.close()
    })
})

// The end screens of a chosen bullet's Review offer Show in document (2026-12-09): with no Flashcard
// on screen, the place comes from the scope's ids, read from the last scan.
describe("where a chosen bullet's Flashcards are", () => {
    it('is the document and line of the first one still in the text, following the block as it moves', async () => {
        const backlinks = structuredClone(GARDEN)
        const { model } = await startModel(backlinks)
        const ids = model.flashcardsAt('Garden', 3)!.ids
        expect(ids).toHaveLength(2)
        expect(model.placeOf(ids)).toEqual({ document: 'Garden', line: 3 })
        // Two lines written above it: the next scan finds it lower down.
        backlinks[0].references[1] = { ...backlinks[0].references[1], line: 5 }
        await model.refresh()
        expect(model.placeOf(ids)).toEqual({ document: 'Garden', line: 5 })
    })

    it('is nothing once the block has left the text, or for no ids at all', async () => {
        const backlinks = structuredClone(GARDEN)
        const { model } = await startModel(backlinks)
        const ids = model.flashcardsAt('Garden', 3)!.ids
        backlinks[0].references.pop()
        await model.refresh()
        expect(model.placeOf(ids)).toBeNull()
        expect(model.placeOf([])).toBeNull()
    })
})

// Found by the random UI run (2026-12-09): Edit pressed on the Flashcard on screen straight after a
// line was typed above it opened the Flashcard Editor on the Block now on the line the last scan had
// found, another Flashcard's. Edit and Show in document find it again in its page as it is now.
describe('where a Flashcard is now, in its page as it is, edits the scan has not read included', () => {
    /** GARDEN as its page reads: the Vegetables Flashcard on line 1, the Cloze bullet on line 3. */
    const PAGE = ['- Beds', '  - What do [[Vegetables]] need each morning? [[Flashcard]]', '    - Water at the roots', '- Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']
    const vegetables = (model: LiveFlashcardsModel) => model.flashcardsAt('Garden', 1)!.ids
    const clozes = (model: LiveFlashcardsModel) => model.flashcardsAt('Garden', 3)!.ids

    it('is the line the scan found while the page still reads so there', async () => {
        const { model, texts } = await startModel(structuredClone(GARDEN))
        texts.set('garden', PAGE.join('\n'))
        expect(await model.placeNow(vegetables(model))).toEqual({ document: 'Garden', line: 1 })
        expect(await model.placeNow(clozes(model))).toEqual({ document: 'Garden', line: 3 })
    })

    it('follows a line typed above it before the scan has read the page again', async () => {
        const { model, texts } = await startModel(structuredClone(GARDEN))
        texts.set('garden', ['- weed the paths', ...PAGE].join('\n'))
        expect(await model.placeNow(vegetables(model))).toEqual({ document: 'Garden', line: 2 })
        expect(await model.placeNow(clozes(model))).toEqual({ document: 'Garden', line: 4 })
        // A line taken out above it moves it up, and a line typed under it leaves it where it is.
        texts.set('garden', [PAGE[1], PAGE[2], '  - weed the paths', PAGE[3]].join('\n'))
        expect(await model.placeNow(vegetables(model))).toEqual({ document: 'Garden', line: 0 })
        expect(await model.placeNow(clozes(model))).toEqual({ document: 'Garden', line: 3 })
    })

    it('is the nearest line that reads as its Question, when the page holds its words twice', async () => {
        const { model, texts } = await startModel(structuredClone(GARDEN))
        // Two lines typed above it, and its words written again at the foot of the page.
        texts.set('garden', ['- weed the paths', '- rake the beds', ...PAGE, PAGE[1]].join('\n'))
        expect(await model.placeNow(vegetables(model))).toEqual({ document: 'Garden', line: 3 })
    })

    it('is nothing when its Question reads otherwise now, or its page cannot be read: the next scan finds it', async () => {
        const { model, texts } = await startModel(structuredClone(GARDEN))
        texts.set('garden', [PAGE[0], '  - What do [[Vegetables]] need each evening? [[Flashcard]]', PAGE[2], PAGE[3]].join('\n'))
        expect(await model.placeNow(vegetables(model))).toBeNull()
        // An empty line is no Question, wherever the scan found one.
        texts.set('garden', [PAGE[0], '  - ', PAGE[2]].join('\n'))
        expect(await model.placeNow(vegetables(model))).toBeNull()
        texts.delete('garden')
        expect(await model.placeNow(vegetables(model))).toBeNull()
    })

    it('is nothing for a Flashcard the last scan did not find, or for no ids at all', async () => {
        const backlinks = structuredClone(GARDEN)
        const { model, texts } = await startModel(backlinks)
        texts.set('garden', PAGE.join('\n'))
        const ids = clozes(model)
        backlinks[0].references.pop()
        await model.refresh()
        expect(await model.placeNow(ids)).toBeNull()
        expect(await model.placeNow([])).toBeNull()
    })
})

describe('the Flashcard on screen', () => {
    // Found by review-session-elsewhere.property.test.ts on 2026-12-09: a Cloze on screen gave way at a
    // tick, when its sibling's skipped hour ran out and burying held it back again.
    it("stays when a sibling's skipped hour runs out and burying would hold it back", async () => {
        let now = Date.UTC(2026, 11, 4, 9)
        const { model } = await startModel(undefined, () => now)
        const session = model.session(WHOLE_GRAPH)
        session.skip()
        const first = session.current!
        expect(first.cloze).toBe(true)
        session.skip()
        const sibling = session.current!
        expect(sibling.cloze).toBe(true)
        expect(sibling.id).not.toBe(first.id)
        now += 61 * 60_000
        model.touch()
        expect(session.current?.id).toBe(sibling.id)
        session.close()
    })

    // Found by review-session-elsewhere.property.test.ts on 2026-12-09: an Undo of a Flashcard deleted
    // from the text showed another, and the undone one, written back, took that one's place.
    it('lets go of the Flashcard an Undo brought back once it has left the text, says so, and when it is written back it waits its turn', async () => {
        const backlinks = structuredClone(GARDEN)
        const { model } = await startModel(backlinks)
        const session = model.session(WHOLE_GRAPH)
        const answered = session.current!
        await session.answer(1)
        const kept = backlinks[0].references.shift()!
        await model.refresh()
        await session.undo()
        expect(session.notice).toBe('undone-gone')
        const next = session.current!
        expect(next.id).not.toBe(answered.id)
        backlinks[0].references.unshift(kept)
        await model.refresh()
        expect(model.has(answered.id)).toBe(true)
        expect(session.current?.id).toBe(next.id)
        session.close()
    })
})

describe("the person's other devices", () => {
    const NOW = Date.UTC(2026, 11, 4, 9)

    /** A model on one device of `devices`, over its own copy of the Garden page. */
    async function startOn(devices: ReturnType<typeof deviceRecords>, device: number, prefix: string, now = () => NOW) {
        const { context } = fakeContext(structuredClone(GARDEN), { api: devices.api(device) })
        let n = 0
        const model = new LiveFlashcardsModel(context, { now, newId: () => `${prefix}-${++n}` })
        started.push(model)
        await model.start()
        return model
    }

    // Found by the history model on 2026-12-09 (spec/flashcard-review-history, bugs/UndoBringsBackSwept.cfg):
    // an Undo on one device, after the history was deleted on another, brought back a deleted record.
    it('ends a Review open on one device when the history is deleted on another, says why, and starts again when asked', async () => {
        const devices = deviceRecords(2)
        const laptop = await startOn(devices, 0, 'laptop')
        devices.deliverAll()
        const phone = await startOn(devices, 1, 'phone')
        const session = laptop.session(WHOLE_GRAPH)
        await session.answer(3)
        devices.deliverAll()
        await session.answer(1)
        // The phone deletes, having heard of the first answer only.
        await phone.deleteHistory()
        devices.deliverAll()
        await vi.waitFor(() => expect(laptop.status).toBe('ready'))
        expect(laptop.generation).toBe(1)

        // The Review that was open saves and undoes nothing now.
        const held = JSON.stringify(devices.held(0, 'flashcards').keys().map((key) => [key, devices.held(0, 'flashcards').get(key)]))
        await session.undo()
        await session.answer(3)
        expect(JSON.stringify(devices.held(0, 'flashcards').keys().map((key) => [key, devices.held(0, 'flashcards').get(key)]))).toBe(held)
        session.close()

        // The Review the tab makes next says why the last one ended, and starts when asked.
        const next = laptop.session(WHOLE_GRAPH)
        expect(next.ended).toBe('deleted-elsewhere')
        expect(next.current).toBeNull()
        next.startAgain()
        expect(next.ended).toBeNull()
        expect(next.current).not.toBeNull()
        next.close()
        // Said once: a Review started later says nothing of it.
        expect(laptop.session(WHOLE_GRAPH).ended).toBeNull()
        // The device that deleted says nothing either: the person did it there.
        expect(phone.session(WHOLE_GRAPH).ended).toBeNull()
    })

    // Found by the history model on 2026-12-09 (bugs/SweepOnStaleText.cfg): a device whose copy of the
    // text was behind deleted the history of a Flashcard 30 days gone, though it had been written back.
    it('keeps the history of a Flashcard however long it has been gone from the text, and finds it again', async () => {
        let now = NOW
        const backlinks: DocumentBacklink[] = [{ name: 'Garden', kind: 'page', references: [bullet(1, [['What do [[Vegetables]] need each morning? [[Flashcard]]'], ['Water at the roots', '1']])] }]
        const { model, records } = await startModel(backlinks, () => now)
        const session = model.session(WHOLE_GRAPH)
        const id = session.current!.id
        await session.answer(3)
        session.close()
        const kept = records.collections.get('flashcards')?.get(`${id}:${model.writer}`)
        backlinks[0].references = []
        model.refresh()
        await vi.waitFor(() => expect(model.has(id)).toBe(false))
        // Two months on, the scan still does not find it: on another device it may be back already.
        now += 61 * 24 * 60 * 60_000
        model.refresh()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(records.collections.get('flashcards')?.get(`${id}:${model.writer}`)).toEqual(kept)
        expect(records.collections.get('anchors')?.has(id)).toBe(true)
        // Written back, it is found under its id, with its schedule.
        backlinks[0].references = [bullet(1, [['What do [[Vegetables]] need each morning? [[Flashcard]]'], ['Water at the roots', '1']])]
        model.refresh()
        await vi.waitFor(() => expect(model.has(id)).toBe(true))
        expect(model.card(id)!.due).not.toBeNull()
    })
})

describe('a bullet chosen with the button after its marker', () => {
    const flashcards = (records: ReturnType<typeof memoryRecords>) => JSON.stringify([...(records.collections.get('flashcards')?.entries() ?? [])])

    it('finds the Flashcards of a bullet by its document and line, while the line still reads as the Flashcard', async () => {
        const { model } = await startModel()
        const here = model.flashcardsAt('Garden', 1, '  - What do [[Vegetables]] need each morning? [[Flashcard]]')!
        expect(here).toMatchObject({ unfinished: false, words: 'What do Vegetables need each morning?', dueNow: true, nextDue: null, suspended: false })
        expect(here.ids).toHaveLength(1)
        // A document by any casing of its name; a Cloze bullet's Flashcards together.
        expect(model.flashcardsAt('garden', 3)!.ids).toHaveLength(2)
        // An edit the scan has not caught up with: the line holds other words now.
        expect(model.flashcardsAt('Garden', 1, '- Something else written here [[Flashcard]]')).toBeNull()
        expect(model.flashcardsAt('Garden', 2)).toBeNull()
    })

    it('says a bullet with nothing to ask is unfinished', async () => {
        const { model } = await startModel([{ name: 'Garden', kind: 'page', references: [bullet(0, [['Which bed gets the leeks? [[Flashcard]]']])] }])
        expect(model.flashcardsAt('Garden', 0)).toEqual({ ids: [], unfinished: true, words: 'Which bed gets the leeks?', dueNow: false, nextDue: null, suspended: false, suspendedIds: [] })
    })

    it('reviews a new Flashcard chosen, saving the answer, and shows it once', async () => {
        const { model, records } = await startModel()
        const { ids, words } = model.flashcardsAt('Garden', 1)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.preview).toBeNull()
        await session.answer(3)
        expect(records.collections.get('flashcards')?.size).toBe(1)
        // Good puts it in a ten-minute step, but a chosen bullet's Review shows each Flashcard once.
        expect(session.current).toBeNull()
        expect(session.remaining).toBe(0)
        session.close()
    })

    it('previews a Flashcard that is not due: no answer is saved, and Done goes on', async () => {
        let now = Date.UTC(2026, 11, 4, 9)
        const { model, records } = await startModel(undefined, () => now)
        const { ids, words } = model.flashcardsAt('Garden', 1)!
        const learn = model.session({ kind: 'chosen', ids, name: words })
        // Easy takes a new Flashcard straight to days away.
        await learn.answer(4)
        learn.close()
        now += 60_000
        model.touch()
        const saved = flashcards(records)
        const here = model.flashcardsAt('Garden', 1)!
        expect(here.dueNow).toBe(false)
        const session = model.session({ kind: 'chosen', ids, name: words })
        const card = session.current!
        expect(card.preview).toEqual({ kind: 'not-due', due: card.due })
        expect(here.nextDue).toBe(card.due)
        await session.answer(1)
        expect(flashcards(records)).toBe(saved)
        expect(session.current?.id).toBe(card.id)
        session.finishPreview()
        expect(session.current).toBeNull()
        expect(flashcards(records)).toBe(saved)
        session.close()
    })

    it('previews a suspended Flashcard, and keeps it on screen until Done', async () => {
        const { model } = await startModel()
        const review = model.session(model.conceptScope('Vegetables'))
        await review.suspend()
        review.close()
        const { ids, words, suspended } = model.flashcardsAt('Garden', 1)!
        expect(suspended).toBe(true)
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.preview).toEqual({ kind: 'suspended' })
        model.touch()
        expect(session.current?.preview).toEqual({ kind: 'suspended' })
        session.finishPreview()
        expect(session.current).toBeNull()
        session.close()
    })

    it("takes a Cloze bullet's Flashcards in turn, burying none, and an Undo brings one back", async () => {
        const { model } = await startModel()
        const { ids, words } = model.flashcardsAt('Garden', 3)!
        const session = model.session({ kind: 'chosen', ids, name: words })
        expect(session.current?.id).toBe(ids[0])
        expect(session.remaining).toBe(2)
        await session.answer(3)
        expect(session.current?.id).toBe(ids[1])
        await session.answer(3)
        expect(session.current).toBeNull()
        await session.undo()
        expect(session.current?.id).toBe(ids[1])
        session.close()
    })
})

describe("the side bar's concept", () => {
    it("narrows the lists, today's count and the week to the concept", async () => {
        const { model } = await startModel([
            {
                name: 'Garden',
                kind: 'page',
                references: [
                    bullet(0, [['What do [[Vegetables]] need? [[Flashcard]]'], ['Water', '1']]),
                    bullet(2, [['Which [[Herbs]] grow in shade? [[Flashcard]]'], ['Mint', '1']]),
                    bullet(4, [['Which [[Herbs]] bed gets the most sun? [[Flashcard]]']]),
                ],
            },
        ])
        const herbs = model.conceptScope('Herbs')
        const vegetables = model.conceptScope('Vegetables')
        expect(model.unfinished(herbs).map((row) => row.words)).toEqual(['Which Herbs bed gets the most sun?'])
        expect(model.unfinished(vegetables)).toEqual([])
        expect(model.counts(herbs)).toMatchObject({ total: 1, unfinished: 1 })

        const suspending = model.session(vegetables)
        await suspending.suspend()
        suspending.close()
        expect(model.suspended(vegetables)).toHaveLength(1)
        expect(model.suspended(herbs)).toEqual([])

        const reviewing = model.session(herbs)
        await reviewing.answer(3)
        reviewing.close()
        expect([model.reviewedToday(herbs), model.reviewedToday(vegetables), model.reviewedToday(WHOLE_GRAPH)]).toEqual([1, 0, 1])
        // The Herbs Flashcard waits in a step, which today's bar counts, and the Vegetables one is suspended.
        expect([model.upcoming(herbs)[0], model.upcoming(vegetables)[0]]).toEqual([1, 0])
        expect(model.counts(herbs)).toMatchObject({ learning: 0, later: 1 })
    })
})
