import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { FILE_KINDS, type FileKind, type GraphFile } from '#lib/storage/graph-files.js'

import type { FileUsage } from './file-usage'
import { FILE_SORTS, type FileSort, kindOfFile, listFiles } from './library-file-list'

/**
 * A person ticks rows of the list and deletes or downloads them. So whatever the filter, kinds,
 * sort and usage, the list holds each file at most once, only files of the graph, only the kinds
 * chosen, and with no filter typed exactly the files the other choices allow: a sort never drops
 * or doubles a file.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LIBRARY_FUZZ_SEED
    return { numRuns: Number(process.env.LIBRARY_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

const name = fc.oneof(fc.stringMatching(/^[A-Za-z][A-Za-z0-9 -]{0,8}\.(png|pdf|epub|mp4|flac|csv)$/), fc.constant(''))
const files = fc.uniqueArray(
    fc.record({ name, size: fc.option(fc.nat(1_000_000), { nil: undefined }), added: fc.option(fc.nat(1_000_000), { nil: undefined }) }),
    { maxLength: 12, selector: (f) => f.name },
)

describe('the Files tab_s list', () => {
    it('holds each file the choices allow exactly once, in every sort', () => {
        fc.assert(
            fc.property(
                files,
                fc.subarray([...FILE_KINDS]),
                fc.boolean(),
                fc.constantFrom(...FILE_SORTS.map((sort) => sort.id)),
                fc.array(fc.nat(11), { maxLength: 6 }),
                fc.oneof(fc.constant(''), fc.stringMatching(/^[a-z]{1,3}$/)),
                (given, kinds, unusedOnly, sort: FileSort, usedAt, filter) => {
                    const graph: GraphFile[] = given.map((f, n) => ({ id: `f${n}`, ref: `../assets/f${n}`, name: f.name, ...(f.size === undefined ? {} : { size: f.size }), ...(f.added === undefined ? {} : { added: f.added }) }))
                    const used = new Set(usedAt.filter((n) => n < graph.length).map((n) => `f${n}`))
                    const usage: FileUsage = { documents: new Map([...used].map((id) => [id, [{ concept: 'Garden', kind: 'page' as const }]])), quickNotes: new Map(), unchecked: 0 }
                    const chosen = new Set<FileKind>(kinds)

                    const listed = listFiles(graph, usage, { filter, kinds: chosen, unusedOnly, sort })

                    const allowed = graph.filter((f) => (chosen.size === 0 || chosen.has(kindOfFile(f))) && (!unusedOnly || !used.has(f.id)))
                    expect(new Set(listed.map((f) => f.id)).size).toBe(listed.length)
                    for (const f of listed) expect(allowed).toContain(f)
                    if (filter === '') expect(listed.map((f) => f.id).sort()).toEqual(allowed.map((f) => f.id).sort())
                },
            ),
            fuzz(400),
        )
    })
})
