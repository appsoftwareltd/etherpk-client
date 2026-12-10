import { describe, expect, it } from 'vitest'

import type { DocumentCreatingStore } from './draft'
import { createQuickNoteDelivery, type QuickNoteDeliveryDeps } from './quick-note-delivery'
import { drainLock, placedLog } from './quick-note-outbox'
import type { QuickNote } from './quick-notes'
import { DocumentNotFoundError, type EditorDocument } from './types'

function memoryStorage() {
    const items = new Map<string, string>()
    return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
}

function setup(options: { unreachable?: string | null; refuse?: boolean; writing?: () => Promise<void> } = {}) {
    const texts = new Map<string, string>()
    const held: QuickNote[] = []
    const store: DocumentCreatingStore = {
        open(target): EditorDocument {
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
            await options.writing?.()
            if (options.refuse) throw new Error('refused')
            if (texts.has(date)) throw new Error('exists')
            texts.set(date, body)
            return date
        },
    }
    if (options.refuse) store.open = () => {
        throw new Error('This graph cannot create a journal entry.')
    }
    const discarded: string[] = []
    const remove = async (ids: readonly string[]) => {
        for (const id of ids) {
            const at = held.findIndex((n) => n.id === id)
            if (at >= 0) held.splice(at, 1)
        }
    }
    const deps: QuickNoteDeliveryDeps = {
        device: 'device-a',
        held: { list: () => [...held], remove },
        async discard(ids) {
            discarded.push(...ids)
            await remove(ids)
        },
        journal: () => ({ store, sameConcept: (c) => (name) => name.toLowerCase() === c.toLowerCase(), template: async () => null, dayOf: () => '2026-12-10' }),
        unreachable: async () => options.unreachable ?? null,
        stored: async () => {},
        log: placedLog('graph-1', memoryStorage()),
        lock: drainLock('graph-1', undefined),
    }
    return { texts, held, discarded, delivery: createQuickNoteDelivery(deps) }
}

const note = (id: string, extra: Partial<QuickNote> = {}): QuickNote => ({ id, text: `water the beans ${id}`, createdAt: 1, device: 'device-a', ...extra })

describe('createQuickNoteDelivery', () => {
    it('writes a held note into the journal and says where, under its concept', async () => {
        const { texts, held, delivery } = setup()
        held.push(note('a', { under: 'Garden' }))
        const delivered = await delivery.deliver(held[0])
        expect(delivered).toMatchObject({ kind: 'added', placed: { id: 'a', document: '2026-12-10', line: 1, concept: 'Garden' } })
        expect(texts.get('2026-12-10')).toBe('- [[Garden]]\n  - water the beans a\n')
        expect(held).toEqual([])
    })

    it('keeps the note held, and tries nothing, while the journal cannot be reached', async () => {
        const { texts, held, delivery } = setup({ unreachable: 'offline' })
        held.push(note('a'))
        expect(await delivery.deliver(held[0])).toEqual({ kind: 'held', why: 'offline' })
        expect(texts.size).toBe(0)
        expect(held).toHaveLength(1)
    })

    it('keeps the note held when the journal refuses the write', async () => {
        const { held, delivery } = setup({ refuse: true })
        held.push(note('a'))
        expect(await delivery.deliver(held[0])).toMatchObject({ kind: 'held' })
        expect(held).toHaveLength(1)
    })

    it('reports a note added while another drain ran, which that drain moved, as added', async () => {
        const { held, delivery } = setup()
        held.push(note('a'), note('b'))
        const [first, second] = await Promise.all([delivery.deliver(held[0]), delivery.deliver(held[1])])
        expect([first.kind, second.kind]).toEqual(['added', 'added'])
    })

    it('deletes a held note no drain is writing, and says so', async () => {
        const { texts, held, discarded, delivery } = setup({ unreachable: 'offline' })
        held.push(note('a'))
        expect(await delivery.discard(held[0])).toBe('deleted')
        expect(discarded).toEqual(['a'])
        expect(texts.size).toBe(0)
    })

    it('waits for a drain writing the note, and then leaves it in the journal with its files', async () => {
        let began!: () => void
        const writing = new Promise<void>((resolve) => (began = resolve))
        let finish!: () => void
        const { texts, held, discarded, delivery } = setup({
            writing: () => {
                began()
                return new Promise((resolve) => (finish = resolve))
            },
        })
        held.push(note('a'))
        const delivered = delivery.deliver(held[0])
        await writing
        // Delete pressed while the note's write is under way.
        const deleted = delivery.discard(held[0])
        finish()
        expect((await delivered).kind).toBe('added')
        expect(await deleted).toBe('added')
        expect(discarded).toEqual([])
        expect(texts.get('2026-12-10')).toBe('- water the beans a\n')
    })

    it("adds a note another device wrote only when asked to from this device", async () => {
        const { texts, held, delivery } = setup()
        held.push(note('theirs', { device: 'device-gone' }))
        await delivery.drain()
        expect(held).toHaveLength(1)
        expect(await delivery.addFromHere(held[0])).toMatchObject({ kind: 'added', placed: { id: 'theirs', document: '2026-12-10' } })
        expect(texts.get('2026-12-10')).toBe('- water the beans theirs\n')
        expect(held).toEqual([])
    })
})
