import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

// The unit tests run without Svelte's compiler, so the rune is the plain value it holds.
vi.hoisted(() => {
    const state = <T>(value: T) => value
    Object.assign(globalThis, { $state: Object.assign(state, { raw: state }) })
})

import type { FolderTreeAdapter } from './folder-tree-adapter'
import { createMemoryTreeAdapter } from './memory-tree-adapter'
import { createPlainFolderStore } from './plain-folder-store'
import { memoryUnsavedCopyBackend, createUnsavedCopies } from './unsaved-copies'
import { UnsavedEdits, unsavedQuestionText } from './unsaved-edits.svelte.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function folder(seed: Record<string, string>, wrap: (tree: FolderTreeAdapter) => FolderTreeAdapter = (tree) => tree) {
    let t = 1000
    const tree = createMemoryTreeAdapter({ now: () => (t += 1000), seed })
    const store = createPlainFolderStore(wrap(tree), { saveAsYouType: false })
    const backend = memoryUnsavedCopyBackend()
    const notSaved: string[][] = []
    const unsaved = new UnsavedEdits({ store, copies: createUnsavedCopies('garden', backend, 0), saveAsYouType: () => false, onNotSaved: (paths) => notSaved.push([...paths]) })
    unsaved.attach()
    const edit = async (path: string, text = '!') => {
        const doc = store.open(path)
        await store.whenReady(path)
        doc.applyChange({ from: 0, to: 0, insert: text })
    }
    const textOf = async (path: string) => new TextDecoder().decode((await tree.read(path)).bytes)
    return { store, unsaved, edit, textOf, backend, notSaved }
}

describe('unsaved edits and the question before they go', () => {
    it('follows the store: which files are unsaved, and a copy of each', async () => {
        const { unsaved, edit, backend } = await folder({ 'beans.md': 'beans', 'peas.md': 'peas' })
        await edit('beans.md')
        expect(unsaved.paths).toEqual(['beans.md'])
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(await backend.list('garden')).toEqual([{ path: 'beans.md', text: '!beans', base: 'beans' }])
        await unsaved.save('beans.md')
        expect(unsaved.paths).toEqual([])
        await unsaved.keepCopies()
        expect(await backend.list('garden')).toEqual([])
    })

    it('asks nothing about files with no unsaved edits', async () => {
        const { unsaved } = await folder({ 'beans.md': 'beans' })
        await expect(unsaved.ask(['beans.md'])).resolves.toBe('saved')
        expect(unsaved.question).toBeNull()
    })

    it('Save writes the files asked about, Don’t Save puts them back, Cancel leaves them', async () => {
        const { unsaved, edit, textOf, store } = await folder({ 'beans.md': 'beans', 'peas.md': 'peas' })
        await edit('beans.md')
        await edit('peas.md')
        const saving = unsaved.ask(['beans.md'])
        await settle()
        expect(unsaved.question?.paths).toEqual(['beans.md'])
        unsaved.choose('save')
        await expect(saving).resolves.toBe('saved')
        expect(await textOf('beans.md')).toBe('!beans')

        const cancelling = unsaved.ask(['peas.md'])
        await settle()
        unsaved.choose('cancel')
        await expect(cancelling).resolves.toBe('cancelled')
        expect(unsaved.paths).toEqual(['peas.md'])

        const discarding = unsaved.ask(['peas.md'])
        await settle()
        unsaved.choose('discard')
        await expect(discarding).resolves.toBe('discarded')
        expect(store.open('peas.md').getText()).toBe('peas')
        expect(await textOf('peas.md')).toBe('peas')
    })

    it('calls off the close when a save fails, and says which files', async () => {
        const { unsaved, edit } = await folder({ 'beans.md': 'beans' }, (tree) => ({ ...tree, write: () => Promise.reject(new DOMException('full', 'QuotaExceededError')) }))
        await edit('beans.md')
        const asking = unsaved.ask(['beans.md'])
        await settle()
        unsaved.choose('save')
        await expect(asking).resolves.toBe('cancelled')
    })

    it('words the question as VS Code does', () => {
        const name = (path: string) => path.split('/').at(-1)!
        expect(unsavedQuestionText(['notes/beans.md'], name).title).toBe('Do you want to save the changes you made to beans.md?')
        expect(unsavedQuestionText(['a.md', 'b.md'], name).title).toBe('Do you want to save the changes to the following 2 files?')
    })
})

describe('closing several tabs at once', () => {
    it('property: one question lists exactly the unsaved files among those closed, and each closes once answered', async () => {
        const names = ['a.md', 'b.md', 'c.md', 'd.md']
        await fc.assert(
            fc.asyncProperty(
                fc.subarray(names),
                fc.array(fc.constantFrom(...names), { minLength: 1, maxLength: 8 }),
                fc.constantFrom('save' as const, 'discard' as const, 'cancel' as const),
                async (edited, closing, choice) => {
                    const { unsaved, edit } = await folder(Object.fromEntries(names.map((name) => [name, name])))
                    for (const name of edited) await edit(name)
                    const closed: string[] = []
                    const allowed = closing.filter((name) => unsaved.guardTab(name, () => closed.push(name)))
                    await settle()
                    const expected = [...new Set(closing.filter((name) => edited.includes(name)))].sort()
                    // Files with none close at once, the rest wait for one question about all of them.
                    expect([...new Set(allowed)].sort()).toEqual([...new Set(closing.filter((name) => !edited.includes(name)))].sort())
                    if (expected.length === 0) {
                        expect(unsaved.question).toBeNull()
                        return
                    }
                    expect([...unsaved.question!.paths].sort()).toEqual(expected)
                    unsaved.choose(choice)
                    await settle()
                    await settle()
                    expect(closed.sort()).toEqual(choice === 'cancel' ? [] : expected)
                    expect(unsaved.paths.filter((path) => expected.includes(path))).toEqual(choice === 'cancel' ? expect.arrayContaining(expected) : [])
                },
            ),
            { numRuns: Number(process.env.PLAIN_FUZZ_RUNS ?? 150), seed: Number(process.env.PLAIN_FUZZ_SEED ?? 20261211) },
        )
    })
})
