import { describe, expect, it } from 'vitest'

import { drainHeldQuickNotes, type DrainDeps, movesNote } from './quick-note-drain'
import { drainLock, placedLog, thisDevice } from './quick-note-outbox'
import type { PlacedQuickNote } from './quick-note-place'
import type { QuickNote } from './quick-notes'

/** A `localStorage` stand-in. */
function memoryStorage() {
    const items = new Map<string, string>()
    return {
        items,
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
    }
}

/** The held list, a journal that counts what it was given, and a drain's dependencies over them. */
function world(notes: QuickNote[], options: { device?: string; lock?: DrainDeps['lock']; storage?: ReturnType<typeof memoryStorage> } = {}) {
    const held = [...notes]
    const journal = new Map<string, number>()
    const storage = options.storage ?? memoryStorage()
    const failing = new Set<string>()
    const deps = (): DrainDeps => ({
        device: options.device ?? 'device-a',
        held: {
            list: () => [...held],
            async remove(ids) {
                await Promise.resolve()
                for (const id of ids) {
                    const at = held.findIndex((note) => note.id === id)
                    if (at >= 0) held.splice(at, 1)
                }
            },
        },
        async place(note): Promise<PlacedQuickNote> {
            // A write takes a moment, so two drains at once interleave here.
            await new Promise((resolve) => setTimeout(resolve, 1))
            if (failing.has(note.id)) throw new Error('This graph cannot create a journal entry.')
            journal.set(note.id, (journal.get(note.id) ?? 0) + 1)
            return { id: note.id, document: '2026-12-10', line: 0, fingerprint: null, concept: note.under ?? null }
        },
        stored: async () => {},
        inJournal: async (note) => (journal.get(note.id) ?? 0) > 0,
        log: placedLog('graph-1', storage),
        lock: options.lock ?? drainLock('graph-1', undefined),
    })
    return { held, journal, deps, failing, storage }
}

const note = (id: string, createdAt: number, device?: string): QuickNote => ({ id, text: `note ${id}`, createdAt, ...(device ? { device } : {}) })

describe('drainHeldQuickNotes', () => {
    it('moves every note this device wrote into the journal, oldest first, and empties the held list of them', async () => {
        const { held, journal, deps } = world([note('b', 2, 'device-a'), note('a', 1, 'device-a')])
        const outcome = await drainHeldQuickNotes(deps())
        expect(outcome.placed.map((placed) => placed.id)).toEqual(['a', 'b'])
        expect(Object.fromEntries(journal)).toEqual({ a: 1, b: 1 })
        expect(held).toEqual([])
    })

    it("leaves another device's notes held: only the device that wrote a note moves it", async () => {
        const { held, journal, deps } = world([note('mine', 1, 'device-a'), note('theirs', 2, 'device-b')])
        await drainHeldQuickNotes(deps())
        expect([...journal.keys()]).toEqual(['mine'])
        expect(held.map((n) => n.id)).toEqual(['theirs'])
    })

    it('moves a note held from before notes named their device', async () => {
        const { journal, deps } = world([note('old', 1)])
        await drainHeldQuickNotes(deps())
        expect(journal.get('old')).toBe(1)
        expect(movesNote(note('old', 1), 'any-device')).toBe(true)
    })

    it('stops at a note the journal refuses and keeps it and every later one held', async () => {
        const { held, journal, deps, failing } = world([note('a', 1, 'device-a'), note('b', 2, 'device-a'), note('c', 3, 'device-a')])
        failing.add('b')
        const outcome = await drainHeldQuickNotes(deps())
        expect(outcome.failed?.note.id).toBe('b')
        expect(outcome.failed?.error.message).toMatch(/cannot create a journal entry/)
        expect([...journal.keys()]).toEqual(['a'])
        expect(held.map((n) => n.id)).toEqual(['b', 'c'])
    })

    it('removes without writing again a note it wrote before the tab closed', async () => {
        const storage = memoryStorage()
        const log = placedLog('graph-1', storage)
        log.set('written', 'written')
        const { held, journal, deps } = world([note('written', 1, 'device-a')], { storage })
        await drainHeldQuickNotes(deps())
        expect(journal.size).toBe(0)
        expect(held).toEqual([])
    })

    it('writes a note whose write began before the tab closed only when the entry does not hold it', async () => {
        const storage = memoryStorage()
        const log = placedLog('graph-1', storage)
        log.set('stored', 'writing')
        log.set('lost', 'writing')
        const { held, journal, deps } = world([note('stored', 1, 'device-a'), note('lost', 2, 'device-a')], { storage })
        // The first write reached the entry before the tab closed; the second did not.
        journal.set('stored', 1)
        await drainHeldQuickNotes(deps())
        expect(Object.fromEntries(journal)).toEqual({ stored: 1, lost: 1 })
        expect(held).toEqual([])
    })

    it('writes each note once when two drains run at once on one device (two tabs, or the Quick Note page beside the workspace)', async () => {
        const storage = memoryStorage()
        const lock = drainLock('graph-1', undefined)
        const { journal, deps } = world([note('a', 1, 'device-a'), note('b', 2, 'device-a'), note('c', 3)], { storage, lock })
        await Promise.all([drainHeldQuickNotes(deps()), drainHeldQuickNotes(deps())])
        expect(Object.fromEntries(journal)).toEqual({ a: 1, b: 1, c: 1 })
    })

    it('writes them twice without the lock, which is why the drain takes it', async () => {
        const { journal, deps } = world([note('a', 1, 'device-a')], { lock: (work) => work() })
        await Promise.all([drainHeldQuickNotes(deps()), drainHeldQuickNotes(deps())])
        expect(journal.get('a')).toBe(2)
    })

    it('does not write a note again from a tab that has not heard another tab remove it', async () => {
        // Two tabs of one browser share the record and the lock, and each has its own copy of the
        // held list: the second hears the first's removal only through the relay.
        const storage = memoryStorage()
        const lock = drainLock('graph-1', undefined)
        const first = world([note('a', 1, 'device-a')], { storage, lock })
        const second = world([note('a', 1, 'device-a')], { storage, lock })
        await drainHeldQuickNotes(first.deps())
        // The first tab drains again (its next Add), with nothing held in its own copy.
        await drainHeldQuickNotes(first.deps())
        await drainHeldQuickNotes({ ...second.deps(), place: first.deps().place, inJournal: first.deps().inJournal })
        expect(first.journal.get('a')).toBe(1)
        expect(second.held).toEqual([])
    })
})

describe('the outbox records', () => {
    it('keeps one device id for the browser', () => {
        const storage = memoryStorage()
        const first = thisDevice(storage)
        expect(first).toMatch(/\S/)
        expect(thisDevice(storage)).toBe(first)
    })

    it('gives a page whose storage refuses an id of its own for as long as it lives', () => {
        const refusing = {
            getItem: () => {
                throw new Error('denied')
            },
            setItem: () => {
                throw new Error('denied')
            },
            removeItem: () => {},
        }
        expect(thisDevice(refusing)).toBe(thisDevice(refusing))
    })

    it('forgets what it did with a note only once the note is no longer held and a week has passed', () => {
        const storage = memoryStorage()
        let now = Date.UTC(2026, 11, 10)
        const log = placedLog('graph-1', storage, () => now)
        log.set('gone', 'written')
        log.set('still-held', 'writing')
        log.forget(['still-held'])
        expect(log.state('gone')).toBe('written')
        now += 6 * 24 * 60 * 60 * 1000
        log.forget(['still-held'])
        expect(log.state('gone')).toBe('written')
        now += 2 * 24 * 60 * 60 * 1000
        log.forget(['still-held'])
        expect(log.state('gone')).toBeNull()
        expect(log.state('still-held')).toBe('writing')
    })

    it('keeps the placed ids per graph', () => {
        const storage = memoryStorage()
        placedLog('graph-1', storage).set('a', 'written')
        expect(placedLog('graph-1', storage).state('a')).toBe('written')
        expect(placedLog('graph-2', storage).state('a')).toBeNull()
    })

    it('runs one drain at a time through the Web Locks API when the browser has it', async () => {
        const names: string[] = []
        const locks = {
            request<T>(name: string, callback: () => Promise<T>) {
                names.push(name)
                return callback()
            },
        }
        await drainLock('graph-1', locks)(async () => 'done')
        expect(names).toEqual(['etherpk:quick-note-drain:graph-1'])
    })
})
