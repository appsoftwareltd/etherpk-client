import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { oneAtATime } from './one-at-a-time'

/**
 * Whatever each write takes and whichever of them fail: no two run at once, they start in the
 * order the calls were made, each caller hears its own outcome, and so the last value written is
 * the last one asked for.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SETTINGS_FUZZ_SEED
    return { numRuns: Number(process.env.SETTINGS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

/** A write: how many ticks it takes, and whether it fails. */
const write = fc.record({ ticks: fc.integer({ min: 0, max: 5 }), fails: fc.boolean() })

/** Let `n` turns of the microtask queue go by. */
async function ticks(n: number): Promise<void> {
    for (let i = 0; i < n; i++) await Promise.resolve()
}

describe('oneAtATime', () => {
    it('runs the writes one at a time, in the order asked, and the last asked is the last written', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(write, { minLength: 1, maxLength: 8 }), async (writes) => {
                const events: string[] = []
                let running = 0
                let written: number | null = null
                const save = oneAtATime(async (index: number) => {
                    running++
                    expect(running).toBe(1)
                    events.push(`start ${index}`)
                    await ticks(writes[index].ticks)
                    running--
                    if (writes[index].fails) throw new Error(`write ${index} failed`)
                    written = index
                })
                const outcomes = await Promise.allSettled(writes.map((_, index) => save(index)))

                expect(events).toEqual(writes.map((_, index) => `start ${index}`))
                outcomes.forEach((outcome, index) => expect(outcome.status).toBe(writes[index].fails ? 'rejected' : 'fulfilled'))
                const lastLanded = writes.map((w, index) => (w.fails ? -1 : index)).reduce((a, b) => Math.max(a, b), -1)
                expect(written).toBe(lastLanded === -1 ? null : lastLanded)
            }),
            fuzz(300),
        )
    })
})
