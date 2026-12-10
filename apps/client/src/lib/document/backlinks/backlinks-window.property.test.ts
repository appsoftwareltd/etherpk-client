/**
 * The backlinks window (`backlinks-window.ts`) over any run of answers, Show 50 more, Show all and
 * frames. After every step:
 *
 * - What is drawn is a prefix of what is wanted, which is a prefix of the answer.
 * - What is wanted is the first 50 (or all, when there are fewer), a whole number of pages, or the
 *   whole answer; after Show all, always the whole answer, refreshes included.
 * - A refresh never folds the list back: what is wanted shrinks only when the answer does.
 * - A frame draws no more than a frame's worth of quoted lines, unless it drew one group alone.
 * - Drawing always finishes: with no more steps, frames bring what is drawn up to what is wanted.
 *
 * Fixed seed; `BACKLINKS_FUZZ_SEED` and `BACKLINKS_FUZZ_RUNS` hunt further.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { BACKLINK_PAGE, REFS_PER_FRAME, createBacklinksWindow, type WindowGroup } from './backlinks-window'

const FUZZ: fc.Parameters<unknown> = {
    numRuns: Number(process.env.BACKLINKS_FUZZ_RUNS ?? 300),
    seed: process.env.BACKLINKS_FUZZ_SEED === undefined ? 20261209 : Number(process.env.BACKLINKS_FUZZ_SEED),
}

type Step = { answer: number[] } | { more: true } | { all: true } | { frame: true }

const answer = fc.array(fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 1, max: 12 }) }, { weight: 1, arbitrary: fc.integer({ min: 30, max: 120 }) }), {
    maxLength: 260,
    // Lengths across the whole range: fast-check's default keeps arrays short, under one page.
    size: 'max',
})
const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 2, arbitrary: answer.map((sizes) => ({ answer: sizes })) },
    { weight: 2, arbitrary: fc.constant({ more: true as const }) },
    { weight: 1, arbitrary: fc.constant({ all: true as const }) },
    { weight: 6, arbitrary: fc.constant({ frame: true as const }) },
)

describe('backlinks window', () => {
    it('draws a prefix of what is wanted, a frame at a time, and always finishes', () => {
        fc.assert(
            fc.property(answer, fc.array(step, { maxLength: 60 }), (first, steps) => {
                const frames: (() => void)[] = []
                const window = createBacklinksWindow({
                    onChange() {},
                    requestFrame: (callback) => frames.push(callback),
                    cancelFrame() {},
                })
                let groups: WindowGroup[] = []
                let all = false
                const linesIn = (from: number, to: number) => groups.slice(from, to).reduce((n, g) => n + Math.max(1, g.refs.length), 0)
                const check = () => {
                    const { drawn, wanted, total } = window.state()
                    expect(total).toBe(groups.length)
                    expect(drawn).toBeGreaterThanOrEqual(0)
                    expect(drawn).toBeLessThanOrEqual(wanted)
                    expect(wanted).toBeLessThanOrEqual(total)
                    if (all) expect(wanted).toBe(total)
                    else expect(wanted === total || (wanted % BACKLINK_PAGE === 0 && wanted >= Math.min(BACKLINK_PAGE, total))).toBe(true)
                }
                const runFrame = () => {
                    const due = frames.splice(0)
                    for (const callback of due) {
                        const before = window.state().drawn
                        callback()
                        const after = window.state().drawn
                        if (after - before > 1) expect(linesIn(before, after)).toBeLessThanOrEqual(REFS_PER_FRAME)
                    }
                }
                const toGroups = (sizes: number[]) => sizes.map((n) => ({ refs: Array.from({ length: n }) }))

                groups = toGroups(first)
                window.setGroups(groups)
                check()
                for (const next of steps) {
                    const wantedBefore = window.state().wanted
                    const totalBefore = groups.length
                    if ('answer' in next) {
                        groups = toGroups(next.answer)
                        window.setGroups(groups)
                        // A refresh never folds the list back.
                        if (groups.length >= totalBefore) expect(window.state().wanted).toBeGreaterThanOrEqual(Math.min(wantedBefore, groups.length))
                    } else if ('more' in next) window.showMore()
                    else if ('all' in next) {
                        window.showAll()
                        all = true
                    } else runFrame()
                    check()
                }
                // Drawing always finishes.
                for (let guard = 0; guard < 10_000 && frames.length > 0; guard++) runFrame()
                expect(window.state().drawn).toBe(window.state().wanted)
            }),
            FUZZ,
        )
    })
})
