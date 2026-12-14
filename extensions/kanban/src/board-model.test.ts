import { describe, expect, it } from 'vitest'


import {
    type BoardFilterChoice,
    boardFilterNarrows,
    readConcept,
    boardFilterOf,
    EVERY_TASK,
    BOARD_LANES,
    BOARD_SECTIONS,
    type BoardCard,
    type BoardLane,
    type BoardSnapshot,
    countOnlyLanes,
    drawnLane,
    laneAfter,
    boardDocuments,
    boardFilterCountText,
    laneCountText,
    nextLaneWithTasks,
    type PendingMove,
    sectionAfter,
    taskDetailCard,
    toCard,
    unsettledMoves,
    withPendingMoves,
} from './board-model'

// The moves a [[Kanban Board]] shows before the index has caught up with them (ADR 0113): a
// dropped card lands at once and holds its new place until the index agrees, or gives way to
// the index after a while so a move the index never confirms cannot stand for ever.

function card(label: string, document = 'Acme', line = 0, due: string | null = null, freeTags: string[] = []): BoardCard {
    const freeTag = freeTags[0]?.toLowerCase() ?? null
    return { key: `${document}:${line}`, document, line, text: label, label, due, dueState: due === null ? null : 'upcoming', scheduled: null, parent: null, inConcept: null, subtasks: { done: 0, total: 0 }, freeTags, freeTag }
}

/**
 * A board holding `cards` by (status, priority), every other section empty. The lanes in
 * `countedOnly` hold counts but no cards, as a collapsed lane does.
 */
function board(cells: Array<[string, number | null, BoardCard[]]>, countedOnly: Record<string, number> = {}): BoardSnapshot {
    return {
        concept: 'Acme',
        today: '2026-09-29',
        lanes: BOARD_LANES.map((lane) => {
            const loaded = !(lane.status in countedOnly)
            const sections = BOARD_SECTIONS.map((section) => {
                const cards = loaded ? (cells.find(([status, priority]) => status === lane.status && priority === section.priority)?.[2] ?? []) : []
                const total = loaded ? cards.length : section.priority === null ? countedOnly[lane.status] : 0
                return { ...section, cards, total, hasMore: false }
            })
            const total = sections.reduce((n, s) => n + s.total, 0)
            return { ...lane, loaded, sections, total, filter: null, unfiltered: total }
        }),
    }
}

function labelsAt(snapshot: BoardSnapshot, status: string, priority: number | null): string[] {
    const section = snapshot.lanes.find((l) => l.status === status)?.sections.find((s) => s.priority === priority)
    return section?.cards.map((c) => c.label) ?? []
}

function totalAt(snapshot: BoardSnapshot, status: string, priority: number | null): number {
    return snapshot.lanes.find((l) => l.status === status)?.sections.find((s) => s.priority === priority)?.total ?? -1
}

const move = (moved: BoardCard, status: PendingMove['to']['status'], priority: PendingMove['to']['priority'], writtenAt: number | null = null): PendingMove => ({
    card: moved,
    to: { status, priority },
    writtenAt,
})

describe('withPendingMoves', () => {
    it('takes the card out of its section and puts it in the one it was dropped on', () => {
        const quote = card('Send the quote', 'Acme', 1)
        const shown = withPendingMoves(board([['open', 1, [quote, card('Other', 'Acme', 2)]]]), [move(quote, 'doing', 2)])
        expect(labelsAt(shown, 'open', 1)).toEqual(['Other'])
        expect(labelsAt(shown, 'doing', 2)).toEqual(['Send the quote'])
    })

    it('keeps the counts of both sections and both lanes true to what is shown', () => {
        const quote = card('Send the quote')
        const shown = withPendingMoves(board([['open', 1, [quote]]]), [move(quote, 'doing', 1)])
        expect(totalAt(shown, 'open', 1)).toBe(0)
        expect(totalAt(shown, 'doing', 1)).toBe(1)
        expect(shown.lanes.map((l) => l.total)).toEqual([0, 1, 0, 0, 0, 0])
    })

    it('takes an archived card off the board, since Archived has no lane', () => {
        const quote = card('Send the quote')
        const shown = withPendingMoves(board([['done', 1, [quote, card('Other', 'Acme', 2)]]]), [move(quote, 'archived', 1)])
        expect(labelsAt(shown, 'done', 1)).toEqual(['Other'])
        expect(shown.lanes.map((l) => l.total)).toEqual([0, 0, 0, 0, 1, 0])
    })

    it('slots the card where the derived order puts it: due date, then document name, then line', () => {
        const quote = card('Send the quote', 'Beta', 4, '2026-10-02')
        const target: Array<[string, number | null, BoardCard[]]> = [
            ['doing', null, [card('Earlier', 'Zulu', 0, '2026-10-01'), card('Same day, earlier name', 'Alpha', 9, '2026-10-02'), card('Undated', 'Alpha', 0)]],
            ['open', null, [quote]],
        ]
        const shown = withPendingMoves(board(target), [move(quote, 'doing', null)])
        expect(labelsAt(shown, 'doing', null)).toEqual(['Earlier', 'Same day, earlier name', 'Send the quote', 'Undated'])
    })

    it('slots the card by its first Free Tag before anything else, untagged cards last', () => {
        const fence = card('Mend the fence', 'Garden', 3, null, ['paint', 'bug'])
        const target: Array<[string, number | null, BoardCard[]]> = [
            ['doing', null, [card('Fix the gate', 'Shed', 0, '2026-10-01', ['bug']), card('Sweep the path', 'Shed', 1, null, ['Paint']), card('Dig the bed', 'Garden', 0, '2026-09-01')]],
            ['open', null, [fence]],
        ]
        const shown = withPendingMoves(board(target), [move(fence, 'doing', null)])
        expect(labelsAt(shown, 'doing', null)).toEqual(['Fix the gate', 'Mend the fence', 'Sweep the path', 'Dig the bed'])
    })

    it('counts a card dropped on a collapsed lane without drawing it there, since that lane holds no cards', () => {
        const quote = card('Send the quote')
        const shown = withPendingMoves(board([['open', null, [quote]]], { done: 40 }), [move(quote, 'done', null)])
        expect(labelsAt(shown, 'open', null)).toEqual([])
        expect(labelsAt(shown, 'done', null)).toEqual([])
        expect(shown.lanes.find((l) => l.status === 'done')?.total).toBe(41)
    })

    it("keeps every card's key its own when lines above the moved card have shifted since it moved", () => {
        // Moved from Test to Doing at line 7; then a line was written above it, and the index, not yet
        // showing the move, has it at line 8 and another task at line 7.
        const peas = card('pick the peas', 'Garden', 7)
        const read = board([
            ['waiting', null, [card('wait for the seeds', 'Garden', 7)]],
            ['test', null, [card('pick the peas', 'Garden', 8)]],
        ])
        const shown = withPendingMoves(read, [move(peas, 'doing', null, 1000)])
        const keys = shown.lanes.flatMap((l) => l.sections.flatMap((s) => s.cards.map((c) => c.key)))
        expect(new Set(keys).size).toBe(keys.length)
        expect(labelsAt(shown, 'doing', null)).toEqual(['pick the peas'])
        // The moved card takes the key the index gives its task now.
        expect(shown.lanes.find((l) => l.status === 'doing')?.sections.at(-1)?.cards[0].key).toBe('Garden:8')
    })

    it("gives a moved card a key of its own when the read does not show its task and another card has its old key", () => {
        const peas = card('pick the peas', 'Garden', 7)
        const read = board([['waiting', null, [card('wait for the seeds', 'Garden', 7)]]])
        const shown = withPendingMoves(read, [move(peas, 'doing', null, 1000)])
        const keys = shown.lanes.flatMap((l) => l.sections.flatMap((s) => s.cards.map((c) => c.key)))
        expect(new Set(keys).size).toBe(keys.length)
        expect(labelsAt(shown, 'doing', null)).toEqual(['pick the peas'])
    })

    it('changes nothing for a move the index already shows', () => {
        const quote = card('Send the quote')
        const snapshot = board([['doing', 2, [quote]]])
        const shown = withPendingMoves(snapshot, [move(quote, 'doing', 2)])
        expect(labelsAt(shown, 'doing', 2)).toEqual(['Send the quote'])
        expect(totalAt(shown, 'doing', 2)).toBe(1)
    })
})

describe('boardDocuments', () => {
    it('names the document of each card on the board', () => {
        const read = board([
            ['open', 1, [card('water the beans', 'Garden', 1), card('wipe the shelves', 'Kitchen', 0)]],
            ['doing', null, [card('weed the path', 'Garden', 4)]],
        ])
        expect(boardDocuments(read)).toEqual(['Garden', 'Kitchen', 'Garden'])
    })
})

describe('toCard', () => {
    const hit = (text: string, around: Partial<Parameters<typeof toCard>[0]> = {}) =>
        ({ concept: 'Shed', line: 2, text, due: null, scheduled: null, parentTask: '#bug Paint the shed #P1', ancestorConcept: null, subtasks: { done: 0, total: 0 }, ...around }) as Parameters<typeof toCard>[0]

    it('shows the words without the tag run or the Free Tags, and lists the Free Tags as written', () => {
        const shown = toCard(hit('#bug #P1 Fix the gate #needs-oil'), '2026-11-02')
        expect(shown.label).toBe('Fix the gate')
        expect(shown.freeTags).toEqual(['bug', 'needs-oil'])
        expect(shown.freeTag).toBe('bug')
        // The parent's label is read as any task's: a Task Tag written after its words is a tag, not a word.
        expect(shown.parent).toBe('Paint the shed')
    })

    it('shows a task that is only Free Tags as its tags, with no pills', () => {
        const shown = toCard(hit('#P1 #bug'), '2026-11-02')
        expect(shown.label).toBe('#bug')
        expect(shown.freeTags).toEqual([])
        // It still sorts with the other tasks tagged bug, as the index orders it.
        expect(shown.freeTag).toBe('bug')
    })

    it('names the concept the task sits in, and the parent task instead when it has one: never both (ADR 0174)', () => {
        expect(toCard(hit('Fix the gate', { parentTask: null, ancestorConcept: 'Acme' }), '2026-11-02')).toMatchObject({ parent: null, inConcept: 'Acme' })
        expect(toCard(hit('Fix the gate', { ancestorConcept: 'Acme' }), '2026-11-02')).toMatchObject({ parent: 'Paint the shed', inConcept: null })
    })

    it('carries the scheduled date, which a card shows beside its due date', () => {
        expect(toCard(hit('#S-2026-12-01 Fix the gate', { scheduled: '2026-12-01' }), '2026-11-02').scheduled).toBe('2026-12-01')
        expect(toCard(hit('Fix the gate'), '2026-11-02').scheduled).toBeNull()
    })

    it('carries the count of the subtasks it stands for', () => {
        expect(toCard(hit('Fix the gate', { subtasks: { done: 1, total: 3 } }), '2026-11-02').subtasks).toEqual({ done: 1, total: 3 })
    })
})

describe('unsettledMoves', () => {
    const HOLD_MS = 5000

    it('keeps a move whose write is still under way', () => {
        const quote = card('Send the quote')
        const pending = [move(quote, 'doing', 1, null)]
        expect(unsettledMoves(board([['open', 1, [quote]]]), pending, 10_000, HOLD_MS)).toEqual(pending)
    })

    it('lets go of a move once the index shows the card where it was dropped, whatever its line now', () => {
        const quote = card('Send the quote', 'Acme', 1)
        const moved = { ...card('Send the quote', 'Acme', 3), text: '#D Send the quote' }
        expect(unsettledMoves(board([['doing', 1, [moved]]]), [move(quote, 'doing', 1, 1000)], 1200, HOLD_MS)).toEqual([])
    })

    it('lets go of a move onto a collapsed lane once the card has left every section the board shows', () => {
        const quote = card('Send the quote')
        const pending = [move(quote, 'done', null, 1000)]
        // Still in Open: the index has not caught up.
        expect(unsettledMoves(board([['open', null, [quote]]], { done: 40 }), pending, 1200, HOLD_MS)).toEqual(pending)
        // Gone from Open, and Done shows no cards to find it in: the index has it.
        expect(unsettledMoves(board([], { done: 41 }), pending, 1200, HOLD_MS)).toEqual([])
    })

    it('lets go of an archive once the card has left the board', () => {
        const quote = card('Send the quote')
        const pending = [move(quote, 'archived', null, 1000)]
        expect(unsettledMoves(board([['done', null, [quote]]]), pending, 1200, HOLD_MS)).toEqual(pending)
        expect(unsettledMoves(board([]), pending, 1200, HOLD_MS)).toEqual([])
    })

    it('holds a written move while the index has not caught up, then gives way to it', () => {
        const quote = card('Send the quote')
        const pending = [move(quote, 'doing', 1, 1000)]
        const stale = board([['open', 1, [quote]]])
        expect(unsettledMoves(stale, pending, 1000 + HOLD_MS - 1, HOLD_MS)).toEqual(pending)
        expect(unsettledMoves(stale, pending, 1000 + HOLD_MS, HOLD_MS)).toEqual([])
    })
})

describe('moving by one lane or one section', () => {
    it('steps through the lanes in board order, stopping at either end', () => {
        expect(laneAfter('open', 1)).toBe('doing')
        expect(laneAfter('waiting', -1)).toBe('doing')
        expect(laneAfter('open', -1)).toBeUndefined()
        expect(laneAfter('cancelled', 1)).toBeUndefined()
    })

    it('steps through the priorities, with No priority (null) below P3', () => {
        expect(sectionAfter(1, 1)).toBe(2)
        expect(sectionAfter(3, 1)).toBeNull()
        expect(sectionAfter(null, -1)).toBe(3)
        // Nothing above P1 or below No priority.
        expect(sectionAfter(1, -1)).toBeUndefined()
        expect(sectionAfter(null, 1)).toBeUndefined()
    })
})

// The card a Task Detail shows, on each read of the board. The index lags the Task Detail's editor,
// and the words and line it knows a task by are both things the Task Detail is there to change.
describe('taskDetailCard', () => {
    const last = { document: 'Acme', line: 3, label: 'Send the quote' }

    it('finds the task by what its line says now, once the index has read the edit', () => {
        const edited = card('Send the quote today', 'Acme', 3)
        const snapshot = board([['open', 1, [card('Call Sam', 'Acme', 1), edited]]])
        expect(taskDetailCard(snapshot, last, { line: 3, text: '  - [ ] #P1 Send the quote today' })).toBe(edited)
    })

    it('finds a Mind Map’s task, whose card leaves out the written id its line ends with', () => {
        // The index reads a Mind Map's bullets without their written ids, and the editor's line keeps them.
        const edited = card('Sharpen the spade today', 'Acme', 3)
        const snapshot = board([['open', 1, [card('Call Sam', 'Acme', 1), edited]]])
        expect(taskDetailCard(snapshot, last, { line: 3, text: '  - [ ] #P1 Sharpen the spade today ^k3j9a ^w9x3f' })).toBe(edited)
    })

    it('finds a task that ends with the same letters on a page that is no Mind Map, whose card keeps them', () => {
        const edited = card('Sharpen the spade today ^w9x3f', 'Acme', 3)
        const snapshot = board([['open', 1, [card('Call Sam', 'Acme', 1), edited]]])
        expect(taskDetailCard(snapshot, last, { line: 3, text: '- [ ] Sharpen the spade today ^w9x3f' })).toBe(edited)
    })

    it('keeps the card it last found while the index has yet to read the edit', () => {
        const before = card('Send the quote', 'Acme', 3)
        const snapshot = board([['open', 1, [before]]])
        expect(taskDetailCard(snapshot, last, { line: 3, text: '- [ ] #P1 Send the quote tod' })).toBe(before)
    })

    it('follows the task to another line, taking the one nearest the editor’s line when the words repeat', () => {
        const far = card('Send the quote', 'Acme', 1)
        const near = card('Send the quote', 'Acme', 9)
        const snapshot = board([['open', 1, [far, near]]])
        expect(taskDetailCard(snapshot, last, { line: 8, text: '- [ ] Send the quote' })).toBe(near)
    })

    it('matches the document whatever its case, and never a card in another document', () => {
        const elsewhere = card('Send the quote today', 'Beta', 3)
        const here = card('Send the quote today', 'acme', 5)
        const snapshot = board([['open', 1, [elsewhere, here]]])
        expect(taskDetailCard(snapshot, last, { line: 5, text: '- [ ] Send the quote today' })).toBe(here)
    })

    it('falls back to the words it last had when its line is no longer a task, or it has none', () => {
        const moved = card('Send the quote', 'Acme', 6)
        const snapshot = board([['open', 1, [moved]]])
        expect(taskDetailCard(snapshot, last, { line: 3, text: 'some prose' })).toBe(moved)
        expect(taskDetailCard(snapshot, last, null)).toBe(moved)
    })

    it('finds nothing when the task is not on the board', () => {
        expect(taskDetailCard(board([['open', 1, [card('Call Sam', 'Acme', 1)]]]), last, { line: 3, text: '- [ ] Send the quote' })).toBeNull()
    })
})

describe('a move into a lane with a title filter', () => {
    const filtered = (snapshot: BoardSnapshot, status: string, typed: string, unfiltered: number): BoardSnapshot => ({
        ...snapshot,
        lanes: snapshot.lanes.map((lane) => (lane.status === status ? { ...lane, filter: boardFilterOf({ ...EVERY_TASK, text: typed }, '2026-09-29'), unfiltered } : lane)),
    })
    const quote = card('Send the quote')
    const before = filtered(board([['open', 1, [quote]]]), 'doing', 'quote', 3)

    it('draws a card that matches and counts it in the lane', () => {
        const shown = withPendingMoves(before, [move(quote, 'doing', 1, null)])
        expect(labelsAt(shown, 'doing', 1)).toEqual(['Send the quote'])
        expect(shown.lanes[1]).toMatchObject({ total: 1, unfiltered: 4 })
        expect(shown.lanes[0]).toMatchObject({ total: 0, unfiltered: 0 })
    })

    it('keeps a card that does not match off the lane, and counts it only in the whole lane', () => {
        const shown = withPendingMoves(filtered(before, 'doing', 'invoice', 3), [move(quote, 'doing', 1, null)])
        expect(labelsAt(shown, 'doing', 1)).toEqual([])
        expect(shown.lanes[1]).toMatchObject({ total: 0, unfiltered: 4 })
    })

    it('reads a tag in the filter against the tags on the card', () => {
        const tagged = card('Send the quote #bug')
        const shown = withPendingMoves(filtered(before, 'doing', '#bug', 3), [move(tagged, 'doing', 1, null)])
        expect(shown.lanes[1]).toMatchObject({ total: 1, unfiltered: 4 })
        const hidden = withPendingMoves(filtered(before, 'doing', '#urgent', 3), [move(tagged, 'doing', 1, null)])
        expect(hidden.lanes[1]).toMatchObject({ total: 0, unfiltered: 4 })
    })

    it('lets go of a move once the card has left the board, when the target lane hides it', () => {
        const target = filtered(board([]), 'doing', 'invoice', 4)
        const pending = [{ ...move(quote, 'doing', 1, null), writtenAt: 9_000 }]
        expect(unsettledMoves(target, pending, 10_000, 5000)).toEqual([])
        const stillThere = filtered(board([['open', 1, [quote]]]), 'doing', 'invoice', 4)
        expect(unsettledMoves(stillThere, pending, 10_000, 5000)).toEqual(pending)
    })
})

describe('a move into a lane under the priority and due filters', () => {
    const narrowed = (snapshot: BoardSnapshot, choice: Partial<BoardFilterChoice>): BoardSnapshot => ({
        ...snapshot,
        lanes: snapshot.lanes.map((lane) => (lane.status === 'doing' ? { ...lane, filter: boardFilterOf({ ...EVERY_TASK, ...choice }, '2026-09-29'), unfiltered: 3 } : lane)),
    })
    const soon = card('Send the quote', 'Acme', 0, '2026-09-30')
    const undated = card('Call Sam', 'Acme', 1)
    const before = board([['open', 1, [soon, undated]]])

    it('draws a card dropped into a priority the filter shows, and keeps one dropped into another off the lane', () => {
        const p1 = narrowed(before, { priorities: [1] })
        expect(labelsAt(withPendingMoves(p1, [move(soon, 'doing', 1, null)]), 'doing', 1)).toEqual(['Send the quote'])
        const p2 = withPendingMoves(p1, [move(soon, 'doing', 2, null)])
        expect(labelsAt(p2, 'doing', 2)).toEqual([])
        expect(p2.lanes[1]).toMatchObject({ total: 0, unfiltered: 4 })
    })

    it('reads the card’s due date against the due filter, an undated card passing only Any date and No due date', () => {
        const next7 = narrowed(before, { due: 'next7' })
        expect(labelsAt(withPendingMoves(next7, [move(soon, 'doing', 1, null)]), 'doing', 1)).toEqual(['Send the quote'])
        expect(labelsAt(withPendingMoves(next7, [move(undated, 'doing', 1, null)]), 'doing', 1)).toEqual([])
        const none = narrowed(before, { due: 'none' })
        expect(labelsAt(withPendingMoves(none, [move(undated, 'doing', 1, null)]), 'doing', 1)).toEqual(['Call Sam'])
        expect(labelsAt(withPendingMoves(none, [move(soon, 'doing', 1, null)]), 'doing', 1)).toEqual([])
    })
})

describe('a move held on the Graph Kanban under a concept', () => {
    // The Graph Kanban narrowed to a concept, its Doing lane read through it.
    const narrowed = (snapshot: BoardSnapshot, concept: string): BoardSnapshot => ({
        ...snapshot,
        concept: null,
        lanes: snapshot.lanes.map((lane) => ({ ...lane, filter: boardFilterOf({ ...EVERY_TASK, concept }, '2026-09-29') })),
    })
    const quote = card('Send the quote', 'Kitchen', 1)
    const before = board([['open', null, [quote]]])
    const held = (answersTo: string | null): PendingMove => ({ ...move(quote, 'doing', null), answersTo })

    it('draws the card in its new lane when it was moved on a board answering to the same concept', () => {
        expect(labelsAt(withPendingMoves(narrowed(before, 'Acme'), [held('acme')]), 'doing', null)).toEqual(['Send the quote'])
    })

    it('keeps the card off a board narrowed to a concept chosen after the move, which it may not answer to', () => {
        // Moved on the whole Graph Kanban, or under another concept, then the concept box changed before the index caught up.
        for (const answersTo of [null, 'Garden']) {
            const shown = withPendingMoves(narrowed(before, 'Acme'), [held(answersTo)])
            expect(labelsAt(shown, 'doing', null)).toEqual([])
            expect(labelsAt(shown, 'open', null)).toEqual([])
        }
    })

    it('records the concept the cards on screen were read through, not the one chosen since', () => {
        // The concept box changed, and the read through it has not landed: the cards are still the whole graph's.
        expect(readConcept({ ...before, concept: null })).toBeNull()
        expect(readConcept(narrowed(before, 'Acme'))).toBe('Acme')
        // A concept's own board answers to its concept, filter or none.
        expect(readConcept(before)).toBe('Acme')
    })

    it('draws it on the whole Graph Kanban whatever it was moved under', () => {
        expect(labelsAt(withPendingMoves({ ...before, concept: null }, [held('Garden')]), 'doing', null)).toEqual(['Send the quote'])
    })
})

describe('the Board Filter as searched for', () => {
    it('is null while it hides nothing: no words, no priority chosen or every one, and Any date', () => {
        expect(boardFilterOf(EVERY_TASK, '2026-09-29')).toBeNull()
        expect(boardFilterOf({ text: '  ', priorities: [1, 2, 3, null], due: 'any', concept: null }, '2026-09-29')).toBeNull()
        expect(boardFilterOf({ ...EVERY_TASK, concept: '  ' }, '2026-09-29')).toBeNull()
    })

    it('holds each part that narrows, and leaves the others open', () => {
        expect(boardFilterOf({ ...EVERY_TASK, priorities: [1, null] }, '2026-09-29')).toEqual({ text: null, priorities: [1, null], due: 'any', concept: null, today: '2026-09-29' })
        expect(boardFilterOf({ ...EVERY_TASK, due: 'overdue' }, '2026-09-29')).toEqual({ text: null, priorities: null, due: 'overdue', concept: null, today: '2026-09-29' })
        expect(boardFilterOf({ ...EVERY_TASK, concept: 'Garden' }, '2026-09-29')).toEqual({ text: null, priorities: null, due: 'any', concept: 'Garden', today: '2026-09-29' })
    })

    it('says whether the board is narrowed, for the count beside the filter', () => {
        expect(boardFilterNarrows(EVERY_TASK)).toBe(false)
        expect(boardFilterNarrows({ ...EVERY_TASK, priorities: [2] })).toBe(true)
        expect(boardFilterNarrows({ ...EVERY_TASK, due: 'today' })).toBe(true)
        expect(boardFilterNarrows({ ...EVERY_TASK, text: '#bug' })).toBe(true)
        expect(boardFilterNarrows({ ...EVERY_TASK, concept: 'Garden' })).toBe(true)
    })
})

describe('the one lane the phone layout shows', () => {
    /** The six lanes, each read for its cards when `loaded` names it, holding `totals` tasks. */
    function phoneLanes(loaded: readonly string[], totals: Record<string, number> = {}): BoardLane[] {
        return BOARD_LANES.map((lane) => ({
            ...lane,
            sections: [],
            total: totals[lane.status] ?? 0,
            loaded: loaded.includes(lane.status),
            filter: null,
            unfiltered: totals[lane.status] ?? 0,
        }))
    }

    it('reads the collapsed lanes for their counts on desktop, and on a phone every lane but the one on screen', () => {
        expect([...countOnlyLanes(['done', 'cancelled'], null)]).toEqual(['done', 'cancelled'])
        // Done starts collapsed on a desktop, and on a phone it is read like any other once chosen.
        expect([...countOnlyLanes(['done', 'cancelled'], 'done')]).toEqual(['open', 'doing', 'waiting', 'test', 'cancelled'])
    })

    it('draws the chosen lane once its cards are read', () => {
        expect(drawnLane(phoneLanes(['doing']), 'doing').status).toBe('doing')
    })

    it('keeps drawing the lane it had until the chosen one is read, so choosing a lane never blanks the screen', () => {
        expect(drawnLane(phoneLanes(['open']), 'doing').status).toBe('open')
    })

    it('goes to the next lane holding any task, past the empty ones, in either direction', () => {
        const lanes = phoneLanes(['open'], { open: 2, waiting: 1, done: 4 })
        expect(nextLaneWithTasks(lanes, 'open', 1)).toBe('waiting')
        expect(nextLaneWithTasks(lanes, 'waiting', 1)).toBe('done')
        expect(nextLaneWithTasks(lanes, 'waiting', -1)).toBe('open')
    })

    it('goes nowhere past either end, or when no lane further along holds a task', () => {
        const lanes = phoneLanes(['open'], { open: 2, done: 4 })
        expect(nextLaneWithTasks(lanes, 'open', -1)).toBeUndefined()
        expect(nextLaneWithTasks(lanes, 'done', 1)).toBeUndefined()
    })

    it('counts the tasks the Board Filter shows across the board, and says nothing without one', () => {
        const filter = boardFilterOf({ ...EVERY_TASK, text: 'beans' }, '2026-09-29')
        expect(boardFilterCountText([{ total: 3, unfiltered: 12, filter }, { total: 0, unfiltered: 4, filter }])).toBe('3 of 16 tasks')
        expect(boardFilterCountText([{ total: 1, unfiltered: 1, filter }])).toBe('1 of 1 task')
        expect(boardFilterCountText([{ total: 12, unfiltered: 12, filter: null }])).toBeNull()
    })

    it("counts a lane's tasks, and how many the Board Filter lets through when there is one", () => {
        expect(laneCountText({ total: 12, unfiltered: 12, filter: null })).toBe('12')
        expect(laneCountText({ total: 3, unfiltered: 12, filter: boardFilterOf({ ...EVERY_TASK, text: 'beans' }, '2026-09-29') })).toBe('3 of 12')
    })
})
