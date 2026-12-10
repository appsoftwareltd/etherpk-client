import { describe, expect, it } from 'vitest'

import { type DeletedActions, type DeletedRow, deletedRows, listDeleted, removeMany, removedManyMessage, restoreMany, restoredManyMessage } from './library-deleted'

const LISTING = {
    documents: [
        { docId: 'd-shed', identity: { kind: 'page' as const, title: 'Shed Ideas', aliases: [] }, deletedAt: '2026-12-04T10:00:00.000Z', newestVersionId: 'v1', removeAt: '2027-01-03T10:00:00.000Z' },
        { docId: 'd-day', identity: { kind: 'journal' as const, date: '2026-11-19', aliases: [] }, deletedAt: '2026-11-19T09:00:00.000Z', newestVersionId: 'v2', removeAt: null },
        { docId: 'd-unread', identity: null, deletedAt: null, newestVersionId: 'v3', removeAt: null },
    ],
    assets: [
        { assetId: 'a-quote', name: 'old-shed-quote.pdf', size: 2_200_000, deletedAt: '2026-12-04T12:00:00.000Z', removeAt: '2027-01-03T12:00:00.000Z' },
        { assetId: 'a-unnamed', name: null, size: 35, deletedAt: '2026-11-16T08:00:00.000Z', removeAt: '2026-12-16T08:00:00.000Z' },
    ],
}

describe('deletedRows', () => {
    it('lists documents and files together, the most recently deleted first, and one with no time last', () => {
        expect(deletedRows(LISTING).map((row) => [row.kind, row.name])).toEqual([
            ['file', 'old-shed-quote.pdf'],
            ['document', 'Shed Ideas'],
            ['document', '2026-11-19'],
            ['file', 'A deleted file'],
            ['document', 'A deleted document'],
        ])
    })

    it('carries what a row needs: a file_s size, a document_s newest version, a journal entry_s mark', () => {
        const rows = deletedRows(LISTING)
        expect(rows.find((row) => row.id === 'a-quote')).toMatchObject({ size: 2_200_000, removeAt: '2027-01-03T12:00:00.000Z' })
        expect(rows.find((row) => row.id === 'd-shed')).toMatchObject({ versionId: 'v1', journal: false })
        expect(rows.find((row) => row.id === 'd-day')).toMatchObject({ journal: true, removeAt: null })
    })

    it('answers nothing for a graph that keeps nothing deleted', () => {
        expect(deletedRows({ documents: [], assets: [] })).toEqual([])
    })
})

describe('listDeleted', () => {
    const rows = deletedRows(LISTING)

    it('shows documents alone, or files alone, in the same order', () => {
        expect(listDeleted(rows, '', 'documents').map((row) => row.id)).toEqual(['d-shed', 'd-day', 'd-unread'])
        expect(listDeleted(rows, '', 'files').map((row) => row.id)).toEqual(['a-quote', 'a-unnamed'])
    })

    it('narrows by name as Search does, across both kinds', () => {
        expect(listDeleted(rows, 'shed', 'all').map((row) => row.id).sort()).toEqual(['a-quote', 'd-shed'])
        expect(listDeleted(rows, 'shed', 'files').map((row) => row.id)).toEqual(['a-quote'])
        expect(listDeleted(rows, 'polytunnel', 'all')).toEqual([])
        // A file's name is found by its words, whatever joins them.
        expect(listDeleted(rows, 'shed quote', 'all').map((row) => row.id)).toEqual(['a-quote'])
    })

    it('lists a name matched only by the starts of its words while no name holds the text, as Search does', () => {
        const planned = deletedRows({
            documents: [{ docId: 'd-plan', identity: { kind: 'page' as const, title: 'Garden Plan', aliases: [] }, deletedAt: '2026-12-04T10:00:00.000Z', newestVersionId: 'v1', removeAt: null }],
            assets: [{ assetId: 'a-photo', name: 'photo-lake-at-night.jpg', size: 10, deletedAt: '2026-12-05T10:00:00.000Z', removeAt: null }],
        })
        // p, l, a and n start the words of photo-lake-at-night.jpg, but Garden Plan holds plan.
        expect(listDeleted(planned, 'plan', 'all').map((row) => row.id)).toEqual(['d-plan'])
        // Alone, the starts of words are all there is, so the photo is listed.
        expect(listDeleted(planned, 'plan', 'files').map((row) => row.id)).toEqual(['a-photo'])
    })
})

/** Version History, with one document whose name is taken, one file removed for good and one refusal. */
function actions(overrides: Partial<DeletedActions> = {}): DeletedActions & { calls: string[] } {
    const calls: string[] = []
    return {
        calls,
        async restoreDocument(row) {
            calls.push(`restore ${row.id}`)
            if (row.id === 'd-day') return { kind: 'name-taken', name: '2026-11-19' }
            if (row.id === 'd-unread') return { kind: 'refused', why: 'It could not be brought up to date with the Sync Server.' }
            return { kind: 'restored', concept: row.name }
        },
        async restoreFile(row) {
            calls.push(`restore ${row.id}`)
            return row.id === 'a-unnamed' ? 'gone' : 'restored'
        },
        async removeForGood(row) {
            calls.push(`remove ${row.id}`)
            if (row.id === 'd-day') throw new Error('The Sync Server could not be reached.')
        },
        ...overrides,
    }
}

describe('restoreMany', () => {
    const rows = deletedRows(LISTING)

    it('brings back every row that can come back and reports the rest, trying each one', async () => {
        const history = actions()
        const result = await restoreMany(rows, history)

        expect(result.restored.map((row) => row.id)).toEqual(['a-quote', 'd-shed'])
        expect(result.needName.map(({ row, taken }) => [row.id, taken])).toEqual([['d-day', '2026-11-19']])
        expect(result.failed.map(({ row, why }) => [row.id, why])).toEqual([
            ['a-unnamed', 'It has been deleted permanently.'],
            ['d-unread', 'It could not be brought up to date with the Sync Server.'],
        ])
        expect(history.calls).toHaveLength(rows.length)
    })

    it('carries on after a restore that throws', async () => {
        const result = await restoreMany(rows.slice(0, 2), actions({ restoreFile: async () => Promise.reject(new Error('The Sync Server could not be reached.')) }))
        expect(result.failed.map(({ row }) => row.id)).toEqual(['a-quote'])
        expect(result.restored.map((row) => row.id)).toEqual(['d-shed'])
    })

    it('says what came back, then what needs a name, then what failed', async () => {
        const all = await restoreMany(rows, actions())
        expect(restoredManyMessage(all)).toBe(
            'Restored 2 items. 2026-11-19 was not restored: another document now has that name. Enter a new name in its row. 2 items could not be restored. The first: It has been deleted permanently.',
        )
        const one = await restoreMany(rows.slice(0, 1), actions())
        expect(restoredManyMessage(one)).toBe('Restored 1 item.')
    })
})

describe('removeMany', () => {
    it('removes each row for good and reports the ones that failed', async () => {
        const rows: DeletedRow[] = deletedRows(LISTING).filter((row) => row.id === 'd-shed' || row.id === 'd-day')
        const result = await removeMany(rows, actions())
        expect(result.removed.map((row) => row.id)).toEqual(['d-shed'])
        expect(removedManyMessage(result)).toBe('Deleted 1 item permanently. 2026-11-19 could not be deleted. The Sync Server could not be reached.')
    })
})
