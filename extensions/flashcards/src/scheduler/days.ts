/**
 * Calendar days in the person's own time zone, for the scheduler.
 *
 * FSRS-6 counts time in whole days, and a Review's interval is a number of days, so the scheduler
 * needs one definition of "a day". It is the local calendar day, starting at local midnight, the
 * same day the journal names. There is no later rollover hour (Anki's default is 4 am): a Review at
 * 00:30 belongs to the new day, as a journal entry written then does.
 *
 * A day is named by a day number: whole days since 1970-01-01, counted on the local calendar. Day
 * numbers are plain integers, so "three days later" is `day + 3` whatever the clocks do, while a
 * local day may last 23 or 25 hours across a daylight-saving change.
 */

export const MS_PER_MINUTE = 60_000
export const MS_PER_HOUR = 60 * MS_PER_MINUTE
/** 24 hours: the length of a UTC day, and of most local days. */
export const MS_PER_DAY = 24 * MS_PER_HOUR

/**
 * The local calendar day `ms` falls on, as a day number.
 *
 * The local year, month and date of the moment are read and the same date is placed on the UTC
 * calendar, where every day is exactly 24 hours long, so the division is exact. `setUTCFullYear`
 * stands in for `Date.UTC`, which reads a year from 0 to 99 as 1900 to 1999.
 */
export function localDay(ms: number): number {
    if (!Number.isFinite(ms)) throw new RangeError(`localDay needs a finite time, not ${ms}.`)
    const local = new Date(ms)
    const utc = new Date(0)
    utc.setUTCFullYear(local.getFullYear(), local.getMonth(), local.getDate())
    return utc.getTime() / MS_PER_DAY
}

/**
 * The first moment of local day `day`, in ms: local midnight, or the first moment after it on a
 * day whose clocks skip midnight (a zone that springs forward at 00:00 starts that day at 01:00).
 *
 * The inverse of `localDay` at the start of a day: `localDay(startOfLocalDay(d)) === d`.
 */
export function startOfLocalDay(day: number): number {
    if (!Number.isInteger(day)) throw new RangeError(`startOfLocalDay needs a whole day number, not ${day}.`)
    const utc = new Date(day * MS_PER_DAY)
    // Midnight on 1 January 1970, local time, moved to the same date as the day number. A local
    // time inside a skipped hour is read with the offset before the change, which lands after
    // the gap: the first moment the day has.
    const local = new Date(1970, 0, 1)
    local.setFullYear(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate())
    return local.getTime()
}

/**
 * Whole local days from `from` to `to`: 0 when both fall on the same local day, whatever their
 * times, and 1 from 23:59 to 00:01 the next morning. Negative when `to` is on an earlier day.
 */
export function elapsedLocalDays(from: number, to: number): number {
    return localDay(to) - localDay(from)
}
