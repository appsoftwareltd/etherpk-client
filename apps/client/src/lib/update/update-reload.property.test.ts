import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { markUpdateReload, takeUpdateReload, updateReloadText, type RunningBuild } from './update-reload'

/**
 * How many cases a property runs, and from which seed. The seed is fixed so a run is the same here
 * and in CI. `UPDATE_FUZZ_RUNS` and `UPDATE_FUZZ_SEED` change them for a longer local run, or to
 * replay a failure fast-check reported.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.UPDATE_FUZZ_SEED
    return { numRuns: Number(process.env.UPDATE_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261202 : Number(seed) }
}

/** A tab's sessionStorage, kept in a map. */
function tabStorage(): Storage {
    const entries = new Map<string, string>()
    return {
        get length() {
            return entries.size
        },
        clear: () => entries.clear(),
        getItem: (key) => entries.get(key) ?? null,
        key: (index) => [...entries.keys()][index] ?? null,
        removeItem: (key) => void entries.delete(key),
        setItem: (key, value) => void entries.set(key, value),
    }
}

const build: fc.Arbitrary<RunningBuild> = fc.record({ version: fc.string(), commit: fc.string(), builtAt: fc.string() })

describe('the record of an update reload holds for any build', () => {
    it('the page that loads next reads the build that left, and only once', () => {
        fc.assert(
            fc.property(build, (left) => {
                const storage = tabStorage()
                markUpdateReload(() => storage, left)
                expect(takeUpdateReload(() => storage)).toEqual(left)
                expect(takeUpdateReload(() => storage)).toBeNull()
                expect(storage.length).toBe(0)
            }),
            fuzz(300),
        )
    })

    it('whatever the tab kept under the key, reading it never throws and always clears it', () => {
        fc.assert(
            fc.property(fc.oneof(fc.string(), fc.json()), (kept) => {
                const storage = tabStorage()
                storage.setItem('etherpk.update-reload', kept)
                const read = takeUpdateReload(() => storage)
                if (read !== null) {
                    expect(typeof read.version).toBe('string')
                    expect(typeof read.commit).toBe('string')
                    expect(typeof read.builtAt).toBe('string')
                }
                expect(storage.length).toBe(0)
            }),
            fuzz(500),
        )
    })

    it('the notice names the version the page runs, and says "updated to" only for another version', () => {
        fc.assert(
            fc.property(build, build, (left, now) => {
                const text = updateReloadText(left, now)
                expect(text).toContain(now.version)
                expect(text.includes(`updated to version ${now.version}.`)).toBe(left.version !== now.version)
            }),
            fuzz(500),
        )
    })
})
