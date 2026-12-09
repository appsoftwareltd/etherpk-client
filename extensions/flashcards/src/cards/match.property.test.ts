/**
 * Property tests for matching [[Flashcard]]s to their [[Review History]] through edits, over graphs of
 * a few documents holding Flashcards with Answers, Clozes, nested Flashcards, repeated Questions and
 * lines between them:
 *
 * - No two Flashcards of a scan share an id, after any run of edits.
 * - A Flashcard keeps its id when lines are added or removed above it in its document.
 * - A Flashcard keeps its id when one word of its Question, of two words or more, is changed; one
 *   whose Question is rewritten starts again.
 * - A scan of unchanged text changes no anchor.
 * - A Protected Document's anchors keep no words, and its Flashcards keep their ids once it is
 *   unprotected.
 * - A Flashcard with Highlights and an Answer, one card before ADR 0226, gives its id to its first
 *   Cloze and to no other, the rest start new, every other id is kept, a scan after changes
 *   nothing, and two devices that each scan first settle on the same ids.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { matchFlashcards, type FlashcardAnchor, type MatchableFlashcard } from './match'
import { flashcardKey, scanFlashcards, type Flashcard } from './scan'
import { sourcesOf, testAliasKey } from './testing'

/**
 * Fixed seed, so CI is deterministic. To hunt for new counterexamples, run with
 * `FLASHCARDS_FUZZ_SEED=<n>` and optionally `FLASHCARDS_FUZZ_RUNS=<n>`.
 */
function fuzz(): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? 200), seed: seed === undefined ? 20261204 : Number(seed) }
}

const WORDS = ['beans', 'peas', 'water', 'soil', 'sun', 'seeds', 'weeds', 'rake', 'spade', 'carrots', 'grow', 'sow']
const ANSWERS = ['daily', 'two metres', 'in spring', 'at dusk']
const FILLERS = ['- Sow in spring', '- Weed the beds', '', 'Notes about the shed']
const DOCUMENTS = ['Garden', 'Kitchen', 'Shed'] as const

/** A Flashcard as written: its Question's words, which are highlighted, its Answer lines and one Flashcard nested in its Answer. */
interface FlashcardItem {
    kind: 'flashcard'
    uid: string
    words: string[]
    highlighted: boolean[]
    answer: string[]
    nested: FlashcardItem | null
}

/** A line with no Flashcard: a bullet, a paragraph or a blank line. */
interface FillerItem {
    kind: 'filler'
    text: string
}

type Item = FlashcardItem | FillerItem
type Graph = Record<string, Item[]>

const flashcardArb = (nesting: boolean): fc.Arbitrary<Omit<FlashcardItem, 'uid'>> =>
    fc.record({
        kind: fc.constant('flashcard' as const),
        // Now and then one of a few shared Questions, so documents hold the same Question twice.
        words: fc.oneof(
            { weight: 1, arbitrary: fc.constantFrom(['water', 'the', 'beans'], ['sow', 'peas']) },
            { weight: 3, arbitrary: fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 6 }) },
        ),
        highlighted: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
        answer: fc.array(fc.constantFrom(...ANSWERS), { maxLength: 2 }),
        nested: nesting ? fc.option(flashcardArb(false), { nil: null, freq: 4 }) : fc.constant(null),
    }) as fc.Arbitrary<Omit<FlashcardItem, 'uid'>>

const itemArb: fc.Arbitrary<Omit<FlashcardItem, 'uid'> | FillerItem> = fc.oneof(
    { weight: 3, arbitrary: flashcardArb(true) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('filler' as const), text: fc.constantFrom(...FILLERS) }) },
)

/** A graph of three documents, each Flashcard given an id of its own for the test to follow it by. */
const graphArb: fc.Arbitrary<Graph> = fc.tuple(...DOCUMENTS.map(() => fc.array(itemArb, { maxLength: 7 }))).map((lists) => {
    let next = 0
    const withUid = (item: Omit<FlashcardItem, 'uid'>): FlashcardItem => ({ ...item, uid: `f${next++}`, nested: item.nested ? withUid(item.nested) : null })
    return Object.fromEntries(DOCUMENTS.map((name, i) => [name, lists[i].map((item) => (item.kind === 'flashcard' ? withUid(item) : item))]))
})

/** A Flashcard's Question line: its words, the highlighted ones in marks, then the marker. */
function questionLine(item: FlashcardItem): string {
    return `${item.words.map((word, i) => (item.highlighted[i] ? `==${word}==` : word)).join(' ')} [[Flashcard]]`
}

/** A document's markdown, and the line each Flashcard (nested ones too) starts on. */
function render(items: readonly Item[]): { markdown: string; lines: Map<string, number> } {
    const out: string[] = []
    const lines = new Map<string, number>()
    const write = (item: FlashcardItem, indent: string) => {
        lines.set(item.uid, out.length)
        out.push(`${indent}- ${questionLine(item)}`)
        for (const answer of item.answer) out.push(`${indent}  - ${answer}`)
        if (item.nested) write(item.nested, `${indent}  `)
    }
    for (const item of items) {
        if (item.kind === 'filler') out.push(item.text)
        else write(item, '')
    }
    return { markdown: out.join('\n'), lines }
}

/** Every Flashcard of a graph, nested ones too, with its document. */
function flashcardsOf(graph: Graph): { document: string; item: FlashcardItem }[] {
    const all: { document: string; item: FlashcardItem }[] = []
    const walk = (document: string, item: FlashcardItem) => {
        all.push({ document, item })
        if (item.nested) walk(document, item.nested)
    }
    for (const [document, items] of Object.entries(graph)) for (const item of items) if (item.kind === 'flashcard') walk(document, item)
    return all
}

/** A person's anchors over scans of a graph, as in `match.test.ts`. */
function history() {
    const store = new Map<string, FlashcardAnchor>()
    let next = 0
    return {
        store,
        async round(graph: Graph, protectedDocuments: readonly string[] = []) {
            const isProtected = (name: string) => protectedDocuments.includes(name)
            const rendered = Object.fromEntries(Object.entries(graph).map(([name, items]) => [name, render(items)]))
            const flashcards = Object.entries(rendered).flatMap(([name, { markdown }]) => scanFlashcards(sourcesOf(name, markdown), { aliasKey: testAliasKey, isProtected }))
            const result = await matchFlashcards(flashcards, store, { now: 0, isProtected, newId: () => `id-${++next}` })
            for (const [id, anchor] of result.write) store.set(id, anchor)
            /** The ids of a Flashcard's Block (one for each Cloze), found by the Flashcard the test follows. */
            const idsOf = (document: string, uid: string) => {
                const line = rendered[document].lines.get(uid)!
                return [...result.ids].filter(([key]) => key.startsWith(`${document}\n${line}\n`)).sort(([a], [b]) => a.localeCompare(b)).map(([, id]) => id)
            }
            return { ...result, idsOf }
        },
    }
}

describe('matching through edits', () => {
    it('never gives one id to two Flashcards, after any run of edits', async () => {
        await fc.assert(
            fc.asyncProperty(graphArb, fc.array(editArb, { maxLength: 6 }), fc.array(editArb, { maxLength: 6 }), async (graph, edits, more) => {
                const person = history()
                for (const g of [graph, applyEdits(graph, edits), applyEdits(applyEdits(graph, edits), more)]) {
                    const result = await person.round(g)
                    expect(new Set(result.ids.values()).size).toBe(result.ids.size)
                    for (const id of result.ids.values()) expect(result.orphaned).not.toContain(id)
                }
            }),
            fuzz(),
        )
    })

    it('keeps every id when lines are added or removed above a Flashcard', async () => {
        const shiftArb = fc.record({ inserts: fc.array(fc.tuple(fc.nat(), fc.constantFrom(...FILLERS)), { minLength: 1, maxLength: 4 }), removals: fc.array(fc.boolean(), { maxLength: 8 }) })
        await fc.assert(
            fc.asyncProperty(graphArb, fc.tuple(shiftArb, shiftArb, shiftArb), async (graph, shifts) => {
                const shifted: Graph = Object.fromEntries(
                    Object.entries(graph).map(([name, items], d) => {
                        let fillerIndex = 0
                        const kept = items.filter((item) => item.kind === 'flashcard' || !shifts[d].removals[fillerIndex++])
                        for (const [at, text] of shifts[d].inserts) kept.splice(at % (kept.length + 1), 0, { kind: 'filler', text })
                        return [name, kept]
                    }),
                )
                const person = history()
                const before = await person.round(graph)
                const after = await person.round(shifted)
                for (const { document, item } of flashcardsOf(graph)) expect(after.idsOf(document, item.uid)).toEqual(before.idsOf(document, item.uid))
            }),
            fuzz(),
        )
    })

    it('keeps every id when one word of a Question of two words or more is changed', async () => {
        await fc.assert(
            fc.asyncProperty(graphArb, fc.nat(), fc.constantFrom(...WORDS), async (graph, pick, word) => {
                // Any word that is not highlighted, of any Flashcard, nested ones included. A Question
                // of one word with that word changed is rewritten, which the next property covers.
                const choices = flashcardsOf(graph).flatMap(({ item }) => (item.words.length < 2 ? [] : item.words.flatMap((w, i) => (item.highlighted[i] || w === word ? [] : [{ item, i }]))))
                fc.pre(choices.length > 0)
                const { item, i } = choices[pick % choices.length]
                const person = history()
                const before = await person.round(graph)
                const edited = mapFlashcards(graph, (f) => (f.uid === item.uid ? { ...f, words: f.words.map((w, j) => (j === i ? word : w)) } : f))
                const after = await person.round(edited)
                for (const { document, item: f } of flashcardsOf(graph)) expect(after.idsOf(document, f.uid)).toEqual(before.idsOf(document, f.uid))
            }),
            fuzz(),
        )
    })

    it('starts a Question rewritten where it stands again, and keeps every other id (ADR 0222)', async () => {
        // Words no generated Question uses, so the rewrite shares no word with any Flashcard.
        const rewrite = fc.array(fc.constantFrom('kitchen', 'lamp', 'clock', 'mug'), { minLength: 1, maxLength: 6 })
        await fc.assert(
            fc.asyncProperty(graphArb, fc.nat(), rewrite, async (graph, pick, words) => {
                const all = flashcardsOf(graph)
                fc.pre(all.length > 0)
                const { item } = all[pick % all.length]
                const person = history()
                const before = await person.round(graph)
                const after = await person.round(mapFlashcards(graph, (f) => (f.uid === item.uid ? { ...f, words } : f)))
                const earlier = new Set(before.ids.values())
                for (const { document, item: f } of all) {
                    if (f.uid === item.uid) for (const id of after.idsOf(document, f.uid)) expect(earlier).not.toContain(id)
                    else expect(after.idsOf(document, f.uid)).toEqual(before.idsOf(document, f.uid))
                }
            }),
            fuzz(),
        )
    })

    it('changes no anchor when the text has not changed', async () => {
        await fc.assert(
            fc.asyncProperty(graphArb, async (graph) => {
                const person = history()
                const before = await person.round(graph)
                const after = await person.round(graph)
                expect(after.ids).toEqual(before.ids)
                expect(after).toMatchObject({ write: new Map(), orphaned: [], found: [] })
            }),
            fuzz(),
        )
    })

    it('keeps no words of a Protected Document, and its Flashcards’ ids once it is unprotected', async () => {
        await fc.assert(
            fc.asyncProperty(graphArb, fc.subarray<string>([...DOCUMENTS]), async (graph, hidden) => {
                const person = history()
                const before = await person.round(graph)
                const during = await person.round(graph, hidden)
                for (const anchor of person.store.values()) if (hidden.includes(anchor.document)) expect(anchor.words).toBe('')
                for (const key of during.ids.keys()) expect(hidden).not.toContain(key.split('\n')[0])
                const after = await person.round(graph)
                for (const { document, item } of flashcardsOf(graph)) expect(after.idsOf(document, item.uid)).toEqual(before.idsOf(document, item.uid))
            }),
            fuzz(),
        )
    })
})

/** One edit a person or an agent might make between two scans. */
type Edit =
    | { kind: 'insert'; document: number; at: number; text: string }
    | { kind: 'remove'; document: number; at: number }
    | { kind: 'copy'; from: number; at: number; to: number }
    | { kind: 'move'; from: number; at: number; to: number }
    | { kind: 'duplicate'; document: number; at: number }
    | { kind: 'word'; pick: number; word: string }
    | { kind: 'highlight'; pick: number; at: number }
    | { kind: 'answer'; pick: number; answer: string | null }

const editArb: fc.Arbitrary<Edit> = fc.oneof(
    fc.record({ kind: fc.constant('insert' as const), document: fc.nat(2), at: fc.nat(), text: fc.constantFrom(...FILLERS) }),
    fc.record({ kind: fc.constant('remove' as const), document: fc.nat(2), at: fc.nat() }),
    fc.record({ kind: fc.constant('copy' as const), from: fc.nat(2), at: fc.nat(), to: fc.nat(2) }),
    fc.record({ kind: fc.constant('move' as const), from: fc.nat(2), at: fc.nat(), to: fc.nat(2) }),
    // A bullet duplicated where it stands, then often edited: two Flashcards like one anchor.
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('duplicate' as const), document: fc.nat(2), at: fc.nat() }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('word' as const), pick: fc.nat(), word: fc.constantFrom(...WORDS) }) },
    fc.record({ kind: fc.constant('highlight' as const), pick: fc.nat(), at: fc.nat(5) }),
    fc.record({ kind: fc.constant('answer' as const), pick: fc.nat(), answer: fc.option(fc.constantFrom(...ANSWERS), { nil: null }) }),
)

/** `graph` with each Flashcard (nested ones too) passed through `change`. */
function mapFlashcards(graph: Graph, change: (item: FlashcardItem) => FlashcardItem): Graph {
    const walk = (item: FlashcardItem): FlashcardItem => {
        const changed = change(item)
        return { ...changed, nested: changed.nested ? walk(changed.nested) : null }
    }
    return Object.fromEntries(Object.entries(graph).map(([name, items]) => [name, items.map((item) => (item.kind === 'flashcard' ? walk(item) : item))]))
}

/** `graph` with one Flashcard's Question words, Highlights or Answer edited. */
function editFlashcard(graph: Graph, uid: string, edit: Extract<Edit, { pick: number }>): Graph {
    return mapFlashcards(graph, (f) => {
        if (f.uid !== uid) return f
        if (edit.kind === 'word') return { ...f, words: f.words.map((w, j) => (j === edit.pick % f.words.length ? edit.word : w)) }
        if (edit.kind === 'highlight') return { ...f, highlighted: f.highlighted.map((h, j) => (j === edit.at ? !h : h)) }
        return { ...f, answer: edit.answer === null ? [] : [...f.answer, edit.answer] }
    })
}

/** `graph` after `edits`, in order. */
function applyEdits(graph: Graph, edits: readonly Edit[]): Graph {
    let out: Graph = Object.fromEntries(Object.entries(graph).map(([name, items]) => [name, [...items]]))
    let copies = 0
    // A copy of a Flashcard is a Flashcard of its own: it gets uids of its own.
    const copyOf = (item: Item): Item => (item.kind === 'flashcard' ? mapFlashcards({ x: [item] }, (f) => ({ ...f, uid: `${f.uid}-copy${copies++}` })).x[0] : item)
    for (const edit of edits) {
        const names = Object.keys(out)
        if (edit.kind === 'insert') {
            const items = out[names[edit.document]]
            items.splice(edit.at % (items.length + 1), 0, { kind: 'filler', text: edit.text })
        } else if (edit.kind === 'remove') {
            const items = out[names[edit.document]]
            if (items.length > 0) items.splice(edit.at % items.length, 1)
        } else if (edit.kind === 'copy' || edit.kind === 'move') {
            const from = out[names[edit.from]]
            const to = out[names[edit.to]]
            if (from.length === 0) continue
            const index = edit.at % from.length
            const item = from[index]
            if (edit.kind === 'move') from.splice(index, 1)
            to.push(edit.kind === 'copy' ? copyOf(item) : item)
        } else if (edit.kind === 'duplicate') {
            const items = out[names[edit.document]]
            if (items.length === 0) continue
            const index = edit.at % items.length
            items.splice(index + 1, 0, copyOf(items[index]))
        } else {
            const all = flashcardsOf(out)
            if (all.length > 0) out = editFlashcard(out, all[edit.pick % all.length].item.uid, edit)
        }
    }
    return out
}

/** The graph's Flashcards as a version before ADR 0226 found them: a Block with Highlights and an Answer was one question-and-answer card. */
function scanBeforeClozeExtras(graph: Graph): MatchableFlashcard[] {
    const out: MatchableFlashcard[] = []
    for (const [name, items] of Object.entries(graph)) {
        for (const flashcard of scanFlashcards(sourcesOf(name, render(items).markdown), { aliasKey: testAliasKey, isProtected: () => false })) {
            if (flashcard.kind !== 'cloze' || flashcard.answer.length === 0) out.push(flashcard)
            else if (flashcard.cloze === 0) out.push({ ...flashcard, key: flashcardKey(name, flashcard.line, null), kind: 'answer', cloze: null, hidden: null })
        }
    }
    return out
}

/** Every Flashcard of the graph as this version finds it. */
function scanNow(graph: Graph): Flashcard[] {
    return Object.entries(graph).flatMap(([name, items]) => scanFlashcards(sourcesOf(name, render(items).markdown), { aliasKey: testAliasKey, isProtected: () => false }))
}

/** One device's scan over its own anchors: keeps what the match says to write, and names its new ids with `prefix`. */
async function scanOn(store: Map<string, FlashcardAnchor>, flashcards: readonly MatchableFlashcard[], prefix: string) {
    let next = 0
    const result = await matchFlashcards(flashcards, store, { now: 0, isProtected: () => false, newId: () => `${prefix}-${++next}` })
    for (const [id, anchor] of result.write) store.set(id, anchor)
    return result
}

describe('a Flashcard with Highlights and an Answer, kept as one card before ADR 0226', () => {
    it('gives its history to its first Cloze alone, keeps every other id, and changes nothing on the scan after', async () => {
        let moved = 0
        await fc.assert(
            fc.asyncProperty(graphArb, async (graph) => {
                const store = new Map<string, FlashcardAnchor>()
                const old = await scanOn(store, scanBeforeClozeExtras(graph), 'old')
                const oldIds = new Set(old.ids.values())
                const now = scanNow(graph)
                const first = await scanOn(store, now, 'new')
                expect(new Set(first.ids.values()).size, 'no id given twice').toBe(first.ids.size)
                for (const flashcard of now) {
                    const id = first.ids.get(flashcard.key)
                    if (flashcard.kind === 'cloze' && flashcard.answer.length > 0) {
                        const was = old.ids.get(flashcardKey(flashcard.document, flashcard.line, null))
                        if (flashcard.cloze === 0) {
                            expect(id, 'the first Cloze takes the old card’s id').toBe(was)
                            moved += 1
                        } else {
                            expect(oldIds.has(id!), 'every other Cloze starts new').toBe(false)
                        }
                    } else if (flashcard.kind !== 'unfinished') {
                        expect(id, 'every other Flashcard keeps its id').toBe(old.ids.get(flashcard.key))
                    }
                }
                expect(first.orphaned, 'no history is orphaned').toEqual([])
                const second = await scanOn(store, now, 'again')
                expect(second.ids).toEqual(first.ids)
                expect(second).toMatchObject({ write: new Map(), orphaned: [], found: [] })
            }),
            fuzz(),
        )
        expect(moved, 'runs that moved a history').toBeGreaterThan(0)
    })

    it('gives the same ids on two devices that each scan before they meet, the old ids to the same Clozes', async () => {
        await fc.assert(
            fc.asyncProperty(graphArb, async (graph) => {
                const before = new Map<string, FlashcardAnchor>()
                const old = await scanOn(before, scanBeforeClozeExtras(graph), 'old')
                const now = scanNow(graph)
                const one = new Map(before)
                const two = new Map(before)
                const onOne = await scanOn(one, now, 'one')
                const onTwo = await scanOn(two, now, 'two')
                for (const flashcard of now) {
                    const a = onOne.ids.get(flashcard.key)
                    if (a !== undefined && [...old.ids.values()].includes(a)) expect(onTwo.ids.get(flashcard.key), 'the old id goes to the same Flashcard on both').toBe(a)
                }
                // They meet: each holds the other's anchors too, in its own order. The old ids' anchors were written alike.
                for (const [id, anchor] of one) if (two.has(id) && before.has(id)) expect(two.get(id)).toEqual(anchor)
                const merged = (mine: Map<string, FlashcardAnchor>, theirs: Map<string, FlashcardAnchor>) => new Map([...mine, ...[...theirs].filter(([id]) => !mine.has(id))])
                const afterOne = await scanOn(merged(one, two), now, 'three')
                const afterTwo = await scanOn(merged(two, one), now, 'four')
                expect(afterOne.ids).toEqual(afterTwo.ids)
                for (const id of old.ids.values()) expect([...afterOne.ids.values()].filter((each) => each === id).length, 'no old history is lost or given twice').toBe(1)
            }),
            fuzz(),
        )
    })
})

/** One step of two devices apart: a scan on one of them of a later version of the text, or the two meeting. */
type Apart = { kind: 'scan'; device: 0 | 1; ahead: number } | { kind: 'meet' }

const apartArb: fc.Arbitrary<Apart> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('scan' as const), device: fc.constantFrom(0 as const, 1 as const), ahead: fc.nat(2) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('meet' as const) }) },
)

/**
 * Two replicas of the anchors meeting, as Y.Maps do: a key one of them set since they last met takes
 * its value; a key both set takes the value of the greater client, here the second device, whichever
 * was later.
 */
function meet(one: Map<string, FlashcardAnchor>, two: Map<string, FlashcardAnchor>, last: Map<string, FlashcardAnchor>): Map<string, FlashcardAnchor> {
    const merged = new Map(last)
    const changed = (mine: Map<string, FlashcardAnchor>) => [...mine].filter(([id, anchor]) => JSON.stringify(last.get(id)) !== JSON.stringify(anchor))
    for (const [id, anchor] of changed(one)) merged.set(id, anchor)
    for (const [id, anchor] of changed(two)) merged.set(id, anchor)
    // Each keeps its own order of keys, as replicas list them in no particular order: what it held
    // first, then what arrived.
    for (const map of [one, two]) {
        for (const id of [...map.keys()]) if (!merged.has(id)) map.delete(id)
        for (const [id, anchor] of merged) map.set(id, anchor)
    }
    return new Map(merged)
}

describe('the anchors on two devices', () => {
    it('converge to the same ids once the devices meet, after each scanned its own versions of the text, and keep every id both agreed on', async () => {
        let kindChanges = 0
        let agreedKept = 0
        await fc.assert(
            fc.asyncProperty(graphArb, fc.array(editArb, { minLength: 1, maxLength: 6 }), fc.array(apartArb, { maxLength: 10 }), async (graph, edits, apart) => {
                // The text's versions, one edit apart, as a synced graph's devices receive them in order.
                const versions = [graph]
                for (const edit of edits) versions.push(applyEdits(versions.at(-1)!, [edit]))
                const kinds = (g: Graph) => JSON.stringify(scanNow(g).map((flashcard) => [flashcard.document, flashcard.line, flashcard.kind]))
                if (versions.some((version, i) => i > 0 && kinds(version) !== kinds(versions[i - 1]) && edits[i - 1].kind === 'highlight')) kindChanges += 1

                const start = new Map<string, FlashcardAnchor>()
                await scanOn(start, scanNow(graph), 'start')
                const stores = [new Map(start), new Map(start)]
                let last = new Map(start)
                const at = [0, 0]
                let scans = 0
                for (const step of apart) {
                    if (step.kind === 'meet') {
                        last = meet(stores[0], stores[1], last)
                        continue
                    }
                    at[step.device] = Math.min(versions.length - 1, at[step.device] + step.ahead)
                    await scanOn(stores[step.device], scanNow(versions[at[step.device]]), `d${step.device}s${scans++}`)
                }
                // Each catches up with the text and scans before they meet.
                const final = scanNow(versions.at(-1)!)
                const one = await scanOn(stores[0], final, 'one')
                const two = await scanOn(stores[1], final, 'two')
                for (const result of [one, two]) expect(new Set(result.ids.values()).size, 'no id given twice on a device').toBe(result.ids.size)
                last = meet(stores[0], stores[1], last)

                const afterOne = await scanOn(stores[0], final, 'three')
                const afterTwo = await scanOn(stores[1], final, 'four')
                expect(afterOne.ids, 'the two devices give the same ids').toEqual(afterTwo.ids)
                expect(new Set(afterOne.ids.values()).size, 'no history given to two Flashcards').toBe(afterOne.ids.size)
                for (const [key, id] of one.ids) {
                    if (two.ids.get(key) !== id) continue
                    agreedKept += 1
                    expect(afterOne.ids.get(key), 'an id both devices gave a Flashcard stays with it').toBe(id)
                }
                // What both write after meeting is the same, and a scan after that changes nothing.
                expect(JSON.stringify([...afterOne.write].sort()), 'both write the same anchors').toBe(JSON.stringify([...afterTwo.write].sort()))
                meet(stores[0], stores[1], last)
                const settled = await scanOn(stores[0], final, 'five')
                expect(settled.ids).toEqual(afterOne.ids)
                expect(settled.write, 'a scan after they settle changes no anchor').toEqual(new Map())
            }),
            fuzz(),
        )
        expect(kindChanges, 'runs where a Highlight turned a Flashcard into Clozes or back').toBeGreaterThan(0)
        expect(agreedKept, 'ids both devices agreed on').toBeGreaterThan(0)
    })
})
