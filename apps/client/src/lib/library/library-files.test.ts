import { describe, expect, it, vi } from 'vitest'

import type { AssetByteReadiness } from '#lib/document/asset-delete.js'
import type { AssetReferenceDocument, AssetUsage } from '#lib/document/index-db.js'
import { assetNameFromRef } from '#lib/storage/fs/asset-store.js'
import { folderAssetRef } from '#lib/storage/fs/folder-files.js'
import type { GraphFile } from '#lib/storage/graph-files.js'
import { referencedAssetNames } from '#lib/storage/synced/mirror-assets.js'

import type { FileUsage } from './file-usage'
import { type LibraryFilesDeps, type ProtectedTexts, createLibraryFiles, deleteQuestion, deletedFilesMessage } from './library-files'

const file = (name: string): GraphFile => ({ id: name, ref: folderAssetRef(name), name })
const BEANS = file('beans.a1b2c3d4.webp')
const SEEDS = file('seed-list.5e6f7a8b.pdf')
const POND = file('pond.11112222.jpg')
const DEED = file('deed.9b2c0000.pdf')

/** A graph of documents by name, each a text, with the index's answers read from them as the worker reads them. */
function graph(options: {
    documents?: Record<string, string>
    protectedTexts?: ProtectedTexts
    notes?: string[]
    readiness?: AssetByteReadiness
    indexBuilding?: boolean
    remove?: (ids: string[]) => Promise<number>
    permanent?: boolean
}) {
    const documents = options.documents ?? {}
    const removed: string[][] = []
    const deps: LibraryFilesDeps = {
        list: async () => [BEANS, SEEDS, POND, DEED],
        identify: assetNameFromRef,
        async references(): Promise<AssetReferenceDocument[] | null> {
            if (options.indexBuilding) return null
            return Object.entries(documents)
                .map(([concept, text]) => ({ concept, kind: 'page' as const, names: referencedAssetNames(text) }))
                .filter((document) => document.names.length > 0)
        },
        async mentions(needles): Promise<AssetUsage | null> {
            if (options.indexBuilding) return null
            const found = Object.entries(documents)
                .map(([concept, text]) => ({ concept, kind: 'page' as const, references: needles.filter((needle) => text.includes(needle)).length }))
                .filter((document) => document.references > 0)
            return { references: found.reduce((sum, d) => sum + d.references, 0), documents: found }
        },
        protectedTexts: vi.fn(async () => options.protectedTexts ?? { documents: [], unchecked: 0 }),
        namesIn: referencedAssetNames,
        quickNoteTexts: () => options.notes ?? [],
        readiness: vi.fn(async (): Promise<AssetByteReadiness> => options.readiness ?? { ready: true }),
        permanent: async () => options.permanent ?? false,
        remove:
            options.remove ??
            (async (ids) => {
                removed.push(ids)
                return ids.length
            }),
    }
    return { files: createLibraryFiles(deps), deps, removed }
}

describe('where each file is used', () => {
    it('gathers documents, readable Protected Documents and Quick Notes, and says how many were not checked', async () => {
        const { files } = graph({
            documents: { Garden: `![beans](${BEANS.ref})`, Watering: `[list](${SEEDS.ref})` },
            protectedTexts: { documents: [{ concept: 'Bank', kind: 'page', text: `[deed](${DEED.ref})` }], unchecked: 1 },
            notes: [`buy liner ![pond](${POND.ref})`],
        })
        const usage = (await files.usage([BEANS, SEEDS, POND, DEED]))!
        expect(usage.documents.get(BEANS.id)).toEqual([{ concept: 'Garden', kind: 'page' }])
        expect(usage.documents.get(DEED.id)).toEqual([{ concept: 'Bank', kind: 'page', protected: true }])
        expect(usage.quickNotes.get(POND.id)).toBe(1)
        expect(usage.unchecked).toBe(1)
    })

    it('gives no answer while the index is being built, and reads no Protected Document for it', async () => {
        const { files, deps } = graph({ indexBuilding: true })
        expect(await files.usage([BEANS])).toBeNull()
        expect(deps.protectedTexts).not.toHaveBeenCalled()
    })
})

describe('deleting files from the Library', () => {
    const linkedGraph = () =>
        graph({
            documents: { Garden: `![beans](${BEANS.ref})`, Watering: `![beans again](${BEANS.ref})` },
            protectedTexts: { documents: [{ concept: 'Bank', kind: 'page', text: `[deed](${DEED.ref})` }], unchecked: 0 },
            notes: [`![pond](${POND.ref})`],
        })

    it('agreed to delete only files nothing links to: deletes those, and keeps each file a document, a Quick Note or a Protected Document links to', async () => {
        const { files, removed } = linkedGraph()
        const result = await files.delete([BEANS, SEEDS, POND, DEED], { linked: 'keep' })
        expect(result.deleted).toEqual([SEEDS])
        expect(removed).toEqual([[SEEDS.id]])
        expect(result.kept).toEqual([
            { file: BEANS, reason: 'used', documents: ['Garden', 'Watering'] },
            { file: POND, reason: 'used', documents: ['Quick notes'] },
            { file: DEED, reason: 'used', documents: ['Bank'] },
        ])
    })

    it('agreed to delete linked files too: deletes every file, its links left as they are', async () => {
        const { files, removed } = linkedGraph()
        const result = await files.delete([BEANS, SEEDS, POND, DEED], { linked: 'delete' })
        expect(result).toEqual({ deleted: [BEANS, SEEDS, POND, DEED], kept: [], unchecked: 0 })
        expect(removed).toEqual([[BEANS.id, SEEDS.id, POND.id, DEED.id]])
    })

    it('keeps a file a document came to mention after the question, when only unlinked files were agreed to', async () => {
        const { files, removed } = graph({ documents: { Notes: `the file ${SEEDS.id} is the one to keep` } })
        const result = await files.delete([SEEDS], { linked: 'keep' })
        expect(result.kept).toEqual([{ file: SEEDS, reason: 'used', documents: ['Notes'] }])
        expect(removed).toEqual([])
    })

    it('deletes a file past Protected Documents it could not read, and says how many went unchecked', async () => {
        const { files } = graph({ protectedTexts: { documents: [], unchecked: 2 } })
        expect(await files.delete([POND], { linked: 'keep' })).toEqual({ deleted: [POND], kept: [], unchecked: 2 })
    })

    it('keeps every file while offline, and while a delete that cannot be undone waits for the index', async () => {
        const offline = graph({ readiness: { ready: false, reason: 'offline' } })
        expect((await offline.files.delete([SEEDS, POND], { linked: 'delete' })).kept.map((kept) => kept.reason)).toEqual(['offline', 'offline'])
        const waiting = graph({ indexBuilding: true, permanent: true })
        expect((await waiting.files.delete([SEEDS], { linked: 'delete' })).kept.map((kept) => kept.reason)).toEqual(['index-building'])
        expect([...offline.removed, ...waiting.removed]).toEqual([])
    })

    it('deletes while a device is behind, and while a delete that can be undone waits on no index', async () => {
        expect((await graph({ readiness: { ready: false, reason: 'behind' } }).files.delete([SEEDS], { linked: 'keep' })).deleted).toEqual([SEEDS])
        expect((await graph({ indexBuilding: true }).files.delete([SEEDS], { linked: 'delete' })).deleted).toEqual([SEEDS])
    })

    it('reads the Protected Documents once and asks about readiness once, however many files there are', async () => {
        const { files, deps } = graph({})
        await files.delete([BEANS, SEEDS, POND, DEED], { linked: 'keep' })
        expect(deps.protectedTexts).toHaveBeenCalledTimes(1)
        expect(deps.readiness).toHaveBeenCalledTimes(1)
    })

    it('reports none as deleted when the delete itself fails', async () => {
        const { files } = graph({ remove: async () => Promise.reject(new Error('network')) })
        const result = await files.delete([SEEDS, POND], { linked: 'keep' })
        expect(result.deleted).toEqual([])
        expect(result.kept).toEqual([{ file: SEEDS, reason: 'failed' }, { file: POND, reason: 'failed' }])
    })

    it('does nothing when asked to delete nothing', async () => {
        const { files, deps } = graph({})
        expect(await files.delete([], { linked: 'keep' })).toEqual({ deleted: [], kept: [], unchecked: 0 })
        expect(deps.protectedTexts).not.toHaveBeenCalled()
    })
})

describe('what a delete says', () => {
    it('says what went, then what was kept and why', () => {
        expect(deletedFilesMessage({ deleted: [SEEDS], kept: [], unchecked: 0 })).toBe('Deleted seed-list.5e6f7a8b.pdf.')
        expect(deletedFilesMessage({ deleted: [SEEDS, POND], kept: [{ file: BEANS, reason: 'used', documents: ['Garden', 'Watering'] }], unchecked: 0 })).toBe(
            'Deleted 2 files. beans.a1b2c3d4.webp was kept: Garden and Watering linked to it since you were asked.',
        )
        expect(deletedFilesMessage({ deleted: [], kept: [{ file: POND, reason: 'offline' }], unchecked: 0 })).toBe(
            'pond.11112222.jpg was kept: a file cannot be deleted while this device is offline.',
        )
        expect(
            deletedFilesMessage({ deleted: [SEEDS], kept: [{ file: BEANS, reason: 'used', documents: ['Garden'] }, { file: POND, reason: 'used', documents: ['Quick notes'] }], unchecked: 0 }),
        ).toBe('Deleted seed-list.5e6f7a8b.pdf. 2 files were kept: documents linked to them since you were asked.')
    })
})

describe('the question before deleting several files', () => {
    const kept = (many: boolean) => (many ? 'Any member can restore them from the Library for 30 days.' : 'Any member can restore it from the Library for 30 days.')
    const usage = (over: Partial<FileUsage> = {}): FileUsage => ({ documents: new Map(), quickNotes: new Map(), unchecked: 0, ...over })
    const used = usage({ documents: new Map([[BEANS.id, [{ concept: 'Garden', kind: 'page' }, { concept: 'Watering', kind: 'page' }]]]), quickNotes: new Map([[POND.id, 1]]) })

    it('deletes files nothing uses, and says how long they can be restored', () => {
        expect(deleteQuestion([SEEDS, DEED], usage(), kept)).toEqual({
            title: 'Delete 2 files?',
            lines: ['No document uses these files. Any member can restore them from the Library for 30 days.'],
            documents: [],
            warning: null,
            unlink: false,
            deletes: [SEEDS, DEED],
            linked: [],
            confirm: 'Delete',
        })
    })

    it('leaves out the files documents link to unless the box is ticked, and names them', () => {
        const asked = deleteQuestion([BEANS, SEEDS, DEED], used, kept)
        expect(asked).toMatchObject({ deletes: [SEEDS, DEED], linked: [BEANS], confirm: 'Delete' })
        expect(asked.lines).toEqual([
            'Documents link to beans.a1b2c3d4.webp, so that file stays unless you tick the box.',
            '2 files are not used anywhere. Any member can restore them from the Library for 30 days.',
        ])
        expect(asked.option).toEqual({
            label: 'Also delete beans.a1b2c3d4.webp',
            lines: ['Its links will show the file as missing. Any member can restore it from the Library for 30 days.'],
            required: false,
        })
    })

    it('waits for the box when documents link to every file', () => {
        const asked = deleteQuestion([BEANS, POND], used, kept)
        expect(asked).toMatchObject({ deletes: [], linked: [BEANS, POND], confirm: 'Delete' })
        expect(asked.lines[0]).toBe('Documents link to all 2 of these files: beans.a1b2c3d4.webp and pond.11112222.jpg. Tick the box to delete them anyway.')
        expect(asked.option).toMatchObject({ label: 'Also delete the 2 files that documents link to', required: true })
    })

    it('warns that Protected Documents went unchecked', () => {
        expect(deleteQuestion([SEEDS, DEED], usage({ unchecked: 2 }), kept).lines[1]).toBe(
            '2 protected documents were not checked. A link in one of those protected documents to a file deleted here will show the file as missing.',
        )
    })

    it('deletes nothing while where files are used is not known', () => {
        expect(deleteQuestion([SEEDS], null, kept)).toMatchObject({ deletes: [], linked: [], confirm: null })
    })

    it('says what a person keeps on a file that goes with it, beside the answer that takes it', () => {
        const holdings = new Map([
            [SEEDS.id, { annotated: true, favourite: true }],
            [BEANS.id, { annotated: true, favourite: false }],
        ])
        const asked = deleteQuestion([SEEDS, BEANS], used, kept, holdings)
        expect(asked.lines).toContain(`Your annotations on ${SEEDS.name} and the Favourite that opens it are removed with the file.`)
        expect(asked.option?.lines).toContain(`Your annotations on ${BEANS.name} are removed with the file.`)
    })

    it('answers what the graph says a person keeps on files, and nothing where the graph keeps none', async () => {
        const held = new Map([[SEEDS.id, { annotated: true, favourite: false }]])
        const { deps } = graph({})
        expect(await createLibraryFiles({ ...deps, holdings: async () => held }).holdings([SEEDS])).toBe(held)
        expect((await createLibraryFiles(deps).holdings([SEEDS])).size).toBe(0)
    })
})
