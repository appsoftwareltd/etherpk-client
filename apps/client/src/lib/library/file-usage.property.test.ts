import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { assetNameFromRef } from '#lib/storage/fs/asset-store.js'
import { folderAssetRef } from '#lib/storage/fs/folder-files.js'
import type { GraphFile } from '#lib/storage/graph-files.js'

import { collectFileUsage, isUnused, useCount } from './file-usage'

/**
 * Not used is what a person deletes by. So a file is not used exactly when no document, readable
 * Protected Document or Quick Note references it, whatever the files are called and however the
 * references are spread, and a document is listed under a file at most once.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LIBRARY_FUZZ_SEED
    return { numRuns: Number(process.env.LIBRARY_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

const fileName = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _()-]{0,10}\.(png|pdf|txt)$/)
const concept = fc.stringMatching(/^[A-Z][a-z]{1,8}$/)

const graph = fc.uniqueArray(fileName, { minLength: 1, maxLength: 6 }).chain((names) => {
    const referenced = fc.subarray([...names, 'not-in-graph.png'])
    return fc.record({
        names: fc.constant(names),
        documents: fc.uniqueArray(fc.record({ concept, names: referenced }), { maxLength: 5, selector: (d) => d.concept }),
        protectedDocuments: fc.uniqueArray(fc.record({ concept, names: referenced }), { maxLength: 3, selector: (d) => d.concept }),
        notes: fc.array(referenced, { maxLength: 3 }),
    })
})

describe('the Library_s Used in', () => {
    it('calls a file not used exactly when nothing that was read references it', () => {
        fc.assert(
            fc.property(graph, ({ names, documents, protectedDocuments, notes }) => {
                const files: GraphFile[] = names.map((name) => ({ id: name, ref: folderAssetRef(name), name }))
                const usage = collectFileUsage({
                    files,
                    identify: assetNameFromRef,
                    documents: documents.map((d) => ({ ...d, kind: 'page' as const })),
                    protectedDocuments: protectedDocuments.map((d) => ({ ...d, kind: 'page' as const })),
                    noteTexts: notes.map((refs) => refs.map((name) => `![x](${folderAssetRef(name)})`).join(' and ')),
                })
                for (const name of names) {
                    const inDocuments = new Set([...documents, ...protectedDocuments].filter((d) => d.names.includes(name)).map((d) => d.concept))
                    const inNotes = notes.some((refs) => refs.includes(name))
                    expect(isUnused(usage, name)).toBe(inDocuments.size === 0 && !inNotes)
                    expect(usage.documents.get(name)?.map((use) => use.concept).sort() ?? []).toEqual([...inDocuments].sort())
                    expect(useCount(usage, name)).toBe(inDocuments.size + (inNotes ? 1 : 0))
                }
                // A reference to a file the graph does not hold adds nothing.
                expect([...usage.documents.keys()].every((id) => names.includes(id))).toBe(true)
            }),
            fuzz(400),
        )
    })
})
