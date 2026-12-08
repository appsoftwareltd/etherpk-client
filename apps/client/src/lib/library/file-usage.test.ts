import { describe, expect, it } from 'vitest'

import { assetNameFromRef } from '#lib/storage/fs/asset-store.js'
import type { GraphFile } from '#lib/storage/graph-files.js'
import { assetIdFromRef } from '#lib/storage/synced/server-asset-store.js'

import { collectFileUsage, isUnused, useCount, usedInLabel } from './file-usage'

const file = (id: string, name = id): GraphFile => ({ id, ref: `../assets/${encodeURIComponent(id)}`, name })
const page = (concept: string, names: string[]) => ({ concept, kind: 'page' as const, names })

describe('collectFileUsage on a folder graph, where a file is its name', () => {
    const files = [file('beans.a1b2c3d4.webp'), file('seed-list.5e6f7a8b.pdf'), file('Shed plan (2).pdf'), file('pond.11112222.jpg')]

    it('lists the documents that reference each file, in concept order, and none for a file nothing references', () => {
        const usage = collectFileUsage({
            files,
            identify: assetNameFromRef,
            documents: [page('Watering', ['seed-list.5e6f7a8b.pdf']), page('Garden', ['beans.a1b2c3d4.webp', 'seed-list.5e6f7a8b.pdf']), page('Shed', ['Shed plan (2).pdf'])],
        })
        expect(usage.documents.get('seed-list.5e6f7a8b.pdf')).toEqual([{ concept: 'Garden', kind: 'page' }, { concept: 'Watering', kind: 'page' }])
        expect(usage.documents.get('Shed plan (2).pdf')).toEqual([{ concept: 'Shed', kind: 'page' }])
        expect(usage.documents.has('pond.11112222.jpg')).toBe(false)
        expect(isUnused(usage, 'pond.11112222.jpg')).toBe(true)
        expect(usedInLabel(usage, 'seed-list.5e6f7a8b.pdf')).toBe('2 documents')
        expect(usedInLabel(usage, 'beans.a1b2c3d4.webp')).toBe('1 document')
        expect(usedInLabel(usage, 'pond.11112222.jpg')).toBe('Not used')
    })

    it('leaves out a reference to a file the graph does not hold', () => {
        const usage = collectFileUsage({ files, identify: assetNameFromRef, documents: [page('Garden', ['never-added.00000000.png'])] })
        expect(usage.documents.size).toBe(0)
    })

    it('counts a Quick Note as a use, once for each note, beside the documents', () => {
        const usage = collectFileUsage({
            files,
            identify: assetNameFromRef,
            documents: [page('Garden', ['beans.a1b2c3d4.webp'])],
            noteTexts: ['buy liner ![pond](../assets/pond.11112222.jpg) and again ![pond](../assets/pond.11112222.jpg)', '![beans](../assets/beans.a1b2c3d4.webp)', 'no file here'],
        })
        expect(usage.quickNotes.get('pond.11112222.jpg')).toBe(1)
        expect(isUnused(usage, 'pond.11112222.jpg')).toBe(false)
        expect(usedInLabel(usage, 'pond.11112222.jpg')).toBe('Quick notes')
        expect(usedInLabel(usage, 'beans.a1b2c3d4.webp')).toBe('1 document and Quick notes')
        expect(useCount(usage, 'beans.a1b2c3d4.webp')).toBe(2)
    })

    it('counts a Protected Document that could be read, marked, and carries how many could not', () => {
        const usage = collectFileUsage({
            files,
            identify: assetNameFromRef,
            documents: [],
            protectedDocuments: [page('Bank', ['pond.11112222.jpg'])],
            unchecked: 2,
        })
        expect(usage.documents.get('pond.11112222.jpg')).toEqual([{ concept: 'Bank', kind: 'page', protected: true }])
        expect(usage.unchecked).toBe(2)
    })

    it('counts a document once when the index and the protection session both answer for it', () => {
        const usage = collectFileUsage({ files, identify: assetNameFromRef, documents: [page('Bank', ['pond.11112222.jpg'])], protectedDocuments: [page('Bank', ['pond.11112222.jpg'])] })
        expect(usage.documents.get('pond.11112222.jpg')).toHaveLength(1)
    })
})

describe('collectFileUsage on a synced graph, where a file is the id in its reference', () => {
    const LINER = '7f3a1b2c-0000-4000-8000-000000000001'
    const PLAN = '7f3a1b2c-0000-4000-8000-000000000002'
    const files: GraphFile[] = [
        { id: LINER, ref: `../assets/liner.${LINER}.jpg`, name: 'liner.jpg' },
        { id: PLAN, ref: `../assets/plan.${PLAN}.pdf`, name: 'plan.pdf' },
    ]

    it('counts two references with different names as uses of the one file', () => {
        const usage = collectFileUsage({
            files,
            identify: assetIdFromRef,
            documents: [page('Pond', [`liner.${LINER}.jpg`]), page('Garden', [`pond-before.${LINER}.jpg`, `plan.${PLAN}.pdf`])],
        })
        expect(usage.documents.get(LINER)?.map((use) => use.concept)).toEqual(['Garden', 'Pond'])
        expect(usage.documents.get(PLAN)?.map((use) => use.concept)).toEqual(['Garden'])
    })
})
