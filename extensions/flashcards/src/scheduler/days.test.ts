import { afterEach, describe, expect, it } from 'vitest'

import { elapsedLocalDays, localDay, MS_PER_DAY, MS_PER_HOUR, startOfLocalDay } from './days'

/**
 * Local days, tested in named time zones. Node reads `process.env.TZ` again whenever it is
 * assigned, so each test sets the zone it is about and the hook puts the runner's own back.
 */
const runnerZone = process.env.TZ

function inZone(zone: string): void {
    process.env.TZ = zone
    // Fail here, not in a confusing assertion, if this runtime ignores the change.
    if (zone === 'UTC') expect(new Date(0).getTimezoneOffset()).toBe(0)
    else if (zone === 'Australia/Sydney') expect(new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset()).toBe(-660)
}

afterEach(() => {
    if (runnerZone === undefined) delete process.env.TZ
    else process.env.TZ = runnerZone
})

describe('localDay', () => {
    it('counts days since 1970-01-01 on the local calendar', () => {
        inZone('UTC')
        expect(localDay(0)).toBe(0)
        expect(localDay(Date.UTC(2026, 11, 4, 23, 59))).toBe(Date.UTC(2026, 11, 4) / MS_PER_DAY)
    })

    it('starts the day at local midnight, not at UTC midnight', () => {
        inZone('Australia/Sydney')
        // 2026-12-04 13:30 UTC is 00:30 on the 5th in Sydney (UTC+11 in summer).
        const halfPastMidnight = Date.UTC(2026, 11, 4, 13, 30)
        expect(localDay(halfPastMidnight)).toBe(Date.UTC(2026, 11, 5) / MS_PER_DAY)
        expect(localDay(halfPastMidnight - MS_PER_HOUR)).toBe(Date.UTC(2026, 11, 4) / MS_PER_DAY)
    })

    it('reads a year below 100 as that year, not as 1900 and after', () => {
        inZone('UTC')
        const yearFifty = new Date(0)
        yearFifty.setUTCFullYear(50, 0, 1)
        expect(localDay(yearFifty.getTime())).toBe(yearFifty.getTime() / MS_PER_DAY)
    })

    it('refuses a time that is not a number', () => {
        expect(() => localDay(Number.NaN)).toThrow(RangeError)
    })
})

describe('startOfLocalDay', () => {
    it('is local midnight', () => {
        inZone('America/New_York')
        const day = localDay(Date.UTC(2026, 5, 15, 16))
        expect(startOfLocalDay(day)).toBe(new Date(2026, 5, 15).getTime())
        expect(new Date(startOfLocalDay(day)).getHours()).toBe(0)
    })

    it('gives a 23-hour day when the clocks go forward and a 25-hour day when they go back', () => {
        inZone('Europe/London')
        const springForward = localDay(new Date(2026, 2, 29, 12).getTime())
        expect(startOfLocalDay(springForward + 1) - startOfLocalDay(springForward)).toBe(23 * MS_PER_HOUR)
        const fallBack = localDay(new Date(2026, 9, 25, 12).getTime())
        expect(startOfLocalDay(fallBack + 1) - startOfLocalDay(fallBack)).toBe(25 * MS_PER_HOUR)
    })

    it('starts a day whose clocks skip midnight at its first moment, 01:00', () => {
        // Brazil moved its clocks from 00:00 to 01:00 on 2018-11-04.
        inZone('America/Sao_Paulo')
        const day = Date.UTC(2018, 10, 4) / MS_PER_DAY
        const start = startOfLocalDay(day)
        expect(new Date(start).getHours()).toBe(1)
        expect(localDay(start)).toBe(day)
        expect(localDay(start - 1)).toBe(day - 1)
    })

    it('refuses a day number that is not whole', () => {
        expect(() => startOfLocalDay(1.5)).toThrow(RangeError)
    })
})

describe('elapsedLocalDays', () => {
    it('is 0 within one local day and 1 across local midnight, whatever the hours between', () => {
        inZone('Europe/London')
        const lateEvening = new Date(2026, 11, 4, 23, 59).getTime()
        expect(elapsedLocalDays(new Date(2026, 11, 4, 0, 1).getTime(), lateEvening)).toBe(0)
        expect(elapsedLocalDays(lateEvening, new Date(2026, 11, 5, 0, 1).getTime())).toBe(1)
    })

    it('counts days, not 24-hour spans, across a daylight-saving change', () => {
        inZone('Europe/London')
        // 23 hours of clock time, but two calendar days apart in name: Saturday 00:30 to Sunday 23:30
        // when Sunday is 23 hours long.
        const saturday = new Date(2026, 2, 28, 0, 30).getTime()
        const sunday = new Date(2026, 2, 29, 23, 30).getTime()
        expect(elapsedLocalDays(saturday, sunday)).toBe(1)
        expect(elapsedLocalDays(saturday, new Date(2026, 2, 30, 0, 30).getTime())).toBe(2)
    })

    it('is negative when the second moment is on an earlier day', () => {
        inZone('UTC')
        expect(elapsedLocalDays(Date.UTC(2026, 0, 3), Date.UTC(2026, 0, 1))).toBe(-2)
    })
})
