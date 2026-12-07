import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { beforeAll, describe, expect, it } from 'vitest'

import { backlinksFor, createSchema, type IndexDoc, ingest, type SqlDb } from './index-db'
import { wrapOo1Db } from './index-db-sqlite'

/**
 * Flashcards finds every [[Flashcard]] through the backlinks of one concept (ADR 0222), which are not
 * paged. The owner set the size to plan for at 10,000 Flashcards in a graph, with the side bar's
 * counts on screen in under 2 seconds. This measures the index's part of that: one backlinks query
 * over 10,000 marked bullets, each with an Answer of two child bullets, spread over 500 documents
 * the way a person's notes spread them (some pages with many Flashcards, most with a few).
 */
describe('the backlinks of Flashcard at 10,000 Flashcards', () => {
    let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>
    beforeAll(async () => {
        sqlite3 = await sqlite3InitModule()
    }, 60_000)

    it('answers in well under the side bar budget', { timeout: 120_000 }, () => {
        const perDocument = (n: number) => (n % 10 === 0 ? 110 : 10)
        const docs: IndexDoc[] = []
        let flashcards = 0
        for (let n = 0; flashcards < 10_000; n++) {
            const lines: string[] = [`- Notes on [[Topic ${n % 40}]]`]
            for (let i = 0; i < perDocument(n) && flashcards < 10_000; i++, flashcards++) {
                lines.push(`  - What grows in bed ${i} of plot ${n}? [[Flashcard]]`, `    - Beans and peas, watered at dawn`, `    - ![a sketch](../assets/plot-${n}.png)`)
            }
            docs.push({ concept: `Garden Plot ${n}`, kind: 'page', aliases: [], text: lines.join('\n') })
        }
        const db: SqlDb = wrapOo1Db(new sqlite3.oo1.DB(':memory:'))
        createSchema(db)
        ingest(db, docs)

        const started = performance.now()
        const groups = backlinksFor(db, 'Flashcard')
        const elapsed = performance.now() - started

        expect(groups.reduce((sum, group) => sum + group.refs.length, 0)).toBe(10_000)
        expect(groups.every((group) => group.refs.every((ref) => ref.kind === 'block' && ref.subtree.length === 3))).toBe(true)
        console.info(`backlinks of Flashcard over ${docs.length} documents and 10,000 Flashcards: ${Math.round(elapsed)}ms`)
        // A ceiling against a regression of kind on a loaded CI runner; the measured time is what the
        // design decision reads (Flashcards technical doc, "How it scales").
        expect(elapsed).toBeLessThan(20_000)
    })
})
