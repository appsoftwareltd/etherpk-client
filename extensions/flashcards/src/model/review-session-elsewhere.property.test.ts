/**
 * A Review while the world around it changes, as rules that hold after every step of any run: the
 * person's own actions, interleaved with edits to the text (a word changed, a question rewritten, a
 * move, an answer added or taken away, a Highlight added or taken away, a Block deleted or written
 * back, the document renamed), a second writer (another tab or device) answering, suspending and
 * undoing over its own copy of the records, its updates delivered in any order and at any time, the
 * Review History deleted here or there, a write refused once, and the clock running past midnight
 * and the end of a month. `review-session.property.test.ts` holds the rules of a Review over a fixed
 * text and one writer.
 *
 * - No answer, Suspend or Reset is saved under an id the scan did not find.
 * - Undo shows the Flashcard it took back, or the tab says why not (a newer change, a deletion, or
 *   the Flashcard gone from the text).
 * - The Flashcard on screen changes only on the person's action, a change of its own record from
 *   elsewhere, its id leaving the text, or a deletion of the history.
 * - A refused write changes nothing: the records and the log are as they were, and the tab says so.
 * - The count on the Activity Bar is the Review of the whole graph's queue, and the side bar's count,
 *   the done state and the queue agree for the scope.
 *
 * Fixed seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt further or replay a failure.
 */
import type { DocumentBacklink } from '@appsoftwareltd/etherpk-extension-api'
import { readFileSync, writeFileSync } from 'node:fs'

import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HISTORY_DELETED } from '../history/review-history'
import { LiveFlashcardsModel } from './flashcards-model'
import type { ReviewSession } from './model'
import { WHOLE_GRAPH, type ReviewScope } from './scope'
import { bullet, deviceRecords, fakeContext } from './testing'

function fuzz(runs = 300): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    // `FLASHCARDS_REPLAY` names a JSON file of one run's arguments, as `STEP_LOG` writes them, to run it first.
    const replay = process.env.FLASHCARDS_REPLAY
    return {
        numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs),
        seed: seed === undefined ? 20261209 : Number(seed),
        timeout: 10_000,
        ...(replay ? { examples: [JSON.parse(readFileSync(replay, 'utf8'))] } : {}),
    }
}

const MINUTE = 60_000
const TICK = 30_000

/** One Flashcard's Block as the test writes it: its line and its blocks, the first the question. */
interface Written {
    line: number
    blocks: string[][]
}

const QUESTIONS: Written[] = [
    { line: 1, blocks: [['What do [[Vegetables]] need each morning? [[Flashcard]]'], ['Water at the roots', '1']] },
    { line: 3, blocks: [['Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']] },
    { line: 5, blocks: [['Which [[Vegetables]] grow in shade? [[Flashcard]]'], ['Chard', '1']] },
    { line: 8, blocks: [['Which herbs come back every spring? [[Flashcard]]']] },
]

/** The text both writers read: a page of Flashcards, renamed now and then, and a journal day's. */
class Text {
    name = 'Garden'
    blocks: Written[] = structuredClone(QUESTIONS)
    readonly backlinks: DocumentBacklink[] = []
    constructor() {
        this.write()
    }
    /** The backlinks as the Client would give them now, into the array both contexts hold. */
    write(): void {
        this.backlinks.length = 0
        this.backlinks.push(
            { name: this.name, kind: 'page', references: this.blocks.map((block) => bullet(block.line, block.blocks)) },
            { name: '2026-12-04', kind: 'journal', references: [bullet(0, [['When are leeks lifted? [[Flashcard]]'], ['In winter', '1']])] },
        )
    }
}

type Edit = 'word' | 'rewrite' | 'move' | 'answer' | 'highlight' | 'delete' | 'restore'

type Step =
    | { kind: 'answer'; rating: 1 | 2 | 3 | 4 }
    | { kind: 'skip' | 'suspend' | 'reset' | 'undo' | 'early' }
    | { kind: 'wait'; ms: number }
    | { kind: 'monthEnd' }
    | { kind: 'edit'; edit: Edit; at: number; scanned: boolean }
    | { kind: 'rename' }
    | { kind: 'other'; act: 'answer' | 'again' | 'suspend' | 'undo' }
    | { kind: 'deliver'; all: boolean; pick: number }
    | { kind: 'refuse'; log: boolean }
    | { kind: 'delete'; here: boolean }

const stepArb: fc.Arbitrary<Step> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ kind: fc.constant('answer' as const), rating: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom('skip' as const, 'suspend' as const, 'reset' as const, 'early' as const) }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('undo' as const) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.constantFrom(MINUTE, 11 * MINUTE, 61 * MINUTE, 24 * 60 * MINUTE) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('monthEnd' as const) }) },
    {
        weight: 5,
        arbitrary: fc.record({
            kind: fc.constant('edit' as const),
            edit: fc.constantFrom<Edit>('word', 'rewrite', 'move', 'answer', 'highlight', 'delete', 'restore'),
            at: fc.nat(3),
            scanned: fc.boolean(),
        }),
    },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('rename' as const) }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('other' as const), act: fc.constantFrom('answer' as const, 'again' as const, 'suspend' as const, 'undo' as const) }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('deliver' as const), all: fc.boolean(), pick: fc.nat(50) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('refuse' as const), log: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('delete' as const), here: fc.boolean() }) },
)

/** A change to the text: each keeps the Flashcard (a word, a move) or does not (a rewrite), as matching decides. */
function edit(text: Text, kind: Edit, at: number): void {
    const block = text.blocks[at % Math.max(1, text.blocks.length)]
    if (kind === 'restore') {
        const missing = QUESTIONS.find((question) => !text.blocks.some((each) => each.blocks[0][0] === question.blocks[0][0]))
        if (missing) text.blocks.push({ ...structuredClone(missing), line: Math.max(0, ...text.blocks.map((each) => each.line)) + 2 })
    } else if (!block) {
        return
    } else if (kind === 'delete') {
        text.blocks.splice(text.blocks.indexOf(block), 1)
    } else if (kind === 'word') {
        const first = block.blocks[0][0]
        block.blocks[0][0] = first.includes(' today [[Flashcard]]') ? first.replace(' today [[Flashcard]]', ' [[Flashcard]]') : first.replace(' [[Flashcard]]', ' today [[Flashcard]]')
    } else if (kind === 'rewrite') {
        block.blocks[0][0] = `Which tools are kept in shed ${at}? [[Flashcard]]`
    } else if (kind === 'move') {
        // Lines added above it, as a move within the document.
        block.line += 2
    } else if (kind === 'answer') {
        block.blocks = block.blocks.length > 1 ? [block.blocks[0]] : [block.blocks[0], ['Kept in the shed', '1']]
    } else {
        const first = block.blocks[0][0]
        block.blocks[0][0] = first.includes('==') ? first.replace(/==/g, '') : first.replace(/^(\S+ \S+)/, '$1 ==now==')
    }
    text.blocks.sort((a, b) => a.line - b.line)
    text.write()
}

let started: LiveFlashcardsModel[] = []
beforeEach(() => {
    // The models' 30-second clock runs when a test moves it on; everything else keeps real timers.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
    for (const model of started) model.stop()
    started = []
    vi.useRealTimers()
})

const SCOPES: ReviewScope[] = [WHOLE_GRAPH, { kind: 'concept', key: 'vegetables', name: 'Vegetables' }]

describe('a Review while the text, another writer and the clock change around it', () => {
    it('keeps every rule after every step of any run', async () => {
        const reached = { savedAfterEdit: 0, undoGone: 0, otherChangedShown: 0, refused: 0, deletedElsewhere: 0, monthEnds: 0, moved: 0 }
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...SCOPES), fc.array(stepArb, { minLength: 1, maxLength: 35 }), async (scope, steps) => {
                // `STEP_LOG` names a file each run writes its arguments to first, to find a run that never ends.
                if (process.env.STEP_LOG) writeFileSync(process.env.STEP_LOG, JSON.stringify([scope, steps]))
                let now = new Date(2026, 11, 4, 9).getTime()
                const text = new Text()
                const devices = deviceRecords(2)
                const here = fakeContext(text.backlinks, { api: devices.api(0) })
                const there = fakeContext(text.backlinks, { api: devices.api(1) })
                let n = 0
                const model = new LiveFlashcardsModel(here.context, { now: () => now, newId: () => `here-${++n}` })
                const other = new LiveFlashcardsModel(there.context, { now: () => now, newId: () => `there-${++n}` })
                started.push(model, other)
                await model.start()
                devices.deliverAll()
                await other.start()
                devices.deliverAll()
                let session: ReviewSession = model.session(scope)
                let otherSession: ReviewSession = other.session(WHOLE_GRAPH)
                let generation = model.generation
                let otherGeneration = other.generation
                let edited = false

                /** Everything this device holds of the history, to compare before and after a step. */
                const held = () =>
                    JSON.stringify(
                        [...devices.groups.keys()]
                            .filter((name) => name !== 'anchors')
                            .sort()
                            .map((name) => [name, devices.held(0, name).keys().sort().map((key) => [key, devices.held(0, name).get(key)])]),
                    )
                const recordOf = (id: string) => JSON.stringify(devices.held(0, 'flashcards').keys().filter((key) => key.startsWith(`${id}:`)).sort().map((key) => devices.held(0, 'flashcards').get(key)))

                /** Once the model's generation moves on, the tab makes a new Review, and a new one that says why the last ended is started. */
                const followGeneration = () => {
                    if (model.status !== 'ready' || model.generation === generation) return
                    generation = model.generation
                    session.close()
                    session = model.session(scope)
                    if (session.ended !== null) {
                        reached.deletedElsewhere += 1
                        expect(session.current, 'nothing is shown while the tab says why the last Review ended').toBeNull()
                        session.startAgain()
                    }
                }

                const check = (after: string) => {
                    // The badge, the side bar's count, the done state and the queue agree.
                    for (const each of [WHOLE_GRAPH, scope]) {
                        const queue = model.queue(each)
                        const counts = model.counts(each)
                        expect(counts.due + counts.new + counts.learning, `${after}: the side bar counts the queue of ${each.kind}`).toBe(queue.entries.length)
                        expect(counts.later, `${after}: the steps later today`).toBe(queue.waiting.length)
                        expect(model.upcoming(each)[0], `${after}: today's bar`).toBe(queue.entries.length + queue.waiting.length)
                    }
                    expect(model.waiting, `${after}: the badge`).toBe(model.queue(WHOLE_GRAPH).entries.length)
                    if (model.status !== 'ready') return
                    const current = session.current
                    if (current) expect(model.has(current.id), `${after}: shows ${current.id}, which the scan found`).toBe(true)
                    else expect(model.counts(scope).due + model.counts(scope).new + model.counts(scope).learning, `${after}: the done state while the side bar counts some waiting`).toBe(0)
                }

                check('the start')
                for (const step of steps) {
                    const before = held()
                    const recordsBefore = new Map(devices.held(0, 'flashcards').keys().map((key) => [key, JSON.stringify(devices.held(0, 'flashcards').get(key))]))
                    const shown = model.status === 'ready' ? session.current : null
                    const shownRecord = shown ? recordOf(shown.id) : null
                    const undoable = session.undoable
                    const failureBefore = session.failure
                    let person = false
                    switch (step.kind) {
                        case 'answer':
                        case 'skip':
                        case 'suspend':
                        case 'reset': {
                            person = true
                            const card = session.current
                            if (step.kind === 'answer') await session.answer(step.rating)
                            else if (step.kind === 'skip') session.skip()
                            else await session[step.kind]()
                            if (!card || step.kind === 'skip') break
                            // What this device wrote, by key: only ever under an id the scan found.
                            const records = devices.held(0, 'flashcards')
                            const written = records.keys().filter((key) => key.endsWith(`:${model.writer}`) && recordsBefore.get(key) !== JSON.stringify(records.get(key)))
                            for (const key of written) {
                                const id = key.slice(0, -(model.writer.length + 1))
                                expect(id, `${step.kind}: saved under the Flashcard shown`).toBe(card.id)
                                expect(model.has(id), `${step.kind}: saved under ${id}, which the scan found`).toBe(true)
                                if (edited) reached.savedAfterEdit += 1
                            }
                            break
                        }
                        case 'undo': {
                            person = true
                            await session.undo()
                            if (session.undoable < undoable) {
                                // Undo shows the Flashcard it took back, or says why it does not.
                                const current = session.current
                                const said = session.failure !== null || session.notice === 'undone-gone'
                                if (session.notice === 'undone-gone') reached.undoGone += 1
                                expect(current !== null || said, 'after an Undo, a Flashcard is shown or the tab says why').toBe(true)
                            }
                            break
                        }
                        case 'early':
                            person = true
                            session.reviewEarly()
                            break
                        case 'wait':
                            now += step.ms
                            await vi.advanceTimersByTimeAsync(TICK)
                            break
                        case 'monthEnd': {
                            const end = new Date(2026, 11, 31, 23, 59, 30).getTime()
                            if (now < end) {
                                now = end
                                reached.monthEnds += 1
                            }
                            await vi.advanceTimersByTimeAsync(TICK)
                            break
                        }
                        case 'edit': {
                            edit(text, step.edit, step.at)
                            edited = true
                            if (step.edit === 'move') reached.moved += 1
                            // A scan not waited for lands during the next step, as one does 400 ms after an edit.
                            const scans = Promise.all([model.refresh(), other.refresh()])
                            if (step.scanned) await scans
                            break
                        }
                        case 'rename': {
                            const from = text.name
                            text.name = from === 'Garden' ? 'Allotment' : 'Garden'
                            text.write()
                            here.renamed(from, text.name)
                            there.renamed(from, text.name)
                            await Promise.all([model.refresh(), other.refresh()])
                            break
                        }
                        case 'other': {
                            const card = otherSession.current
                            if (step.act === 'undo') await otherSession.undo()
                            else if (step.act === 'suspend') await otherSession.suspend()
                            else if (card && !card.preview) await otherSession.answer(step.act === 'again' ? 1 : 3)
                            break
                        }
                        case 'deliver': {
                            const left = devices.undelivered()
                            if (left.length === 0) break
                            if (step.all) devices.deliverAll()
                            else devices.deliver(left[step.pick % left.length])
                            // What arrived may start a scan (a deletion's mark): let it land.
                            await Promise.resolve()
                            break
                        }
                        case 'refuse':
                            // The next write here, or the next to a month's Review log: a Review whose entry is refused takes its record back.
                            devices.refuseNext(0, step.log ? 'reviews-' : '')
                            break
                        case 'delete':
                            // A refused deletion is the side bar's to report; the model finds the Flashcards again either way.
                            if (step.here) await model.deleteHistory().catch(() => {})
                            else {
                                await other.deleteHistory()
                                devices.deliverAll()
                            }
                            await vi.waitFor(() => expect(model.status).toBe('ready'))
                            break
                    }
                    // The other writer's Review follows its own generation, as its tab would.
                    if (other.status === 'ready' && other.generation !== otherGeneration) {
                        otherGeneration = other.generation
                        otherSession.close()
                        otherSession = other.session(WHOLE_GRAPH)
                        otherSession.startAgain()
                    }

                    const label = `after ${step.kind}${'rating' in step ? ` ${step.rating}` : ''}${'edit' in step ? ` ${step.edit}` : ''}${'act' in step ? ` ${step.act}` : ''}`
                    // A refused write changes nothing, and the tab says so.
                    if (session.failure !== null && session.failure !== failureBefore && /could not be (saved|undone)/.test(session.failure)) {
                        reached.refused += 1
                        expect(held(), `${label}: a refused write changed the history`).toBe(before)
                    }
                    const generationMoved = model.generation !== generation
                    followGeneration()
                    // The Flashcard on screen stays unless the person acted, its own record changed elsewhere,
                    // it left the text, or the history was deleted.
                    if (!person && !generationMoved && shown && model.status === 'ready') {
                        const current = session.current
                        if (current?.id !== shown.id) {
                            const recordChanged = recordOf(shown.id) !== shownRecord
                            if (recordChanged) reached.otherChangedShown += 1
                            expect(recordChanged || !model.has(shown.id), `${label}: ${shown.id} gave way to ${current?.id ?? 'nothing'}`).toBe(true)
                        }
                    }
                    check(label)
                }
                session.close()
                otherSession.close()
                // Each run's models stop with it: a clock left running would tick in every later run.
                model.stop()
                other.stop()
                // The deletion mark is never mistaken for a record.
                expect(model.counts(WHOLE_GRAPH).total).toBeGreaterThanOrEqual(0)
                expect(devices.held(0, 'flashcards').keys().filter((key) => key !== HISTORY_DELETED).every((key) => key.includes(':'))).toBe(true)
            }),
            fuzz(),
        )
        // The runs reached what the rules are about.
        for (const [what, count] of Object.entries(reached)) expect(count, what).toBeGreaterThan(0)
    }, 900_000)
})
