import fc from 'fast-check'
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { zipEntryNames, zipFiles } from './library-zip'

const runs = Number(process.env.LIBRARY_FUZZ_RUNS ?? 200)
const seed = 20261207

/** Names that collide often: a few stems, a few extensions, some differing only by case, some with separators. */
const nameArb = fc.oneof(
    fc.tuple(fc.constantFrom('plan', 'Plan', 'beans', 'plan (2)', 'a/b', ''), fc.constantFrom('.pdf', '.PDF', '.png', '')).map(([stem, ext]) => stem + ext),
    fc.string({ maxLength: 12 }),
)

describe('a zip of several files, over many names', () => {
    it('gives every file a name of its own, with no folder in it, and one name for each file', () => {
        fc.assert(
            fc.property(fc.array(nameArb, { maxLength: 30 }), (names) => {
                const made = zipEntryNames(names)
                expect(made).toHaveLength(names.length)
                expect(new Set(made.map((name) => name.toLowerCase())).size).toBe(names.length)
                for (const name of made) expect(name).not.toMatch(/[/\\]/)
            }),
            { numRuns: runs, seed },
        )
    })

    it('gives back every file_s bytes when the zip is opened', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(fc.tuple(nameArb, fc.uint8Array({ maxLength: 40 })), { maxLength: 12 }), async (files) => {
                const blob = zipFiles(files.map(([name, bytes]) => ({ name, bytes })))
                const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()))
                const names = zipEntryNames(files.map(([name]) => name))
                expect(Object.keys(entries).sort()).toEqual([...names].sort())
                for (const [at, [, bytes]] of files.entries()) expect([...entries[names[at]]]).toEqual([...bytes])
            }),
            { numRuns: runs, seed },
        )
    })
})
