import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createSearchController, highlightAfterUpdate, type SearchNameRow, type SearchState } from './search'

/**
 * The highlight in [[Search]] is what Enter opens. When the rows change for the same query (the
 * files landing after the documents, the index catching up), it must stay on the row the person
 * put it on, wherever that row now is, or go back to the box: never land on another row.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

/** Rows that look alike on purpose: an alias shares its page's target, a file may share a label. */
const POOL: SearchNameRow[] = [
    { label: 'Garden Plan', target: 'Garden Plan', detail: 'Page', kind: 'page' },
    { label: 'Plot', target: 'Garden Plan', detail: '→ Garden Plan', kind: 'alias' },
    { label: 'Pond Lily At Night', target: 'Pond Lily At Night', detail: 'Page', kind: 'page' },
    { label: 'plan', target: 'plan', detail: 'New page', kind: 'draft' },
    { label: 'garden-plan.pdf', target: 'asset-1', detail: 'PDF', kind: 'file' },
    { label: 'garden-plan.pdf', target: 'asset-2', detail: 'PDF', kind: 'file' },
    { label: 'Kitchen', target: 'Kitchen', detail: '3 references', kind: 'pageless' },
]

const rows = fc.uniqueArray(fc.constantFrom(...POOL), { maxLength: POOL.length })
const hits = fc.uniqueArray(fc.integer({ min: 0, max: 4 }), { maxLength: 3 })

function state(nameRows: SearchNameRow[], lines: number[]): SearchState {
    const base = createSearchController({ concepts: () => [], searchText: async () => ({ groups: [], hasMore: false }), searchTextCount: async () => ({ total: 0, capped: false }), building: () => null }).getState()
    const textGroups = lines.length === 0 ? [] : [{ concept: 'Garden Plan', kind: 'page' as const, matches: lines.length, hits: lines.map((line) => ({ line, breadcrumb: [], snippet: [] })) }]
    return { ...base, open: true, query: 'plan', nameQuery: 'plan', nameRows, nameTotal: nameRows.length, namesPaged: false, textGroups }
}

describe('the highlight when the rows change for the same query', () => {
    it('stays on the row it was on, or goes back to the box when that row is gone', () => {
        fc.assert(
            fc.property(rows, hits, rows, hits, fc.nat(), (beforeRows, beforeHits, afterRows, afterHits, pick) => {
                const before = state(beforeRows, beforeHits)
                const after = state(afterRows, afterHits)
                // What is on screen, told apart by the rows themselves rather than by the ids the
                // code makes: the names in order, then the hits by line.
                const shownBefore: unknown[] = [...beforeRows, ...beforeHits.map((line) => `hit ${line}`)]
                const shownAfter: unknown[] = [...afterRows, ...afterHits.map((line) => `hit ${line}`)]
                if (shownBefore.length === 0) return
                const highlighted = pick % shownBefore.length
                const expected = shownAfter.indexOf(shownBefore[highlighted])
                expect(highlightAfterUpdate(before, after, highlighted)).toBe(expected === -1 ? null : expected)
            }),
            fuzz(1000),
        )
    })
})
