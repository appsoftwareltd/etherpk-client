import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { GitCommit } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { apart } from './apart'

/** Commits by name, each with the parents named. A history made of them can be in any order of dates. */
function held(commits: ReadonlyArray<{ oid: string; parents: string[]; time: number }>) {
    const all = new Map(commits.map((each) => [each.oid, { ...each, author: '', subject: '' } satisfies GitCommit]))
    let reads = 0
    return {
        commitAt: async (oid: string) => {
            reads++
            return all.get(oid)!
        },
        reads: () => reads,
    }
}

const line = (from: string, count: number, time: (at: number) => number, below: string[] = []) =>
    Array.from({ length: count }, (_, at) => ({ oid: `${from}${at}`, parents: at + 1 < count ? [`${from}${at + 1}`] : below, time: time(at) }))

describe('how far two branches are apart', () => {
    it('is the commits each reaches and the other does not, whatever the dates', async () => {
        const history = fc.array(fc.record({ time: fc.integer({ min: 0, max: 40 }), gaps: fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 3 }) }), { minLength: 1, maxLength: 60 })
        await fc.assert(
            fc.asyncProperty(history, fc.nat(), fc.nat(), async (made, ours, theirs) => {
                const commits = made.map(({ time, gaps }, at) => ({ oid: `c${at}`, time, parents: [...new Set(gaps.map((gap) => at - gap).filter((each) => each >= 0))].map((each) => `c${each}`) }))
                const reached = (oid: string) => {
                    const out = new Set<string>()
                    for (const stack = [oid]; stack.length > 0; ) {
                        const next = stack.pop()!
                        if (out.has(next)) continue
                        out.add(next)
                        stack.push(...commits.find((each) => each.oid === next)!.parents)
                    }
                    return out
                }
                const [a, b] = [`c${ours % made.length}`, `c${theirs % made.length}`]
                expect(await apart(held(commits).commitAt, a, b)).toEqual({ ahead: reached(a).difference(reached(b)).size, behind: reached(b).difference(reached(a)).size })
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 500), seed: 20_261_125 },
        )
    })

    it('is not known past the limit, rather than a number that is too small', async () => {
        const far = [...line('a', 60, (at) => 1000 - at, ['base0']), ...line('base', 5, (at) => 5 - at)]
        expect(await apart(held(far).commitAt, 'a0', 'base0', { counted: 50, settled: 10 })).toEqual({ ahead: null, behind: null })
        expect(await apart(held(far).commitAt, 'a0', 'base0', { counted: 61, settled: 10 })).toEqual({ ahead: 60, behind: 0 })
    })

    it('reads no further than the limits, however long the history they share is', async () => {
        const long = [{ oid: 'a', parents: ['base0'], time: 9_000 }, ...line('base', 8_000, (at) => 8_000 - at)]
        const at = held(long)
        expect(await apart(at.commitAt, 'a', 'base0')).toEqual({ ahead: 1, behind: 0 })
        expect(at.reads()).toBeLessThan(600)
        expect(await apart(held(long).commitAt, 'a', 'a')).toEqual({ ahead: 0, behind: 0 })
    })

    it('finds a shared commit whose date is far from its place', async () => {
        // `wrong` is newer than everything above it, and both sides reach it: one only through a long line of old commits.
        const commits = [
            { oid: 'ours', parents: ['wrong'], time: 5_000 },
            { oid: 'wrong', parents: [], time: 4_999 },
            { oid: 'theirs', parents: ['ours', 'old0'], time: 5_001 },
            ...line('old', 300, (at) => 1_000 - at, ['late']),
            { oid: 'late', parents: [], time: 1 },
        ]
        expect(await apart(held(commits).commitAt, 'ours', 'theirs')).toEqual({ ahead: 0, behind: 302 })
        const other = [
            { oid: 'ours', parents: ['wrong'], time: 5_000 },
            { oid: 'wrong', parents: [], time: 4_999 },
            { oid: 'theirs', parents: ['shared'], time: 5_000 },
            { oid: 'shared', parents: ['old0'], time: 4_000 },
            ...line('old', 300, (at) => 1_000 - at, ['wrong']),
        ]
        const joined = [...other, { oid: 'tip', parents: ['ours', 'shared'], time: 6_000 }]
        expect(await apart(held(joined).commitAt, 'tip', 'theirs')).toEqual({ ahead: 2, behind: 1 })
    })
})
