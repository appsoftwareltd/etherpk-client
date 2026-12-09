import { describe, expect, it } from 'vitest'

import type { ScopeCounts } from '../model/model'
import { aheadButtonWords, aheadDayWords, chosenDoneWords, suspendedWords, comesBackIn, comesBackWords, doneWords, dueWords, earlyButtonWords, limitWords, restWords, untilWords } from './words'

const time = (date: Date) => date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

describe('how long until a Flashcard comes back', () => {
    it('says whole minutes, rounded up, then hours', () => {
        expect(comesBackIn(5_000)).toBe('1 minute')
        expect(comesBackIn(60_000)).toBe('1 minute')
        expect(comesBackIn(9 * 60_000 + 59_000)).toBe('10 minutes')
        expect(comesBackIn(59 * 60_000 + 54_000)).toBe('1 hour')
        expect(comesBackIn(90 * 60_000)).toBe('1.5 hours')
    })
})

describe('when a Flashcard not due comes due', () => {
    // Noon on Monday 7 December 2026, in the device's own time zone.
    const now = new Date(2026, 11, 7, 12, 0).getTime()

    it('says the time of day while it comes back today', () => {
        const soon = new Date(2026, 11, 7, 12, 10)
        expect(dueWords(soon.getTime(), now)).toBe(`at ${time(soon)}`)
        expect(untilWords(soon.getTime(), now)).toBe(time(soon))
    })

    it('says the time, not tomorrow, for a step that crosses midnight', () => {
        const late = new Date(2026, 11, 7, 23, 55).getTime()
        const step = new Date(2026, 11, 8, 0, 5)
        expect(dueWords(step.getTime(), late)).toBe(`at ${time(step)}`)
    })

    it('says tomorrow, then the day and date', () => {
        expect(dueWords(new Date(2026, 11, 8, 15, 0).getTime(), now)).toBe('tomorrow')
        expect(untilWords(new Date(2026, 11, 8, 15, 0).getTime(), now)).toBe('tomorrow')
        const friday = new Date(2026, 11, 11, 9, 0)
        const words = friday.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
        expect(dueWords(friday.getTime(), now)).toBe(`on ${words}`)
        expect(untilWords(friday.getTime(), now)).toBe(words)
    })
})

describe('the Review Ahead button', () => {
    const now = new Date(2026, 11, 7, 12, 0).getTime()
    const offer = (date: Date, count = 3) => ({ day: 0, at: date.getTime(), count })

    it('names the day: tomorrow, a weekday within the week, then a date', () => {
        expect(aheadDayWords(new Date(2026, 11, 8, 4).getTime(), now)).toBe("tomorrow's")
        const friday = new Date(2026, 11, 11, 4)
        expect(aheadDayWords(friday.getTime(), now)).toBe(`${friday.toLocaleDateString(undefined, { weekday: 'long' })}'s`)
        const far = new Date(2026, 11, 19, 4)
        expect(aheadDayWords(far.getTime(), now)).toBe(`${far.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}'s`)
    })

    it('says too while Flashcards wait today, and now once none do', () => {
        expect(aheadButtonWords(offer(new Date(2026, 11, 8, 4)), now, true)).toBe("Review tomorrow's 3 too")
        expect(aheadButtonWords(offer(new Date(2026, 11, 8, 4), 1), now, false)).toBe("Review tomorrow's 1 now")
    })
})

describe('why nothing waits now', () => {
    const now = new Date(2026, 11, 7, 12, 0).getTime()
    const counts = (overrides: Partial<ScopeCounts> = {}): ScopeCounts => ({ due: 0, new: 0, learning: 0, later: 0, nextAt: null, held: 0, limited: 0, total: 5, suspended: 0, unfinished: 0, ...overrides })
    const week = [0, 0, 0, 0, 0, 0, 0]

    it('counts the Flashcards that come back today, so the button under it has something to name', () => {
        expect(comesBackWords(2, now + 9 * 60_000, now)).toBe('2 Flashcards come back today, the first in 9 minutes.')
        expect(comesBackWords(1, now + 9 * 60_000, now)).toBe('1 Flashcard comes back in 9 minutes.')
        // A skipped one alone: no step waits, so none is counted.
        expect(comesBackWords(0, now + 40 * 60_000, now)).toBe('The next Flashcard comes back in 40 minutes.')
        expect(earlyButtonWords(1)).toBe('Review it now')
        expect(earlyButtonWords(2)).toBe('Review those 2 now')
    })

    it('gives one reason, the first that holds', () => {
        expect(restWords(counts({ total: 0, unfinished: 2 }), week, null, now)).toBe('Nothing here can be reviewed yet.')
        expect(restWords(counts({ total: 0 }), week, null, now)).toBe('There are no Flashcards here yet.')
        expect(restWords(counts({ suspended: 5 }), week, null, now)).toBe('Every Flashcard here is suspended.')
        expect(restWords(counts({ later: 2, nextAt: now + 60_000 }), [2, 3, 0, 0, 0, 0, 0], null, now)).toBe('2 Flashcards come back today, the first in 1 minute.')
        expect(restWords(counts(), [0, 3, 0, 0, 0, 0, 0], null, now)).toBe('3 Flashcards come tomorrow.')
        expect(restWords(counts(), [0, 0, 0, 1, 0, 0, 0], null, now)).toBe('1 Flashcard comes in 3 days.')
        const far = new Date(2026, 11, 19, 4)
        expect(restWords(counts(), week, { day: 0, at: far.getTime(), count: 2 }, now)).toBe(`The next Flashcard comes on ${far.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`)
        expect(restWords(counts(), week, null, now)).toBe('Nothing comes due in the next week.')
    })

    it('ends a Review with the same reason, after saying it is over', () => {
        expect(doneWords(counts({ later: 2, nextAt: now + 8 * 60_000 }), week, null, now)).toBe('Nothing else is due now. 2 Flashcards come back today, the first in 8 minutes.')
        expect(doneWords(counts(), [0, 3, 0, 0, 0, 0, 0], null, now)).toBe('Nothing else is due here today. 3 Flashcards come tomorrow.')
        expect(doneWords(counts({ suspended: 5 }), week, null, now)).toBe('Every Flashcard here is suspended. Resume one from the side bar to review it.')
        expect(doneWords(counts({ total: 0 }), week, null, now)).toBe('There are no Flashcards here yet. To make one, add [[Flashcard]] to the end of a block.')
        expect(doneWords(counts({ total: 0, unfinished: 1 }), week, null, now)).toBe('Nothing here can be reviewed yet.')
    })

    it('says what the daily limits hold past tomorrow', () => {
        expect(limitWords(0)).toBeNull()
        expect(limitWords(1)).toBe('1 more waits for the daily limits.')
        expect(limitWords(60)).toBe('60 more wait for the daily limits.')
    })
})

describe('the end of a Review of chosen Flashcards', () => {
    const now = new Date(2026, 11, 7, 12, 0).getTime()

    it('says it is done when none waits', () => {
        expect(chosenDoneWords(1, 0, null, now)).toBe('Done with this Flashcard.')
        expect(chosenDoneWords(3, 0, null, now)).toBe('Done with these 3 Flashcards.')
    })

    it('says when one answered Again comes back', () => {
        expect(chosenDoneWords(1, 1, now + 60_000, now)).toBe('This Flashcard comes back in 1 minute.')
        expect(chosenDoneWords(3, 1, now + 10 * 60_000, now)).toBe('1 Flashcard comes back in 10 minutes.')
        expect(chosenDoneWords(3, 2, now + 60_000, now)).toBe('2 Flashcards come back today, the first in 1 minute.')
    })
})

describe('what Suspend and Resume say they did', () => {
    it('confirms them, one or several', () => {
        expect(suspendedWords(1, true)).toBe('Suspended. It will not come up until you resume it.')
        expect(suspendedWords(3, true)).toBe('Suspended 3 Flashcards. They will not come up until you resume them.')
        expect(suspendedWords(1, false)).toBe('Resumed. It comes up for review again.')
        expect(suspendedWords(2, false)).toBe('Resumed 2 Flashcards. They come up for review again.')
    })
})
