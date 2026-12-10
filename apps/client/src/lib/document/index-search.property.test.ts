import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'

import { createSchema, type IndexDoc, ingest, searchTextCount, type SqlDb } from './index-db'
import { wrapOo1Db } from './index-db-sqlite'

/**
 * A minus word in [[Search]]'s text group, against a real FTS5 index: for any notes and any two
 * words, `a -b` counts exactly the documents with a block that holds the word a and not the word b.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>
beforeAll(async () => {
    sqlite3 = await sqlite3InitModule()
})

const WORDS = ['water', 'beans', 'kitchen', 'garden', 'shed', 'herbs']

/** Pages of blocks, each block a few of the words. */
const pages = fc.array(fc.array(fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 5 })

describe('a minus word in a text search', () => {
    it('counts the documents with a block holding the wanted word and not the minus word', () => {
        fc.assert(
            fc.property(pages, fc.constantFrom(...WORDS), fc.constantFrom(...WORDS), (blocksByPage, wanted, leftOut) => {
                const db: SqlDb = wrapOo1Db(new sqlite3.oo1.DB(':memory:'))
                createSchema(db)
                const docs: IndexDoc[] = blocksByPage.map((blocks, i) => ({
                    concept: `Page ${i}`,
                    kind: 'page',
                    aliases: [],
                    text: blocks.map((words) => `- ${words.join(' ')}`).join('\n'),
                }))
                ingest(db, docs)
                const expected = blocksByPage.filter((blocks) => blocks.some((words) => words.includes(wanted) && !words.includes(leftOut))).length
                // The minus word first, so the wanted word is the last typed and matched as a prefix,
                // which no other word in WORDS starts with.
                expect(searchTextCount(db, `-${leftOut} ${wanted}`).total).toBe(expected)
            }),
            fuzz(150),
        )
    })
})
