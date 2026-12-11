import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FolderTreeAdapter } from './folder-tree-adapter'
import { createMemoryTreeAdapter } from './memory-tree-adapter'
import { type PlainConflict, createPlainFolderStore } from './plain-folder-store'

/** A folder with a store over it that saves only when asked (ADR 0235). */
function folder(seed: Record<string, string>) {
    let t = 1000
    const tree = createMemoryTreeAdapter({ now: () => (t += 1000), seed })
    const writes: string[] = []
    const counted: FolderTreeAdapter = {
        ...tree,
        write: async (path, bytes, expected) => {
            writes.push(path)
            return tree.write(path, bytes, expected)
        },
    }
    const conflicts: PlainConflict[] = []
    const store = createPlainFolderStore(counted, { saveAsYouType: false, onConflict: (c) => conflicts.push(c) })
    const textOf = async (path: string) => new TextDecoder().decode((await tree.read(path)).bytes)
    const openReady = async (path: string) => {
        const doc = store.open(path)
        await store.whenReady(path)
        return doc
    }
    const outside = (path: string, text: string) => tree.write(path, new TextEncoder().encode(text))
    return { tree, store, writes, conflicts, textOf, openReady, outside }
}

describe('PlainFolderStore: saving when the person saves', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('keeps an edit unsaved however long it waits, and writes it on a save', async () => {
        const { store, openReady, writes, textOf } = folder({ 'beans.md': 'beans\r\n' })
        const doc = await openReady('beans.md')
        doc.applyChange({ from: 5, to: 5, insert: ' and peas' })
        await vi.advanceTimersByTimeAsync(60_000)
        expect(writes).toEqual([])
        expect(store.unsavedPaths()).toEqual(['beans.md'])
        await store.flushDocument('beans.md')
        expect(await textOf('beans.md')).toBe('beans and peas\r\n')
        expect(store.unsavedPaths()).toEqual([])
    })

    it('counts a file as unsaved only while its text differs from what was saved', async () => {
        const { store, openReady } = folder({ 'beans.md': 'beans' })
        const doc = await openReady('beans.md')
        doc.applyChange({ from: 5, to: 5, insert: '!' })
        expect(store.stateOf('beans.md')?.dirty).toBe(true)
        doc.applyChange({ from: 5, to: 6, insert: '' })
        expect(store.stateOf('beans.md')?.dirty).toBe(false)
        doc.applyChange({ from: 5, to: 5, insert: '?' })
        await store.flushDocument('beans.md')
        doc.applyChange({ from: 6, to: 6, insert: '!' })
        doc.applyChange({ from: 6, to: 7, insert: '' })
        expect(store.stateOf('beans.md')?.dirty).toBe(false)
    })

    it('saves every unsaved file at once and leaves the others alone', async () => {
        const { store, openReady, writes } = folder({ 'beans.md': 'a', 'peas.md': 'b', 'leeks.md': 'c' })
        ;(await openReady('beans.md')).applyChange({ from: 1, to: 1, insert: '1' })
        ;(await openReady('peas.md')).applyChange({ from: 1, to: 1, insert: '2' })
        await openReady('leeks.md')
        await store.flushAll()
        expect(writes.sort()).toEqual(['beans.md', 'peas.md'])
    })

    it('reverts a file to the text last saved and tells its editor', async () => {
        const { store, openReady, writes } = folder({ 'beans.md': 'beans' })
        const doc = await openReady('beans.md')
        const seen: string[] = []
        doc.subscribe((text) => seen.push(text))
        doc.applyChange({ from: 5, to: 5, insert: ' gone' })
        store.revert('beans.md')
        expect(doc.getText()).toBe('beans')
        expect(seen.at(-1)).toBe('beans')
        expect(store.unsavedPaths()).toEqual([])
        expect(writes).toEqual([])
    })

    it('neither a hide nor closing the folder nor a move in the tree saves', async () => {
        const { store, openReady, writes } = folder({ 'beans.md': 'beans' })
        ;(await openReady('beans.md')).applyChange({ from: 5, to: 5, insert: '!' })
        await store.settleUnder('')
        store.moved('beans.md', 'kept/beans.md')
        expect(store.stateOf('kept/beans.md')?.dirty).toBe(true)
        await store.dispose()
        expect(writes).toEqual([])
    })

    it('reloads a file another program changed when it has no unsaved edits, and asks when it has', async () => {
        const { store, openReady, conflicts, outside } = folder({ 'beans.md': 'beans', 'peas.md': 'peas' })
        const beans = await openReady('beans.md')
        const peas = await openReady('peas.md')
        peas.applyChange({ from: 4, to: 4, insert: ' mine' })
        await outside('beans.md', 'beans theirs')
        await outside('peas.md', 'peas theirs')
        await store.reconcile()
        expect(beans.getText()).toBe('beans theirs')
        expect(conflicts.map((c) => c.path)).toEqual(['peas.md'])
    })

    it('gives back what a copy kept, unsaved, over the file it was based on', async () => {
        const { store, openReady, writes } = folder({ 'beans.md': 'beans\r\n' })
        const doc = await openReady('beans.md')
        expect(store.restoreUnsaved('beans.md', 'beans kept\n', 'beans\n')).toBe(true)
        expect(doc.getText()).toBe('beans kept\n')
        expect(store.unsavedOf('beans.md')).toEqual({ text: 'beans kept\n', base: 'beans\n' })
        expect(writes).toEqual([])
    })

    it('asks which to keep when the file changed since the copy was made', async () => {
        const { store, openReady, conflicts } = folder({ 'beans.md': 'beans from elsewhere' })
        await openReady('beans.md')
        store.restoreUnsaved('beans.md', 'beans kept', 'beans')
        expect(conflicts).toEqual([{ path: 'beans.md', diskText: 'beans from elsewhere', bufferText: 'beans kept' }])
    })

    it('names no unsaved text for a file with none', async () => {
        const { store, openReady } = folder({ 'beans.md': 'beans' })
        await openReady('beans.md')
        expect(store.unsavedOf('beans.md')).toBeNull()
        expect(store.unsavedOf('missing.md')).toBeNull()
    })
})
