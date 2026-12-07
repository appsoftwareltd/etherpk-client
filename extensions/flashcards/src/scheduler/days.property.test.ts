import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'

import { elapsedLocalDays, localDay, MS_PER_HOUR, startOfLocalDay } from './days'

/**
 * Local days in zones east and west of UTC, with and without daylight saving, including half-hour
 * and 45-minute offsets and Lord Howe's half-hour change. Left out: zones that have moved their
 * clocks back across midnight (Newfoundland before 2011, Brazil, Lebanon), where a date comes
 * twice and no day count can be in step with the clock, and Samoa, which skipped a whole date.
 * Fixed seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt further or replay a failure.
 */
function fuzz(runs = 200): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const runnerZone = process.env.TZ
afterEach(() => {
    if (runnerZone === undefined) delete process.env.TZ
    else process.env.TZ = runnerZone
})

const zone = fc.constantFrom('UTC', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Pacific/Auckland')
const moment = fc.integer({ min: Date.UTC(1971, 0, 1), max: Date.UTC(2090, 0, 1) })

describe('local days', () => {
    it('hold every moment between the start of its day and the start of the next', () => {
        fc.assert(
            fc.property(zone, moment, (tz, ms) => {
                process.env.TZ = tz
                const day = localDay(ms)
                expect(startOfLocalDay(day)).toBeLessThanOrEqual(ms)
                expect(ms).toBeLessThan(startOfLocalDay(day + 1))
                expect(new Date(startOfLocalDay(day)).getDate()).toBe(new Date(ms).getDate())
            }),
            fuzz(),
        )
    })

    it('start where the day before ends, and last from 23 to 25 hours', () => {
        fc.assert(
            fc.property(zone, moment, (tz, ms) => {
                process.env.TZ = tz
                const day = localDay(ms)
                const start = startOfLocalDay(day)
                expect(localDay(start)).toBe(day)
                expect(localDay(start - 1)).toBe(day - 1)
                const length = startOfLocalDay(day + 1) - start
                expect(length).toBeGreaterThanOrEqual(23 * MS_PER_HOUR)
                expect(length).toBeLessThanOrEqual(25 * MS_PER_HOUR)
            }),
            fuzz(),
        )
    })

    it('count 0 days within one day, and never fewer for a later moment', () => {
        // Gaps under two days as often as long ones: crossing midnight a few hours apart is the case that matters.
        const gap = fc.oneof(fc.integer({ min: 0, max: 48 * MS_PER_HOUR }), fc.integer({ min: 0, max: 400 * 24 * MS_PER_HOUR }))
        fc.assert(
            fc.property(zone, moment, gap, fc.integer({ min: 0, max: 48 * MS_PER_HOUR }), (tz, from, later, more) => {
                process.env.TZ = tz
                const to = from + later
                expect(elapsedLocalDays(from, to)).toBeGreaterThanOrEqual(0)
                expect(elapsedLocalDays(from, to + more)).toBeGreaterThanOrEqual(elapsedLocalDays(from, to))
                expect(elapsedLocalDays(from, to) === 0).toBe(new Date(from).toDateString() === new Date(to).toDateString())
            }),
            fuzz(),
        )
    })
})
