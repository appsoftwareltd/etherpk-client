import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type DeletedActions, deletedRows, listDeleted, restoreMany } from './library-deleted'

/**
 * The Deleted tab acts on the rows it lists, by id. So a listing never drops or doubles an item,
 * narrowing only ever takes rows away, and a restore of several accounts for every row exactly
 * once: restored, needing a name, or failed.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LIBRARY_FUZZ_SEED
    return { numRuns: Number(process.env.LIBRARY_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

const name = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 .-]{0,12}$/)
const moment = fc.option(fc.integer({ min: Date.UTC(2026, 9, 1), max: Date.UTC(2026, 11, 31) }).map((ms) => new Date(ms).toISOString()), { nil: null })

const listing = fc
    .record({
        documents: fc.array(fc.record({ title: fc.option(name, { nil: null }), deletedAt: moment }), { maxLength: 6 }),
        assets: fc.array(fc.record({ name: fc.option(name, { nil: null }), deletedAt: moment, size: fc.nat(5_000_000) }), { maxLength: 6 }),
    })
    .map(({ documents, assets }) => ({
        documents: documents.map((doc, n) => ({ docId: `d${n}`, identity: doc.title === null ? null : { kind: 'page' as const, title: doc.title, aliases: [] }, deletedAt: doc.deletedAt, newestVersionId: `v${n}`, removeAt: null })),
        assets: assets.map((asset, n) => ({ assetId: `a${n}`, name: asset.name, size: asset.size, deletedAt: asset.deletedAt ?? '2026-10-01T00:00:00.000Z', removeAt: null })),
    }))

describe('the Deleted tab_s rows', () => {
    it('hold every deleted item once, newest first', () => {
        fc.assert(
            fc.property(listing, (given) => {
                const rows = deletedRows(given)
                expect(rows.map((row) => row.id).sort()).toEqual([...given.documents.map((d) => d.docId), ...given.assets.map((a) => a.assetId)].sort())
                const times = rows.map((row) => (row.deletedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(row.deletedAt)))
                for (let i = 1; i < times.length; i += 1) expect(times[i - 1]).toBeGreaterThanOrEqual(times[i])
            }),
            fuzz(300),
        )
    })

    it('only ever lose rows to a filter or a choice of kind, and a choice of kind keeps their order', () => {
        fc.assert(
            fc.property(listing, fc.oneof(fc.constant(''), name), fc.constantFrom('all' as const, 'documents' as const, 'files' as const), (given, filter, show) => {
                const rows = deletedRows(given)
                const listed = listDeleted(rows, filter, show)
                const ids = new Set(rows.map((row) => row.id))
                expect(new Set(listed.map((row) => row.id)).size).toBe(listed.length)
                for (const row of listed) {
                    expect(ids.has(row.id)).toBe(true)
                    if (show !== 'all') expect(row.kind).toBe(show === 'documents' ? 'document' : 'file')
                }
                if (filter === '') expect(listed).toEqual(rows.filter((row) => show === 'all' || (show === 'documents') === (row.kind === 'document')))
            }),
            fuzz(300),
        )
    })

    it('are each accounted for once by a restore of several, whatever each restore does', async () => {
        await fc.assert(
            fc.asyncProperty(listing, fc.infiniteStream(fc.constantFrom('ok', 'taken', 'refused', 'gone', 'throws')), async (given, outcomes) => {
                const rows = deletedRows(given)
                const next = () => outcomes.next().value as string
                const actions: DeletedActions = {
                    async restoreDocument(row) {
                        const outcome = next()
                        if (outcome === 'throws') throw new Error('offline')
                        if (outcome === 'taken') return { kind: 'name-taken', name: row.name }
                        if (outcome === 'refused') return { kind: 'refused', why: 'read-only' }
                        return { kind: 'restored', concept: row.name }
                    },
                    async restoreFile() {
                        const outcome = next()
                        if (outcome === 'throws') throw new Error('offline')
                        return outcome === 'gone' ? 'gone' : 'restored'
                    },
                    async removeForGood() {},
                }
                const result = await restoreMany(rows, actions)
                const accounted = [...result.restored.map((row) => row.id), ...result.needName.map(({ row }) => row.id), ...result.failed.map(({ row }) => row.id)]
                expect(accounted.sort()).toEqual(rows.map((row) => row.id).sort())
                // Only a document can need a name.
                for (const { row } of result.needName) expect(row.kind).toBe('document')
            }),
            fuzz(200),
        )
    })
})
