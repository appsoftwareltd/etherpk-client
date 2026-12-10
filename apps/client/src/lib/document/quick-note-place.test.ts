import { describe, expect, it } from 'vitest'

import { blockFingerprintAt, findBlock } from './block-link'
import type { DocumentCreatingStore } from './draft'
import { entryHoldsNote, journalTemplateText, placeQuickNote, type QuickNoteJournal } from './quick-note-place'
import type { QuickNote } from './quick-notes'
import { DocumentNotCaughtUpError, DocumentNotFoundError, type EditorDocument, type HoldCurrentOptions } from './types'

/** A creating store over a map of concept to text, as journal-placement.test.ts keeps one. */
function fakeStore(initial: Record<string, string> = {}) {
    const texts = new Map(Object.entries(initial))
    const store: DocumentCreatingStore = {
        open(target): EditorDocument {
            // As the real stores do: a document that is not there cannot be opened.
            if (!texts.has(target)) throw new DocumentNotFoundError(target)
            return {
                id: target,
                getText: () => texts.get(target) ?? '',
                applyChange(change) {
                    const current = texts.get(target) ?? ''
                    texts.set(target, current.slice(0, change.from) + change.insert + current.slice(change.to))
                },
                subscribe: () => () => {},
            }
        },
        whenReady: async () => {},
        async createPage() {
            throw new Error('not a page')
        },
        async createJournal(date, body = '') {
            if (texts.has(date)) throw new Error(`A document for "${date}" already exists.`)
            texts.set(date, body)
            return date
        },
    }
    return { store, texts }
}

/** Days named by the instant's first eight digits, so no time zone decides a test. */
const dayOf = (createdAt: number) => {
    const digits = String(createdAt).slice(0, 8)
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
}

function journal(store: DocumentCreatingStore, template: string | null = null): QuickNoteJournal {
    return {
        store,
        sameConcept: (concept) => (name) => name.toLowerCase() === concept.toLowerCase(),
        template: async () => template,
        dayOf,
    }
}

const note = (text: string, extra: Partial<QuickNote> = {}): QuickNote => ({ id: 'n1', text, createdAt: 2026121009, ...extra })

describe('placeQuickNote', () => {
    it("writes a note into the entry of the day it was written, as a top-level bullet at the end, with no date bullet", async () => {
        const { store, texts } = fakeStore({ '2026-12-10': '- fix the gate\n' })
        const placed = await placeQuickNote(journal(store), note('water the beans'))
        expect(texts.get('2026-12-10')).toBe('- fix the gate\n- water the beans\n')
        expect(placed).toMatchObject({ id: 'n1', document: '2026-12-10', line: 1, concept: null })
    })

    it('writes a note held for days into the entry of the day it was written, not today', async () => {
        const { store, texts } = fakeStore()
        await placeQuickNote(journal(store), note('water the beans', { createdAt: 2026120708 }))
        expect([...texts.keys()]).toEqual(['2026-12-07'])
    })

    it("goes under the entry's bullet linking its concept, reusing the one there in any case", async () => {
        const { store, texts } = fakeStore({ '2026-12-10': '- [[garden]]\n  - weed the beds\n- fix the gate\n' })
        const placed = await placeQuickNote(journal(store), note('water the beans', { under: 'Garden' }))
        expect(texts.get('2026-12-10')).toBe('- [[garden]]\n  - weed the beds\n  - water the beans\n- fix the gate\n')
        expect(placed).toMatchObject({ line: 2, concept: 'Garden' })
    })

    it('starts a bullet for the concept at the end when the entry has none', async () => {
        const { store, texts } = fakeStore({ '2026-12-10': '- fix the gate\n' })
        await placeQuickNote(journal(store), note('water the beans', { under: 'Garden' }))
        expect(texts.get('2026-12-10')).toBe('- fix the gate\n- [[Garden]]\n  - water the beans\n')
    })

    it('writes a task as a task, its tags at the start', async () => {
        const { store, texts } = fakeStore()
        await placeQuickNote(journal(store), note('[ ] ring the plumber #P1'))
        expect(texts.get('2026-12-10')).toBe('- [ ] #P1 ring the plumber\n')
    })

    it("starts a new entry with the Journal Template, the note after it", async () => {
        const { store, texts } = fakeStore()
        await placeQuickNote(journal(store, '- Morning\n- Evening\n'), note('water the beans'))
        expect(texts.get('2026-12-10')).toBe('- Morning\n- Evening\n- water the beans\n')
    })

    it('reads the Journal Template only when the write creates the entry', async () => {
        const { store } = fakeStore({ '2026-12-10': '- fix the gate\n' })
        let reads = 0
        const counting = { ...journal(store), template: async () => (reads++, '- Morning\n') }
        await placeQuickNote(counting, note('water the beans'))
        expect(reads).toBe(0)
        await placeQuickNote(counting, note('weed the beds', { createdAt: 2026121109 }))
        expect(reads).toBe(1)
    })

    it('asks the store for an entry caught up with its other copies, and writes nothing when it cannot have one', async () => {
        const { store, texts } = fakeStore({ '2026-12-10': '- fix the gate\n' })
        const asked: (HoldCurrentOptions | undefined)[] = []
        store.holdCurrent = async (target, options) => {
            asked.push(options)
            throw new DocumentNotCaughtUpError(target)
        }
        await expect(placeQuickNote(journal(store), note('water the beans'))).rejects.toBeInstanceOf(DocumentNotCaughtUpError)
        expect(asked).toEqual([{ requireCaughtUp: true }])
        expect(texts.get('2026-12-10')).toBe('- fix the gate\n')
    })

    it('still writes the note when the Template cannot be read', async () => {
        const { store, texts } = fakeStore()
        const failing = { ...journal(store), template: async () => Promise.reject(new Error('gone')) }
        await placeQuickNote(failing, note('water the beans'))
        expect(texts.get('2026-12-10')).toBe('- water the beans\n')
    })

    it('says where the note is by a fingerprint that finds it again after lines are added above it', async () => {
        const { store, texts } = fakeStore({ '2026-12-10': '- [[Garden]]\n  - weed the beds\n' })
        const placed = await placeQuickNote(journal(store), note('water the beans', { under: 'Garden' }))
        const lines = texts.get('2026-12-10')!.split('\n')
        expect(placed.fingerprint).toBe(await blockFingerprintAt(lines, placed.line))
        const edited = ['- a line written later', ...lines]
        expect(await findBlock(edited, placed.line, placed.fingerprint!)).toEqual({ line: placed.line + 1, foundBy: 'moved' })
    })

    it('refuses a note with nothing in it and writes nothing', async () => {
        const { store, texts } = fakeStore()
        await expect(placeQuickNote(journal(store), note('  \n '))).rejects.toThrow(/empty/)
        expect(texts.size).toBe(0)
    })
})

describe('journalTemplateText', () => {
    const source = (body: string | null) => ({ name: () => (body === null ? null : 'Day Template'), read: async () => body })

    it("is the Template rendered for the day, as a new day's Draft holds it", async () => {
        const now = new Date(2026, 11, 10, 9)
        expect(await journalTemplateText('2026-12-10', source('- Morning\n- {{date}}'), now)).toMatch(/^- Morning\n- /)
    })

    it('is null for a past day and for no Template', async () => {
        const now = new Date(2026, 11, 10, 9)
        expect(await journalTemplateText('2026-12-07', source('- Morning'), now)).toBeNull()
        expect(await journalTemplateText('2026-12-10', source(null), now)).toBeNull()
    })
})

describe('entryHoldsNote', () => {
    const garden = (concept: string) => (name: string) => name.toLowerCase() === concept.toLowerCase()
    const day = '2026-12-10'

    it('finds a note written at the top level, as the journal wrote it', () => {
        const entry = '- [[Garden]]\n  - weed the beds\n- [ ] #P1 ring the plumber\n- fix the gate\n'
        expect(entryHoldsNote(entry, { text: '[ ] ring the plumber #P1' }, garden, day)).toBe(true)
        expect(entryHoldsNote(entry, { text: 'fix the gate' }, garden, day)).toBe(true)
        expect(entryHoldsNote(entry, { text: 'water the beans' }, garden, day)).toBe(false)
        expect(entryHoldsNote(entry, { text: '   ' }, garden, day)).toBe(false)
    })

    it('finds a note under its concept only under the block linking that concept', () => {
        const entry = '- [[garden]]\n  - weed the beds\n- [[Kitchen]]\n  - wipe the shelves\n- water the beans\n'
        expect(entryHoldsNote(entry, { text: 'weed the beds', under: 'Garden' }, garden, day)).toBe(true)
        expect(entryHoldsNote(entry, { text: 'wipe the shelves', under: 'Garden' }, garden, day)).toBe(false)
        expect(entryHoldsNote(entry, { text: 'water the beans', under: 'Garden' }, garden, day)).toBe(false)
        // A note at the top level is not one under a concept.
        expect(entryHoldsNote(entry, { text: 'weed the beds' }, garden, day)).toBe(false)
    })

    it('finds a note under a scoped concept', () => {
        const entry = '- [[[[Garden]] Tools]]\n  - sharpen the hoe\n'
        const tools = (concept: string) => (name: string) => name === concept
        expect(entryHoldsNote(entry, { text: 'sharpen the hoe', under: '[[Garden]] Tools' }, tools, day)).toBe(true)
    })

    it('needs every line of the note: a line with the same first words is not the note', () => {
        const entry = '- water the beans\n  twice a day\n'
        expect(entryHoldsNote(entry, { text: 'water the beans\nonce a week' }, garden, day)).toBe(false)
        expect(entryHoldsNote(entry, { text: 'water the beans\ntwice a day' }, garden, day)).toBe(true)
    })

    it("reads a note filed under the day's own entry as one at the top level, as it was written", () => {
        expect(entryHoldsNote('- water the beans\n', { text: 'water the beans', under: day }, garden, day)).toBe(true)
    })
})
