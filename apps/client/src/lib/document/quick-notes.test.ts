import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    addQuickNote,
    adoptQuickNotes,
    getQuickNotes,
    type QuickNote,
    removeQuickNotes,
    resetQuickNotes,
    discardQuickNotes,
    sanitizeQuickNotes,
    setQuickNoteDiscardHandler,
    setQuickNotes,
    subscribeQuickNotes,
    unionQuickNotes,
} from './quick-notes'

const note = (id: string, createdAt: number, text = id): QuickNote => ({ id, text, createdAt })

function persistSpy() {
    return { add: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) }
}

beforeEach(() => resetQuickNotes())

describe('quick notes', () => {
    it('reads newest first by creation time, whatever order the backend hands them over in', () => {
        // A CRDT merge of concurrent inserts orders the array arbitrarily (ADR 0078), so the
        // order shown is derived from the timestamp, never from list position.
        setQuickNotes([note('a', 100), note('c', 300), note('b', 200)], persistSpy())
        expect(getQuickNotes().map((n) => n.id)).toEqual(['c', 'b', 'a'])
    })

    it('adds a trimmed note with a fresh id and the moment it was written, and persists that one note', async () => {
        const persist = persistSpy()
        setQuickNotes([], persist)
        vi.useFakeTimers({ now: 1_700_000_000_000 })
        try {
            const added = await addQuickNote('  Ring the dentist \n')
            expect(added).not.toBeNull()
            expect(added?.text).toBe('Ring the dentist')
            expect(added?.createdAt).toBe(1_700_000_000_000)
            expect(added?.id).toMatch(/\S/)
            expect(getQuickNotes()).toEqual([added])
            expect(persist.add).toHaveBeenCalledWith(added)
        } finally {
            vi.useRealTimers()
        }
    })

    it('keeps an explicit moment of writing: a share that waited behind an unlock lands under its own day', async () => {
        const persist = persistSpy()
        setQuickNotes([], persist)
        const added = await addQuickNote('Shared earlier', { createdAt: 1_600_000_000_000 })
        expect(added?.createdAt).toBe(1_600_000_000_000)
        expect(persist.add).toHaveBeenCalledWith(added)
    })

    it('files a note under a concept, and under nothing for a name that is not one line of text', async () => {
        const persist = persistSpy()
        setQuickNotes([], persist)
        expect((await addQuickNote('beans', { under: ' Shopping ' }))?.under).toBe('Shopping')
        expect(await addQuickNote('bread', { under: '  ' })).not.toHaveProperty('under')
        expect(await addQuickNote('milk', { under: 'two\nlines' })).not.toHaveProperty('under')
        expect(await addQuickNote('eggs', { under: null })).not.toHaveProperty('under')
    })

    it('keeps the concept of a stored note and drops one that is not a name', () => {
        const stored = sanitizeQuickNotes([
            { id: 'a', text: 'beans', createdAt: 1, under: 'Shopping' },
            { id: 'b', text: 'bread', createdAt: 2, under: 7 },
            { id: 'c', text: 'milk', createdAt: 3 },
        ])
        expect(stored).toEqual([
            { id: 'a', text: 'beans', createdAt: 1, under: 'Shopping' },
            { id: 'b', text: 'bread', createdAt: 2 },
            { id: 'c', text: 'milk', createdAt: 3 },
        ])
    })

    it('records the device that wrote a note, which alone moves it into the journal later', async () => {
        const persist = persistSpy()
        setQuickNotes([], persist)
        const added = await addQuickNote('water the beans', { device: 'device-a' })
        expect(added?.device).toBe('device-a')
        expect(persist.add).toHaveBeenCalledWith(added)
        expect(await addQuickNote('fix the gate')).not.toHaveProperty('device')
    })

    it('keeps the id it is given, so a note handed over from another page is the same note', async () => {
        setQuickNotes([], persistSpy())
        expect((await addQuickNote('water the beans', { id: 'note-1' }))?.id).toBe('note-1')
    })

    it('keeps the device of a stored note and drops one that is not a name', () => {
        expect(
            sanitizeQuickNotes([
                { id: 'a', text: 'beans', createdAt: 1, device: 'device-a' },
                { id: 'b', text: 'bread', createdAt: 2, device: 7 },
                { id: 'c', text: 'milk', createdAt: 3, device: ' ' },
            ]),
        ).toEqual([
            { id: 'a', text: 'beans', createdAt: 1, device: 'device-a' },
            { id: 'b', text: 'bread', createdAt: 2 },
            { id: 'c', text: 'milk', createdAt: 3 },
        ])
    })

    it('tells the graph which notes were discarded, and says nothing for a plain removal', async () => {
        setQuickNotes([], persistSpy())
        const kept = await addQuickNote('beans')
        const thrown = await addQuickNote('bread')
        const heard: string[][] = []
        setQuickNoteDiscardHandler((notes) => heard.push(notes.map((n) => n.text)))
        await removeQuickNotes([kept!.id])
        expect(heard).toEqual([])
        await discardQuickNotes([thrown!.id, 'no-such-note'])
        expect(heard).toEqual([['bread']])
        expect(getQuickNotes()).toEqual([])
    })

    it('refuses a blank note without touching the backend', async () => {
        const persist = persistSpy()
        setQuickNotes([], persist)
        expect(await addQuickNote('   \n\t')).toBeNull()
        expect(getQuickNotes()).toEqual([])
        expect(persist.add).not.toHaveBeenCalled()
    })

    it('keeps inner line breaks (a multi-line note is one note)', async () => {
        setQuickNotes([], persistSpy())
        const added = await addQuickNote('first line\nsecond line')
        expect(added?.text).toBe('first line\nsecond line')
    })

    it('removes by id, only the ids asked for, and persists exactly those', async () => {
        const persist = persistSpy()
        setQuickNotes([note('a', 1), note('b', 2), note('c', 3)], persist)
        await removeQuickNotes(['a', 'c', 'never-existed'])
        expect(getQuickNotes().map((n) => n.id)).toEqual(['b'])
        expect(persist.remove).toHaveBeenCalledWith(['a', 'c'])
    })

    it('removing nothing that exists writes nothing', async () => {
        const persist = persistSpy()
        setQuickNotes([note('a', 1)], persist)
        await removeQuickNotes(['zzz'])
        expect(persist.remove).not.toHaveBeenCalled()
    })

    it('rolls back and rethrows when the backend refuses an add', async () => {
        const persist = persistSpy()
        persist.add.mockRejectedValue(new Error('offline'))
        setQuickNotes([note('a', 1)], persist)
        await expect(addQuickNote('new')).rejects.toThrow('offline')
        expect(getQuickNotes().map((n) => n.id)).toEqual(['a'])
    })

    it('rolls back and rethrows when the backend refuses a remove', async () => {
        const persist = persistSpy()
        persist.remove.mockRejectedValue(new Error('read-only'))
        setQuickNotes([note('a', 1)], persist)
        await expect(removeQuickNotes(['a'])).rejects.toThrow('read-only')
        expect(getQuickNotes().map((n) => n.id)).toEqual(['a'])
    })

    it('notifies subscribers on every change, immediately on subscribe, sorted', async () => {
        const seen: string[][] = []
        setQuickNotes([note('a', 1)], persistSpy())
        const unsubscribe = subscribeQuickNotes((notes) => seen.push(notes.map((n) => n.id)))
        await addQuickNote('b')
        adoptQuickNotes([note('a', 1), note('z', 9)])
        unsubscribe()
        adoptQuickNotes([])
        expect(seen[0]).toEqual(['a'])
        expect(seen[1]?.[1]).toBe('a')
        expect(seen[2]).toEqual(['z', 'a'])
        expect(seen).toHaveLength(3)
    })

    it('adopting an identical list is silent', () => {
        const listener = vi.fn()
        setQuickNotes([note('a', 1)], persistSpy())
        subscribeQuickNotes(listener)
        adoptQuickNotes([note('a', 1)])
        expect(listener).toHaveBeenCalledTimes(1)
    })

    it('a refused add takes only its own note off the list, not one added while it was in flight', async () => {
        let refuse!: (error: Error) => void
        const writes = [new Promise<void>((_, reject) => (refuse = reject)), Promise.resolve()]
        setQuickNotes([], { add: () => writes.shift()!, remove: async () => {} })
        const first = addQuickNote('water the beans')
        await addQuickNote('mend the shed door')
        refuse(new Error('offline'))
        await expect(first).rejects.toThrow('offline')
        expect(getQuickNotes().map((held) => held.text)).toEqual(['mend the shed door'])
    })

    it('a refused removal brings back only what it removed, and keeps a note added meanwhile', async () => {
        let refuse!: (error: Error) => void
        const refused = new Promise<void>((_, reject) => (refuse = reject))
        setQuickNotes([note('a', 1), note('b', 2)], { add: async () => {}, remove: () => refused })
        const removing = removeQuickNotes(['a'])
        await addQuickNote('mend the shed door')
        refuse(new Error('offline'))
        await expect(removing).rejects.toThrow('offline')
        expect(getQuickNotes().map((held) => held.id).filter((id) => id === 'a' || id === 'b').sort()).toEqual(['a', 'b'])
        expect(getQuickNotes()).toHaveLength(3)
    })
})

describe('unionQuickNotes', () => {
    it('adds only the incoming notes whose id the existing list lacks, keeping the existing spelling', () => {
        expect(unionQuickNotes([note('a', 1, 'mine')], [note('a', 9, 'theirs'), note('b', 2)])).toEqual([note('a', 1, 'mine'), note('b', 2)])
    })
})

describe('sanitizeQuickNotes', () => {
    it('keeps well-formed notes, trims text, drops the malformed and dedupes by id', () => {
        expect(
            sanitizeQuickNotes([
                { id: 'a', text: ' keep ', createdAt: 1 },
                { id: 'a', text: 'duplicate id', createdAt: 2 },
                { id: 'b', text: '   ', createdAt: 3 },
                { id: 'c', text: 'no time' },
                { id: '', text: 'no id', createdAt: 4 },
                { id: 'd', text: 'bad time', createdAt: Number.NaN },
                'not an object',
                null,
                { id: 'e', text: 'fine', createdAt: 5, extra: 'ignored' },
            ]),
        ).toEqual([
            { id: 'a', text: 'keep', createdAt: 1 },
            { id: 'e', text: 'fine', createdAt: 5 },
        ])
    })

    it('reads anything that is not an array as no notes', () => {
        expect(sanitizeQuickNotes(undefined)).toEqual([])
        expect(sanitizeQuickNotes({ id: 'a' })).toEqual([])
        expect(sanitizeQuickNotes('[]')).toEqual([])
    })
})
