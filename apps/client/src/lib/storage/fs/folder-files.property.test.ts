import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { isSafeAssetName } from './asset-names'
import { assetNameFromRef } from './asset-store'
import { folderAssetRef, listFolderFiles } from './folder-files'
import { createMemoryDirectoryAdapter } from './memory-adapter'

/**
 * A file listed from `assets/` is opened, counted and deleted by the reference the listing gives
 * it. So whatever a file is called, its reference reads back to exactly that file, and a listing
 * names each file of the directory once.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.STORAGE_FUZZ_SEED
    return { numRuns: Number(process.env.STORAGE_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

/** A file name as a person might copy one in: spaces, brackets, percent signs, other scripts. */
const fileName = fc
    .stringMatching(/^[A-Za-z0-9 ._()[\]%#?&+=,'!~é字-]{1,24}$/)
    .filter((name) => isSafeAssetName(name) && !name.startsWith('.'))

describe('a folder file_s reference', () => {
    it('reads back to the file it was made from', () => {
        fc.assert(
            fc.property(fileName, (name) => {
                expect(assetNameFromRef(folderAssetRef(name))).toBe(name)
            }),
            fuzz(500),
        )
    })

    it('lists each file once, under a reference that names it', async () => {
        await fc.assert(
            fc.asyncProperty(fc.uniqueArray(fileName, { maxLength: 8 }), async (names) => {
                const adapter = createMemoryDirectoryAdapter({ now: () => 1, seed: { assets: Object.fromEntries(names.map((n) => [n, n])) } })
                const files = await listFolderFiles(adapter)
                expect(files.map((f) => f.id).sort()).toEqual([...names].sort())
                for (const file of files) expect(assetNameFromRef(file.ref)).toBe(file.id)
            }),
            fuzz(200),
        )
    })
})
