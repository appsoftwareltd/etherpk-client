import { describe, expect, it } from 'vitest'

import { FORGET_AFTER_MS, SIMILAR_WORDS, flashcardFingerprint, matchFlashcards, sharedWords, similarity, type FlashcardAnchor } from './match'
import { flashcardKey, scanFlashcards } from './scan'
import { sourcesOf, testAliasKey } from './testing'

const DAY = 24 * 60 * 60 * 1000
const START = Date.UTC(2026, 11, 4)

/**
 * A person's anchors over several scans of a graph: each round scans the documents given, matches,
 * and keeps what the match says to write and forget, as the extension's Personal Records would.
 */
function history() {
    const store = new Map<string, FlashcardAnchor>()
    let next = 0
    return {
        store,
        async round(documents: Record<string, string>, { now = START, protectedDocuments = [] as string[] } = {}) {
            const isProtected = (name: string) => protectedDocuments.includes(name)
            const flashcards = Object.entries(documents).flatMap(([name, markdown]) => scanFlashcards(sourcesOf(name, markdown), { aliasKey: testAliasKey, isProtected }))
            const result = await matchFlashcards(flashcards, store, { now, isProtected, newId: () => `id-${++next}` })
            for (const [id, anchor] of result.write) store.set(id, anchor)
            for (const id of result.forget) store.delete(id)
            return { ...result, id: (document: string, line: number, cloze: number | null = null) => result.ids.get(flashcardKey(document, line, cloze)) }
        },
    }
}

const twoBeans = ['- What do beans need? [[Flashcard]]', '  - Water', '- How tall do peas grow? [[Flashcard]]', '  - Two metres'].join('\n')

describe('matching a scan to Review History', () => {
    it('gives each Flashcard a new id on the first scan and writes its anchor', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        expect([first.id('Garden', 0), first.id('Garden', 2)]).toEqual(['id-1', 'id-2'])
        expect(first.write.get('id-1')).toMatchObject({ document: 'Garden', line: 0, words: 'what do beans need?', cloze: null, orphanedSince: null })
        expect(first.write.get('id-1')!.fingerprint).toMatch(/^[0-9a-f]{12}$/)
    })

    it('changes nothing when nothing changed', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ Garden: twoBeans })
        expect(second.ids).toEqual(first.ids)
        expect(second).toMatchObject({ write: new Map(), orphaned: [], found: [], forget: [] })
    })

    it('keeps each id when lines are added above, and writes the new lines', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ Garden: `- Sow in spring\n- Weed weekly\n${twoBeans}` })
        expect([second.id('Garden', 2), second.id('Garden', 4)]).toEqual([first.id('Garden', 0), first.id('Garden', 2)])
        expect([...second.write.values()].map((a) => a.line)).toEqual([2, 4])
    })

    it('keeps two Flashcards with the same words on their own histories when lines are added above both', async () => {
        const same = ['- Water the beans [[Flashcard]]', '  - daily', '- Weed', '- Water the beans [[Flashcard]]', '  - at dusk'].join('\n')
        const graph = history()
        const first = await graph.round({ Garden: same })
        // Three lines above both: the nearest old line to the lower one's new line is now the upper one's.
        const second = await graph.round({ Garden: `- a\n- b\n- c\n${same}` })
        expect([second.id('Garden', 3), second.id('Garden', 6)]).toEqual([first.id('Garden', 0), first.id('Garden', 3)])
    })

    it('keeps the id of a Question with a word changed where it stands', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ Garden: twoBeans.replace('beans need', 'beans want') })
        expect(second.id('Garden', 0)).toBe(first.id('Garden', 0))
        expect(second.write.get(first.id('Garden', 0)!)!.words).toBe('what do beans want?')
    })

    it('keeps the id of a Question edited and moved a little, by its similar words', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const moved = ['- How tall do peas grow? [[Flashcard]]', '  - Two metres', '- Sown in April', '- What do runner beans need? [[Flashcard]]', '  - Water'].join('\n')
        const second = await graph.round({ Garden: moved })
        expect(second.id('Garden', 3)).toBe(first.id('Garden', 0))
        expect(second.id('Garden', 0)).toBe(first.id('Garden', 2))
    })

    it('keeps the id of a two-word Question with one word changed where it stands', async () => {
        const graph = history()
        const first = await graph.round({ Garden: '- Sow peas [[Flashcard]]\n  - in March' })
        // Character pairs: "sow peas" and "dig peas" score 0.57, under SIMILAR_WORDS; half the words are kept.
        const second = await graph.round({ Garden: '- Dig peas [[Flashcard]]\n  - in March' })
        expect(second.id('Garden', 0)).toBe(first.id('Garden', 0))
    })

    it('starts a Question rewritten where it stands again, and orphans its old history (ADR 0222)', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ Garden: twoBeans.replace('What do beans need?', 'Which crop is thirstiest?') })
        expect(second.id('Garden', 0)).toBe('id-3')
        expect(second.orphaned).toEqual([first.id('Garden', 0)])
    })

    it('gives a new id to a different Question somewhere else, and orphans the old one', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ Garden: ['- How tall do peas grow? [[Flashcard]]', '  - Two metres', '- Weed', '- Which crop is thirstiest? [[Flashcard]]', '  - Beans'].join('\n') })
        expect(second.id('Garden', 0)).toBe(first.id('Garden', 2))
        expect(second.id('Garden', 3)).toBe('id-3')
        expect(second.orphaned).toEqual([first.id('Garden', 0)])
        expect(second.write.get(first.id('Garden', 0)!)!.orphanedSince).toBe(START)
    })

    it('follows a Flashcard moved to another document when it is the only one with its words', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans, Kitchen: '- Boil water' })
        const second = await graph.round({ Garden: '- What do beans need? [[Flashcard]]\n  - Water', Kitchen: '- Boil water\n- How tall do peas grow? [[Flashcard]]\n  - Two metres' })
        expect(second.id('Kitchen', 1)).toBe(first.id('Garden', 2))
        expect(second.write.get(first.id('Garden', 2)!)).toMatchObject({ document: 'Kitchen', line: 1 })
    })

    it('follows no move when two documents now hold the same words', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const peas = '- How tall do peas grow? [[Flashcard]]\n  - Two metres'
        const second = await graph.round({ Garden: '- What do beans need? [[Flashcard]]\n  - Water', Kitchen: peas, Shed: peas })
        expect([second.id('Kitchen', 0), second.id('Shed', 0)]).not.toContain(first.id('Garden', 2))
        expect(second.orphaned).toEqual([first.id('Garden', 2)])
    })

    it('matches a document whose name changed case', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        const second = await graph.round({ garden: twoBeans })
        expect(second.id('garden', 0)).toBe(first.id('Garden', 0))
        expect(second.write.get(first.id('Garden', 0)!)!.document).toBe('garden')
    })

    it('keeps each Cloze on its own history, and gives none to an Unfinished Flashcard', async () => {
        const graph = history()
        const page = '- ==Beans== need ==water== [[Flashcard]]\n- Peas grow tall [[Flashcard]]'
        const first = await graph.round({ Garden: page })
        expect([first.id('Garden', 0, 0), first.id('Garden', 0, 1)]).toEqual(['id-1', 'id-2'])
        expect(first.id('Garden', 1)).toBeUndefined()
        const second = await graph.round({ Garden: `- Sow\n${page}` })
        expect([second.id('Garden', 1, 0), second.id('Garden', 1, 1)]).toEqual(['id-1', 'id-2'])
    })

    it('keeps each Cloze on its own history when a Highlight is added before it or taken away', async () => {
        const graph = history()
        const first = await graph.round({ Garden: '- Basil sprouts in ==5 days== at ==20 °C== [[Flashcard]]' })
        const [days, warmth] = [first.id('Garden', 0, 0), first.id('Garden', 0, 1)]
        const added = await graph.round({ Garden: '- ==Basil== sprouts in ==5 days== at ==20 °C== [[Flashcard]]' })
        expect([added.id('Garden', 0, 1), added.id('Garden', 0, 2)]).toEqual([days, warmth])
        expect(added.id('Garden', 0, 0)).not.toBe(days)
        const removed = await graph.round({ Garden: '- Basil sprouts in 5 days at ==20 °C== [[Flashcard]]' })
        expect(removed.id('Garden', 0, 0)).toBe(warmth)
    })

    it('keeps a Cloze whose hidden words were corrected on its history, by its place among the Clozes', async () => {
        const graph = history()
        const first = await graph.round({ Garden: '- Basil sprouts in ==5 days== at ==20 °C== [[Flashcard]]' })
        const corrected = await graph.round({ Garden: '- Basil sprouts in ==6 days== at ==20 °C== [[Flashcard]]' })
        expect([corrected.id('Garden', 0, 0), corrected.id('Garden', 0, 1)]).toEqual([first.id('Garden', 0, 0), first.id('Garden', 0, 1)])
    })
})

describe('orphans', () => {
    it('are found again, and say so, when their Flashcard comes back', async () => {
        const graph = history()
        const first = await graph.round({ Garden: twoBeans })
        await graph.round({ Garden: '- Weed' }, { now: START + DAY })
        const back = await graph.round({ Garden: twoBeans }, { now: START + 2 * DAY })
        expect(back.id('Garden', 0)).toBe(first.id('Garden', 0))
        expect(back.found.sort()).toEqual(['id-1', 'id-2'])
        expect(back.write.get('id-1')!.orphanedSince).toBeNull()
    })

    it('never give their history to a new Question written where theirs was deleted', async () => {
        const graph = history()
        const first = await graph.round({ Garden: '- Herbs\n  - What is the capital of France? [[Flashcard]]\n    - Paris' })
        await graph.round({ Garden: '- Herbs' }, { now: START + DAY })
        const later = await graph.round({ Garden: '- Herbs\n  - What is the capital of Spain? [[Flashcard]]\n    - Madrid' }, { now: START + 7 * DAY })
        expect(later.id('Garden', 1)).not.toBe(first.id('Garden', 1))
        // The words written again still bring the old history back.
        const back = await graph.round({ Garden: '- Herbs\n  - What is the capital of France? [[Flashcard]]\n    - Paris' }, { now: START + 8 * DAY })
        expect(back.id('Garden', 1)).toBe(first.id('Garden', 1))
    })

    it('keep their first date while still missing, and are forgotten 30 days after it', async () => {
        const graph = history()
        await graph.round({ Garden: twoBeans })
        await graph.round({ Garden: '- Weed' }, { now: START + DAY })
        const later = await graph.round({ Garden: '- Weed' }, { now: START + DAY + FORGET_AFTER_MS })
        expect(later).toMatchObject({ write: new Map(), orphaned: [], forget: [] })
        const gone = await graph.round({ Garden: '- Weed' }, { now: START + DAY + FORGET_AFTER_MS + 1 })
        expect(gone.forget.sort()).toEqual(['id-1', 'id-2'])
        expect(graph.store.size).toBe(0)
    })
})

describe('a Protected Document', () => {
    it('keeps no words in its anchors, is not orphaned, and is matched by fingerprint when unprotected', async () => {
        const graph = history()
        const first = await graph.round({ Diary: twoBeans })
        const hidden = await graph.round({ Diary: twoBeans }, { protectedDocuments: ['Diary'] })
        expect(hidden.ids.size).toBe(0)
        expect(hidden.orphaned).toEqual([])
        expect([...graph.store.values()].map((a) => a.words)).toEqual(['', ''])
        expect(graph.store.get('id-1')).toMatchObject({ line: 0, fingerprint: first.write.get('id-1')!.fingerprint })

        const shown = await graph.round({ Diary: `- Opened again\n${twoBeans}` })
        expect([shown.id('Diary', 1), shown.id('Diary', 3)]).toEqual([first.id('Diary', 0), first.id('Diary', 2)])
        expect(graph.store.get('id-1')!.words).toBe('what do beans need?')
    })

    it('gives a Question that is only the marker its own anchor back, never another anchor with no words', async () => {
        const diary = `- [[Flashcard]]\n  - Robin\n${twoBeans}`
        const graph = history()
        const first = await graph.round({ Diary: diary })
        await graph.round({ Diary: diary }, { protectedDocuments: ['Diary'] })
        const shown = await graph.round({ Diary: `- Sow\n- Weed\n${diary}` })
        expect([shown.id('Diary', 2), shown.id('Diary', 4), shown.id('Diary', 6)]).toEqual([first.id('Diary', 0), first.id('Diary', 2), first.id('Diary', 4)])
    })

    it('stays hidden through any number of days', async () => {
        const graph = history()
        await graph.round({ Diary: twoBeans })
        const later = await graph.round({ Diary: twoBeans }, { now: START + 90 * DAY, protectedDocuments: ['Diary'] })
        expect(later.forget).toEqual([])
    })
})

describe('ids', () => {
    it('are never one an anchor already has', async () => {
        const store = new Map<string, FlashcardAnchor>([['id-1', { document: 'Shed', line: 0, words: 'old', fingerprint: '000000000000', cloze: null, orphanedSince: null }]])
        const flashcards = scanFlashcards(sourcesOf('Garden', twoBeans), { aliasKey: testAliasKey, isProtected: () => false })
        const ids = ['id-1', 'id-1', 'id-2', 'id-3']
        const result = await matchFlashcards(flashcards, store, { now: START, isProtected: () => false, newId: () => ids.shift()! })
        expect([...result.ids.values()]).toEqual(['id-2', 'id-3'])
    })

    it('are chosen alike on every device when two devices gave one Flashcard an id each', async () => {
        // Two devices scanned before they met, so the person holds two anchors for one Flashcard. A
        // Y.Map lists keys in the order each replica received them, so the anchors come in a different
        // order on each device; both must still pick the same one, or they follow two histories.
        const flashcards = scanFlashcards(sourcesOf('Garden', twoBeans), { aliasKey: testAliasKey, isProtected: () => false })
        const fingerprint = await flashcardFingerprint('what do beans need?', '')
        const anchor = (id: string): [string, FlashcardAnchor] => [id, { document: 'Garden', line: 0, words: 'what do beans need?', fingerprint, cloze: null, orphanedSince: null }]
        let next = 0
        const options = { now: START, isProtected: () => false, newId: () => `new-${++next}` }
        const onOne = await matchFlashcards(flashcards, new Map([anchor('id-b'), anchor('id-a')]), options)
        const onTwo = await matchFlashcards(flashcards, new Map([anchor('id-a'), anchor('id-b')]), options)
        expect(onOne.ids.get(flashcardKey('Garden', 0, null))).toBe(onTwo.ids.get(flashcardKey('Garden', 0, null)))
    })

    it('are refused when the source keeps giving one in use', async () => {
        const flashcards = scanFlashcards(sourcesOf('Garden', twoBeans), { aliasKey: testAliasKey, isProtected: () => false })
        await expect(matchFlashcards(flashcards, new Map(), { now: START, isProtected: () => false, newId: () => 'same' })).rejects.toThrow(/already in use/)
    })

    it('are random UUIDs by default', async () => {
        const flashcards = scanFlashcards(sourcesOf('Garden', twoBeans), { aliasKey: testAliasKey, isProtected: () => false })
        const result = await matchFlashcards(flashcards, new Map(), { now: START, isProtected: () => false })
        for (const id of result.ids.values()) expect(id).toMatch(/^[0-9a-f-]{36}$/)
    })
})

describe('the fingerprint and similarity', () => {
    it('is 24 bits of SHA-256 of the words, then of the parent’s words', async () => {
        // SHA-256("") starts e3b0c4, SHA-256("abc") starts ba7816.
        expect(await flashcardFingerprint('abc', '')).toBe('ba7816e3b0c4')
    })

    it('scores a changed word high and unrelated Questions low', () => {
        expect(similarity('what is the capital of france?', 'what is the capital of spain?')).toBeGreaterThanOrEqual(0.7)
        expect(similarity('what do beans need?', 'how tall do peas grow?')).toBeLessThan(0.5)
        expect(similarity('beans', 'beans')).toBe(1)
        expect(similarity('sow peas', 'dig peas')).toBeLessThan(SIMILAR_WORDS)
    })

    it('counts the words two Questions share, each as often as it is written', () => {
        expect(sharedWords('sow peas', 'dig peas')).toBe(0.5)
        expect(sharedWords('beans beans beans', 'beans grow beans')).toBeCloseTo(2 / 3)
        expect(sharedWords('what do beans need?', 'which crop is thirstiest?')).toBe(0)
    })
})

describe('at scale', () => {
    it('matches 10,000 Flashcards against 10,000 anchors in well under a second', async () => {
        const words = ['water', 'beans', 'peas', 'sun', 'soil', 'seed', 'kitchen', 'garden', 'weed', 'shed']
        const question = (n: number) => `Question ${n}: how do ${words[n % 10]} and ${words[(n * 7) % 10]} grow in plot ${n % 97}?`
        // 200 documents of 50 Flashcards each, each with one Answer line.
        const flashcards = Array.from({ length: 10_000 }, (_unused, n) => {
            const document = `Plot ${n % 200}`
            const line = Math.floor(n / 200) * 2
            return { key: flashcardKey(document, line, null), kind: 'answer' as const, document, line, cloze: null, hidden: null, words: question(n).toLowerCase(), parentWords: '' }
        })
        const first = await matchFlashcards(flashcards, new Map(), { now: START, isProtected: () => false })
        // Then: every line moved down by three, one in ten Questions edited, one in a hundred moved to another document.
        const store = first.write
        const changed = flashcards.map((f, n) => ({
            ...f,
            line: f.line + 3,
            words: n % 10 === 0 ? f.words.replace('grow', 'thrive') : f.words,
            document: n % 100 === 1 ? `Shed ${n}` : f.document,
            key: flashcardKey(n % 100 === 1 ? `Shed ${n}` : f.document, f.line + 3, null),
        }))
        const started = performance.now()
        const second = await matchFlashcards(changed, store, { now: START, isProtected: () => false })
        const took = performance.now() - started
        expect(new Set(second.ids.values()).size).toBe(10_000)
        expect(changed.every((f, n) => second.ids.get(f.key) === first.ids.get(flashcards[n].key))).toBe(true)
        expect(took).toBeLessThan(1000)
    })
})
