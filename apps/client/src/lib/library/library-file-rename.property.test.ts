import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { splitNameExt } from '#lib/storage/fs/asset-store.js'

import { fileRenameAnswer } from './library-file-rename'

/**
 * The rename dialog offers the name without its extension, because the extension says what the
 * file is. So whatever is typed, a rename never changes the extension of a file that has one, the
 * name it asks for is the name typed, and a rename is asked for exactly when that name differs
 * from the one the file has.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LIBRARY_FUZZ_SEED
    return { numRuns: Number(process.env.LIBRARY_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261217 : Number(seed) }
}

const stem = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,12}$/)
const ext = fc.constantFrom('png', 'PNG', 'pdf', 'epub', 'tar', 'gz', 'csv', 'flac')
/** What a person might type: any characters, dots and spaces at either end among them. */
const typed = fc.oneof(fc.string({ maxLength: 16 }), fc.stringMatching(/^[ .]{0,2}[A-Za-z0-9 ._-]{0,10}[ .]{0,2}$/))

describe('a rename typed for a file that has an extension', () => {
    it('keeps the extension, and asks for the name typed exactly when that name is a new one', () => {
        fc.assert(
            fc.property(stem, ext, typed, (fileStem, fileExt, text) => {
                const label = `${fileStem}.${fileExt}`
                const had = splitNameExt(label)

                const answer = fileRenameAnswer(label, text)

                const name = text.trim()
                if (name === '' || name === had.stem) {
                    expect(answer).toEqual({ kind: name === '' ? 'empty' : 'unchanged' })
                    return
                }
                if (answer.kind !== 'rename') throw new Error(`"${text}" for ${label} asked for no rename`)
                const now = splitNameExt(answer.name)
                expect(now.ext).toBe(had.ext)
                expect(now.stem).toBe(name)
            }),
            fuzz(500),
        )
    })
})
