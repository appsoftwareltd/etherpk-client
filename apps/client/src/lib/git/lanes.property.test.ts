import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { LANE_COLOURS, type LaneCommit, assignLanes } from './lanes'

/** A history in order: each commit's parents are later in the list, or not in it (a history cut short). */
const history = fc
    .array(fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 3 }), { minLength: 1, maxLength: 30 })
    .map((gaps): LaneCommit[] => gaps.map((list, at) => ({ oid: `c${at}`, parents: [...new Set(list.map((gap) => `c${at + gap}`))] })))
const withHead = history.chain((commits) => fc.tuple(fc.constant(commits), fc.option(fc.integer({ min: 0, max: commits.length - 1 }).map((at) => `c${at}`)), fc.boolean()))
const RUNS = { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 500), seed: 20_261_123 }

describe('lanes', () => {
    it('take every line of a commit to each of its parents, unbroken', () => {
        fc.assert(
            fc.property(withHead, ([commits, head, fromTop]) => {
                const { rows } = assignLanes(commits, head, fromTop)
                const row = new Map(commits.map((commit, at) => [commit.oid, at]))
                commits.forEach((commit, at) => {
                    const own = rows[at].below.slice(0, commit.parents.length)
                    expect(own).toHaveLength(commit.parents.length)
                    commit.parents.forEach((parent, index) => {
                        expect(own[index].from).toBe(rows[at].lane)
                        // Follow the line down to the parent's row, or off the end of a history cut short.
                        const column = own[index].to
                        const end = row.get(parent) ?? rows.length
                        for (let under = at + 1; under < end; under++) {
                            expect(rows[under].above.some((line) => line.from === column && line.to === column), `${commit.oid} to ${parent} at row ${under}`).toBe(true)
                            expect(rows[under].below.some((line) => line.from === column && line.to === column)).toBe(true)
                        }
                        if (end < rows.length) expect(rows[end].above.some((line) => line.from === column && line.to === rows[end].lane)).toBe(true)
                    })
                })
            }),
            RUNS,
        )
    })

    it('keep one line to a column at each edge of a row, and the two edges of neighbouring rows alike', () => {
        fc.assert(
            fc.property(withHead, ([commits, head, fromTop]) => {
                const { rows, width } = assignLanes(commits, head, fromTop)
                rows.forEach((row, at) => {
                    const tops = row.above.map((line) => line.from)
                    expect(new Set(tops).size).toBe(tops.length)
                    const bottoms = new Set(row.below.map((line) => line.to))
                    if (at + 1 < rows.length) expect([...new Set(rows[at + 1].above.map((line) => line.from))].sort()).toEqual([...bottoms].sort())
                    for (const line of [...row.above, ...row.below]) {
                        expect(Math.max(line.from, line.to)).toBeLessThan(width)
                        expect(line.colour).toBeGreaterThanOrEqual(0)
                        expect(line.colour).toBeLessThan(LANE_COLOURS)
                    }
                    // A line passing the row never goes through the commit's own dot.
                    expect(row.above.filter((line) => line.from === row.lane && line.to !== row.lane)).toEqual([])
                    expect(row.below.filter((line) => line.from === line.to && line.to === row.lane && commits[at].parents.length === 0)).toEqual([])
                })
            }),
            RUNS,
        )
    })

    it('give the commit checked out the first column and colour, and its first parents below it', () => {
        fc.assert(
            fc.property(withHead, ([commits, head, fromTop]) => {
                if (head === null) return
                const { rows } = assignLanes(commits, head, fromTop)
                const at = new Map(rows.map((row) => [row.oid, row]))
                for (let oid: string | undefined = head; oid !== undefined && at.has(oid); oid = commits.find((commit) => commit.oid === oid)?.parents[0]) {
                    expect(at.get(oid)).toMatchObject({ lane: 0, colour: 0 })
                }
                // Nothing else is drawn in the first colour.
                const chain = new Set<string>()
                for (let oid: string | undefined = head; oid !== undefined; oid = commits.find((commit) => commit.oid === oid)?.parents[0]) chain.add(oid)
                for (const row of rows) if (!chain.has(row.oid)) expect(row.colour).not.toBe(0)
            }),
            RUNS,
        )
    })

    it('draw nothing above the commit checked out in its column, unless the uncommitted changes are there', () => {
        fc.assert(
            fc.property(withHead, ([commits, head, fromTop]) => {
                if (head === null) return
                const { rows } = assignLanes(commits, head, fromTop)
                const at = rows.findIndex((row) => row.oid === head)
                for (const row of rows.slice(0, at)) {
                    const lines = [...row.above, ...row.below].filter((line) => line.from === 0 && line.to === 0)
                    expect(lines.length).toBe(fromTop ? 2 : 0)
                }
                expect(rows[at].above.some((line) => line.from === 0)).toBe(fromTop)
            }),
            RUNS,
        )
    })

    it('are the same for the same commits', () => {
        fc.assert(fc.property(withHead, ([commits, head]) => void expect(assignLanes(commits, head)).toEqual(assignLanes(commits, head))), RUNS)
    })

    it('draw a branch and its merge as two lanes that part and meet', () => {
        const { rows, width } = assignLanes(
            [
                { oid: 'merge', parents: ['main', 'side'] },
                { oid: 'side', parents: ['base'] },
                { oid: 'main', parents: ['base'] },
                { oid: 'base', parents: [] },
            ],
            'merge',
        )
        expect(width).toBe(2)
        expect(rows.map((row) => row.lane)).toEqual([0, 1, 0, 0])
        expect(rows[3].above.map((line) => [line.from, line.to])).toEqual([[0, 0], [1, 0]])
        expect(rows[3].below).toEqual([])
    })
})
