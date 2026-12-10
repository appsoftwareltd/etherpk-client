import { describe, expect, it } from 'vitest'

import type { DocumentCreatingStore } from './draft'
import { caretBlock } from './caret-block'
import { addToJournal, journalPlacement, placeInJournal, writeInPlaceOrJournal } from './journal-placement'
import type { EditorDocument } from './types'

const task = ['- [ ] #P1 Build the shed', '  - measure the floor']
/** Garden, with Plot as an alias of it. */
const isGarden = (name: string) => ['garden', 'plot'].includes(name.toLowerCase())

function apply(text: string, placement: { from: number; to: number; insert: string }): string {
    return text.slice(0, placement.from) + placement.insert + text.slice(placement.to)
}

describe('journalPlacement', () => {
    it('writes the concept bullet and the task under it into an empty entry', () => {
        const placement = journalPlacement('', 'Garden', isGarden, task)
        expect(apply('', placement)).toBe('- [[Garden]]\n  - [ ] #P1 Build the shed\n    - measure the floor\n')
        expect(placement.line).toBe(1)
    })

    it("reuses the entry's block linking a scoped concept, whose name keeps its inner brackets", () => {
        const isTools = (name: string) => name === '[[Garden]] Tools'
        const entry = '- [[[[Garden]] Tools]]\n  - oil the shears\n'
        const placement = journalPlacement(entry, '[[Garden]] Tools', isTools, ['- sharpen the hoe'])
        expect(apply(entry, placement)).toBe('- [[[[Garden]] Tools]]\n  - oil the shears\n  - sharpen the hoe\n')
        expect(placement.line).toBe(2)
    })

    it('does not take a block whose link is followed by more words for the concept', () => {
        const isTools = (name: string) => name === '[[Garden]] Tools'
        const entry = '- [[[[Garden]] Tools]] and more\n'
        expect(apply(entry, journalPlacement(entry, '[[Garden]] Tools', isTools, ['- sharpen the hoe']))).toBe(
            '- [[[[Garden]] Tools]] and more\n\n- [[[[Garden]] Tools]]\n  - sharpen the hoe\n',
        )
    })

    it("adds the task as the last child of the entry's bullet linking the concept, by any of its names and in any case", () => {
        const entry = ['- [[plot]]', '  - [ ] Water the beans', '    - twice', '- [[Kitchen]]', '  - wash up'].join('\n')
        const placement = journalPlacement(entry, 'Garden', isGarden, task)
        expect(apply(entry, placement)).toBe(
            ['- [[plot]]', '  - [ ] Water the beans', '    - twice', '  - [ ] #P1 Build the shed', '    - measure the floor', '- [[Kitchen]]', '  - wash up'].join('\n'),
        )
        expect(placement.line).toBe(3)
    })

    it('passes over a bullet where the link is not alone, or that is nested, and starts one at the end after a blank line', () => {
        const entry = ['- Talked about [[Garden]]', '- [[Kitchen]]', '  - [[Garden]]', ''].join('\n')
        const placement = journalPlacement(entry, 'Garden', isGarden, task)
        expect(apply(entry, placement)).toBe(
            ['- Talked about [[Garden]]', '- [[Kitchen]]', '  - [[Garden]]', '', '- [[Garden]]', '  - [ ] #P1 Build the shed', '    - measure the floor', ''].join('\n'),
        )
        expect(placement.line).toBe(5)
    })

    it('counts the line from the body, past any frontmatter', () => {
        const entry = ['---', 'title: 2026-11-03', '---', '- [[Garden]]'].join('\n')
        const placement = journalPlacement(entry, 'Garden', isGarden, task)
        expect(apply(entry, placement)).toBe(['---', 'title: 2026-11-03', '---', '- [[Garden]]', '  - [ ] #P1 Build the shed', '    - measure the floor'].join('\n'))
        expect(placement.line).toBe(1)
    })

    it('writes the task at the top level on the Graph Kanban, which has no concept', () => {
        const entry = '- water the beans\n'
        const placement = journalPlacement(entry, null, () => false, task)
        expect(apply(entry, placement)).toBe('- water the beans\n\n- [ ] #P1 Build the shed\n  - measure the floor\n')
        expect(placement.line).toBe(2)
    })
})

describe('journalPlacement joining the last outline (a Quick Note)', () => {
    const note = ['- water the beans']
    const join = { join: true }

    it('adds a note with no concept as a top-level bullet in the outline the entry ends with, with no blank line', () => {
        for (const entry of ['- fix the gate\n', '- fix the gate', '- fix the gate\n  - with the new hinge\n']) {
            const placement = journalPlacement(entry, null, () => false, note, join)
            expect(apply(entry, placement)).toBe(`${entry.replace(/\n$/, '')}\n- water the beans\n`)
            expect(placement.line).toBe(entry.replace(/\n$/, '').split('\n').length)
        }
    })

    it('starts the concept bullet in that outline too', () => {
        const entry = '- fix the gate\n'
        const placement = journalPlacement(entry, 'Garden', isGarden, note, join)
        expect(apply(entry, placement)).toBe('- fix the gate\n- [[Garden]]\n  - water the beans\n')
        expect(placement.line).toBe(2)
    })

    it('starts an outline of its own after a blank line when the entry ends with anything else', () => {
        for (const entry of ['Some words about the day\n', '- fix the gate\n\n', '```\ncode\n```\n', '# Garden\n']) {
            const placement = journalPlacement(entry, null, () => false, note, join)
            expect(apply(entry, placement)).toBe(`${entry}${entry.endsWith('\n\n') ? '' : '\n'}- water the beans\n`)
        }
    })

    it('writes into an empty entry with no blank line before it', () => {
        expect(apply('', journalPlacement('', null, () => false, note, join))).toBe('- water the beans\n')
    })
})

/** A creating store over a map of concept to text. */
function fakeStore(initial: Record<string, string> = {}) {
    const texts = new Map(Object.entries(initial))
    const origins: string[] = []
    const store: DocumentCreatingStore = {
        open(target): EditorDocument {
            return {
                id: target,
                getText: () => texts.get(target) ?? '',
                applyChange(change, origin) {
                    const current = texts.get(target) ?? ''
                    texts.set(target, current.slice(0, change.from) + change.insert + current.slice(change.to))
                    origins.push(origin ?? 'editor')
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
    return { store, texts, origins }
}

describe('addToJournal', () => {
    it("creates the day's entry with the task when there is none", async () => {
        const { store, texts } = fakeStore()
        const added = await addToJournal(store, { day: '2026-11-03', concept: 'Garden', sameConcept: isGarden, lines: task })
        expect(added).toEqual({ document: '2026-11-03', line: 1, text: '  - [ ] #P1 Build the shed' })
        expect(texts.get('2026-11-03')).toBe('- [[Garden]]\n  - [ ] #P1 Build the shed\n    - measure the floor\n')
    })

    it("writes the item at the top level when its concept is the day's own entry, whose Blocks answer to it already", async () => {
        const { store, texts } = fakeStore({ '2026-11-03': '- weed' })
        const isDay = (name: string) => name === '2026-11-03'
        const added = await addToJournal(store, { day: '2026-11-03', concept: '2026-11-03', sameConcept: isDay, lines: task })
        expect(texts.get('2026-11-03')).toBe('- weed\n\n- [ ] #P1 Build the shed\n  - measure the floor\n')
        expect(added).toEqual({ document: '2026-11-03', line: 2, text: '- [ ] #P1 Build the shed' })
    })

    it('writes into an entry that exists as one external change', async () => {
        const { store, texts, origins } = fakeStore({ '2026-11-03': '- [[Garden]]\n  - weed' })
        const added = await addToJournal(store, { day: '2026-11-03', concept: 'Garden', sameConcept: isGarden, lines: task })
        expect(texts.get('2026-11-03')).toBe('- [[Garden]]\n  - weed\n  - [ ] #P1 Build the shed\n    - measure the floor')
        expect(origins).toEqual(['external'])
        expect(added.line).toBe(2)
    })
})

describe('placeInJournal', () => {
    it("creates a new day's entry holding the Journal Template, the note after it, and says what the entry holds", async () => {
        const { store, texts } = fakeStore()
        const template = '- Morning\n- Evening\n'
        const placed = await placeInJournal(store, { day: '2026-11-03', concept: null, sameConcept: () => false, lines: ['- water the beans'], join: true, template })
        expect(texts.get('2026-11-03')).toBe('- Morning\n- Evening\n- water the beans\n')
        expect(placed).toEqual({ document: '2026-11-03', line: 2, text: '- water the beans', entry: '- Morning\n- Evening\n- water the beans\n' })
    })

    it('hands the Template to the store as the start of the body, so a synced graph seeds it as one write (ADR 0157)', async () => {
        const { store } = fakeStore()
        const asked: (string | undefined)[] = []
        const create = store.createJournal.bind(store)
        store.createJournal = async (date, body, options) => {
            asked.push(options?.template)
            return create(date, body)
        }
        await placeInJournal(store, { day: '2026-11-03', concept: null, sameConcept: () => false, lines: ['- water the beans'], template: '- Morning\n' })
        expect(asked).toEqual(['- Morning\n'])
    })

    it('leaves the Template out of an entry that exists already', async () => {
        const { store, texts } = fakeStore({ '2026-11-03': '- fix the gate\n' })
        const placed = await placeInJournal(store, { day: '2026-11-03', concept: null, sameConcept: () => false, lines: ['- water the beans'], join: true, template: '- Morning\n' })
        expect(texts.get('2026-11-03')).toBe('- fix the gate\n- water the beans\n')
        expect(placed.entry).toBe('- fix the gate\n- water the beans\n')
    })
})

describe('writeInPlaceOrJournal', () => {
    const page = '- Garden\n  - water the beans #bug\n    - twice a day'
    const block = caretBlock(page, 1)!
    const lines = ['- [ ] water the beans #bug', '  - twice a day']
    const journal = { day: '2026-11-03', concept: 'Garden', sameConcept: isGarden }

    it('writes the item in place of the Block it was made from, as one external change', async () => {
        const { store, texts, origins } = fakeStore({ Garden: page })
        const written = await writeInPlaceOrJournal(store, { document: 'Garden', block }, lines, journal)
        expect(written).toEqual({ where: 'in-place', document: 'Garden', line: 1 })
        expect(texts.get('Garden')).toBe('- Garden\n  - [ ] water the beans #bug\n    - twice a day')
        expect(origins).toEqual(['external'])
    })

    it("writes it to today's journal under the concept, and leaves the page alone, when the Block was edited meanwhile", async () => {
        const edited = '- Garden\n  - water the beans and peas #bug\n    - twice a day'
        const { store, texts } = fakeStore({ Garden: edited })
        const written = await writeInPlaceOrJournal(store, { document: 'Garden', block }, lines, journal)
        expect(written).toEqual({ where: 'journal', document: '2026-11-03', line: 1 })
        expect(texts.get('Garden')).toBe(edited)
        expect(texts.get('2026-11-03')).toBe('- [[Garden]]\n  - [ ] water the beans #bug\n    - twice a day\n')
    })
})
