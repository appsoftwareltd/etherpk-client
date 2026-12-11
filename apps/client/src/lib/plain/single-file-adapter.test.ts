import { describe, expect, it } from 'vitest'

import { isNotFound } from './folder-tree-adapter'
import { createPlainFolderStore } from './plain-folder-store'
import fc from 'fast-check'

import { NeedsFolderError, browserSingleFile, createSingleFileAdapter, createSingleFilesAdapter, freeName } from './single-file-adapter'

/** A file handle as the browser hands one over: its own bytes, and nothing about where it is. */
function fileHandle(name: string, text: string) {
    let bytes = new TextEncoder().encode(text)
    let modified = 1000
    const handle = {
        kind: 'file',
        name,
        getFile: async () => new File([bytes], name, { lastModified: modified }),
        createWritable: async () => ({
            write: async (next: Uint8Array<ArrayBuffer>) => {
                bytes = next
                modified += 1000
            },
            close: async () => {},
        }),
    } as unknown as FileSystemFileHandle
    return { handle, text: () => new TextDecoder().decode(bytes) }
}

describe('one file opened on its own', () => {
    it('is the whole of what can be listed, read and found', async () => {
        const tree = createSingleFileAdapter(browserSingleFile(fileHandle('watering.md', '# Watering\n').handle))
        expect(await tree.list('')).toEqual([{ name: 'watering.md', kind: 'file' }])
        expect(await tree.stat('watering.md')).toMatchObject({ kind: 'file', size: 11 })
        expect(await tree.stat('soil.md')).toBeNull()
        expect(await tree.canonicalPath('watering.md')).toBe('watering.md')
        expect(new TextDecoder().decode((await tree.read('watering.md')).bytes)).toBe('# Watering\n')
        await expect(tree.read('images/bed.png')).rejects.toSatisfy(isNotFound)
        await expect(tree.list('images')).rejects.toSatisfy(isNotFound)
    })

    it('writes over a file expected to be gone only while it is still gone', async () => {
        let there = true
        const written: string[] = []
        const tree = createSingleFileAdapter({
            name: 'watering.md',
            stat: async () => {
                if (!there) throw new DOMException('gone', 'NotFoundError')
                return { lastModified: 1, size: 1 }
            },
            read: async () => ({ bytes: new Uint8Array(), lastModified: 1, size: 0 }),
            write: async (bytes) => {
                written.push(new TextDecoder().decode(bytes))
                return { lastModified: 2, size: bytes.length }
            },
        })
        // Restore after the file was deleted, and it came back meanwhile: refused, as a moved file is.
        await expect(tree.write('watering.md', new TextEncoder().encode('mine'), 'absent')).rejects.toMatchObject({ name: 'NoModificationAllowedError' })
        there = false
        await tree.write('watering.md', new TextEncoder().encode('mine'), 'absent')
        expect(written).toEqual(['mine'])
    })

    it('saves the file, and refuses everything beside it with the way to get it', async () => {
        const file = fileHandle('watering.md', '# Watering\n')
        const tree = createSingleFileAdapter(browserSingleFile(file.handle))
        await tree.write('watering.md', new TextEncoder().encode('# Watering\n\nBeds.\n'))
        expect(file.text()).toBe('# Watering\n\nBeds.\n')

        await expect(tree.write('soil.md', new Uint8Array())).rejects.toThrow(NeedsFolderError)
        await expect(tree.createDirectory('.etherpk')).rejects.toThrow('Open the folder to keep anything beside this file.')
        await expect(tree.remove('watering.md')).rejects.toThrow(NeedsFolderError)
        await expect(tree.move('watering.md', 'hoses.md')).rejects.toThrow(NeedsFolderError)
    })

    it('is edited through the same store a folder’s files are, with the same check before a save', async () => {
        const file = fileHandle('watering.md', 'Beds.\r\nFence.\r\n')
        const store = createPlainFolderStore(createSingleFileAdapter(browserSingleFile(file.handle)), { autosaveMs: 400 })
        const document = store.open('watering.md')
        await store.whenReady('watering.md')
        document.applyChange({ from: 0, to: 4, insert: 'Rows' })
        await store.flushDocument('watering.md')
        expect(file.text()).toBe('Rows.\r\nFence.\r\n')
    })
})

describe('files opened together, each on its own', () => {
    it('are each listed, read and written, and a second file of one name gets a number', async () => {
        const first = fileHandle('notes.md', 'one')
        const second = fileHandle('notes.md', 'two')
        const tree = createSingleFilesAdapter([browserSingleFile(first.handle)])
        expect(tree.add(browserSingleFile(second.handle))).toBe('notes (2).md')
        expect(tree.add(browserSingleFile(fileHandle('plan.pdf', '%PDF').handle))).toBe('plan.pdf')
        expect((await tree.list('')).map((entry) => entry.name)).toEqual(['notes.md', 'notes (2).md', 'plan.pdf'])
        expect(new TextDecoder().decode((await tree.read('notes (2).md')).bytes)).toBe('two')
        await tree.write('notes (2).md', new TextEncoder().encode('two, changed'))
        expect([first.text(), second.text()]).toEqual(['one', 'two, changed'])
        await expect(tree.write('another.md', new TextEncoder().encode('x'))).rejects.toBeInstanceOf(NeedsFolderError)
    })

    it('property: a name given is never one already taken, and keeps its extension', () => {
        const name = fc.stringMatching(/^[a-z]{1,6}(\.[a-z]{1,4})?$/)
        fc.assert(fc.property(fc.array(name, { maxLength: 12 }), (names) => {
            const taken = new Set<string>()
            for (const one of names) {
                const free = freeName(one, (candidate) => taken.has(candidate))
                expect(taken.has(free)).toBe(false)
                const dot = one.lastIndexOf('.')
                if (dot > 0) expect(free.endsWith(one.slice(dot))).toBe(true)
                taken.add(free)
            }
        }), { seed: 20261211, numRuns: 300 })
    })
})

describe('a file whose folder the desktop app reached', () => {
    async function reached(readOnly = false) {
        const { createMemoryTreeAdapter } = await import('./memory-tree-adapter')
        const folder = createMemoryTreeAdapter({ now: () => 1000, seed: { 'watering.md': '![Beds](beds.svg)\n', 'beds.svg': '<svg/>', 'notes/peas.md': 'sow' } })
        const tree = createSingleFilesAdapter([browserSingleFile(fileHandle('shopping.md', '- soap\n').handle)])
        const name = tree.addReach('Garden', folder, readOnly)
        return { tree, folder, name }
    }

    it('is a folder at the top of the tree, beside the files with none, and lists, reads and spells inside it', async () => {
        const { tree, name } = await reached()
        expect(name).toBe('Garden')
        expect(await tree.list('')).toEqual([{ name: 'shopping.md', kind: 'file' }, { name: 'Garden', kind: 'directory' }])
        expect((await tree.list('Garden')).map((entry) => entry.name).sort()).toEqual(['beds.svg', 'notes', 'watering.md'])
        expect(new TextDecoder().decode((await tree.read('Garden/beds.svg')).bytes)).toBe('<svg/>')
        expect(await tree.stat('Garden')).toEqual({ kind: 'directory' })
        expect(await tree.canonicalPath('Garden/notes/peas.md')).toBe('Garden/notes/peas.md')
        expect(await tree.canonicalPath('Garden/gone.md')).toBeNull()
    })

    it('writes the files there, and refuses a new one, a move and a removal with the way to get them', async () => {
        const { tree, folder } = await reached()
        await tree.write('Garden/notes/peas.md', new TextEncoder().encode('sow early'))
        expect(new TextDecoder().decode((await folder.read('notes/peas.md')).bytes)).toBe('sow early')
        await expect(tree.write('Garden/new.md', new TextEncoder().encode('x'))).rejects.toBeInstanceOf(NeedsFolderError)
        await expect(tree.createDirectory('Garden/beds')).rejects.toBeInstanceOf(NeedsFolderError)
        await expect(tree.createDirectory('Garden/notes')).resolves.toBeUndefined()
        await expect(tree.move('Garden/beds.svg', 'Garden/b.svg')).rejects.toBeInstanceOf(NeedsFolderError)
        await expect(tree.remove('Garden/beds.svg')).rejects.toBeInstanceOf(NeedsFolderError)
    })

    it('writes nothing in a Local Mirror', async () => {
        const { tree } = await reached(true)
        await expect(tree.write('Garden/watering.md', new TextEncoder().encode('x'))).rejects.toMatchObject({ name: 'NoModificationAllowedError' })
    })

    it('gives a second reach of the same name a number', async () => {
        const { tree } = await reached()
        const { createMemoryTreeAdapter } = await import('./memory-tree-adapter')
        expect(tree.addReach('Garden', createMemoryTreeAdapter({ now: () => 1, seed: {} }), false)).toBe('Garden (2)')
    })
})
