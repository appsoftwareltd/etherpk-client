import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type DiffTarget, diffKey, diffTitle, readDiffKey } from './diff-target'

const OID = 'a'.repeat(40)

describe('a diff as a tab\'s identity', () => {
    it('reads back as it was, with a colon in a name', () => {
        const renamed: DiffTarget = { side: 'commit', oid: OID, parent: 'b'.repeat(40), from: 'notes/Meeting 10:30.md', path: 'notes/Meeting.md' }
        expect(readDiffKey(diffKey(renamed))).toEqual(renamed)
        expect(readDiffKey(diffKey({ side: 'staged', path: 'a: b.md' }))).toEqual({ side: 'staged', path: 'a: b.md' })
        expect(readDiffKey(diffKey({ side: 'commit', oid: OID, parent: null, from: null, path: 'a.md' }))).toEqual({ side: 'commit', oid: OID, parent: null, from: null, path: 'a.md' })
    })

    it('reads back as it was, whatever the names hold', () => {
        // Any text a path can hold, so no half of a surrogate pair.
        const path = fc.string({ unit: 'grapheme', minLength: 1 })
        const target = fc.oneof(
            fc.record({ side: fc.constantFrom('unstaged' as const, 'staged' as const), path }),
            fc.record({ side: fc.constant('commit' as const), path, from: fc.option(path), oid: fc.constant(OID), parent: fc.option(fc.constant('b'.repeat(40))) }),
        )
        fc.assert(
            fc.property(target, (each) => {
                expect(readDiffKey(diffKey(each))).toEqual(each)
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 300), seed: 20_261_125 },
        )
    })

    it('is of no file when it was not written here', () => {
        for (const key of ['', 'staged', 'staged:', 'commit:a:b', `commit:::${OID}:`, 'commit::::a.md', 'other:a.md', 'staged:a.md:b.md', 'staged:%E0%A4%A']) expect(readDiffKey(key), key).toBeNull()
    })

    it('is titled by the file, and what is compared', () => {
        expect(diffTitle(diffKey({ side: 'unstaged', path: 'notes/a.md' }))).toBe('a.md (changes)')
        expect(diffTitle(diffKey({ side: 'staged', path: 'a: b.md' }))).toBe('a: b.md (staged changes)')
        expect(diffTitle(diffKey({ side: 'commit', oid: OID, parent: null, from: 'old.md', path: 'notes/new.md' }))).toBe('new.md (aaaaaaaa)')
        expect(diffTitle('nothing')).toBe('Changes')
    })
})
