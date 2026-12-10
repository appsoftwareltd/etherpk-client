/**
 * The Protected Document wrapper over a real Folder graph store. The wrapper keeps one editor
 * document per name, so a name that moves to another document (its page renamed away, then the
 * name taken by a rename or a new page) must reach the document that holds it now, never the
 * one that left it.
 */
import { describe, expect, it } from 'vitest'

import { createFilesystemDocumentStore } from '../../storage/fs/filesystem-store'
import { createMemoryDirectoryAdapter } from '../../storage/fs/memory-adapter'
import { createProtectedDocumentStore } from './protected-store'

async function folderGraph() {
    const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
    await adapter.ensureSkeleton()
    const conflicts: string[] = []
    const inner = createFilesystemDocumentStore(adapter, { autosaveMs: 5, onConflict: (c) => conflicts.push(c.target) })
    await inner.scan()
    const store = createProtectedDocumentStore(inner, { encrypt: async (text) => text, decryptEnvelope: async (text) => text })
    /** Open `name` as an editor does, through the wrapper, once its file has been read. */
    const opened = async (name: string) => {
        const doc = store.open(name)
        await inner.whenReady(name)
        return doc
    }
    return { adapter, inner, store, opened, conflicts }
}

describe('a name a renamed page left, taken by another document', () => {
    it('opens the page that took it by a rename, with its own text', async () => {
        const { inner, opened } = await folderGraph()
        await inner.createPage('Garden', '- water the beans\n')
        expect((await opened('Garden')).getText()).toContain('water the beans')
        await inner.renamePage('Garden', 'Vegetable Garden', { strategy: 'rewrite' })
        await inner.createPage('Shed', '- dig the new beds\n')

        await inner.renamePage('Shed', 'Garden', { strategy: 'rewrite' })

        const garden = (await opened('Garden')).getText()
        expect(garden).toContain('dig the new beds')
        expect(garden).not.toContain('water the beans')
    })

    it('opens a new page made under it, with its own text', async () => {
        const { inner, opened } = await folderGraph()
        await inner.createPage('Garden', '- water the beans\n')
        await opened('Garden')
        await inner.renamePage('Garden', 'Vegetable Garden', { strategy: 'rewrite' })

        await inner.createPage('Garden', '- sow the carrots\n')

        expect((await opened('Garden')).getText()).toContain('sow the carrots')
    })

    it('saves typing into the page that took it to that page, with no conflict', async () => {
        const { adapter, inner, opened, conflicts } = await folderGraph()
        await inner.createPage('Garden', '- water the beans\n')
        await opened('Garden')
        await inner.renamePage('Garden', 'Vegetable Garden', { strategy: 'rewrite' })
        await inner.createPage('Shed', '- dig the new beds\n')
        await inner.renamePage('Shed', 'Garden', { strategy: 'rewrite' })

        const garden = await opened('Garden')
        garden.applyChange({ from: garden.getText().length, to: garden.getText().length, insert: '- and the peas\n' })
        await inner.flushAll()

        const file = (await adapter.read('pages', 'Garden.md')).text
        expect(file).toContain('dig the new beds')
        expect(file).toContain('and the peas')
        expect(file).not.toContain('water the beans')
        expect((await adapter.read('pages', 'Vegetable Garden.md')).text).toContain('water the beans')
        expect(conflicts).toEqual([])
    })

    it('keeps one editor document for a name while the same document holds it', async () => {
        const { inner, store, opened } = await folderGraph()
        await inner.createPage('Garden', '- water the beans\n')
        const first = await opened('Garden')
        await inner.createPage('Kitchen', '- bake bread\n')
        await inner.renamePage('Kitchen', 'Pantry', { strategy: 'rewrite' })

        expect(store.open('Garden')).toBe(first)
    })
})
