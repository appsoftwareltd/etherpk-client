import { describe, expect, it } from 'vitest'

import { DEFAULT_SETTINGS, readSettings } from './settings'

const from = (values: Record<string, string>) => ({ get: (id: string) => values[id] })

describe('Flashcards settings', () => {
    it('uses the defaults for settings left empty', () => {
        expect(readSettings(from({}))).toEqual({ values: DEFAULT_SETTINGS, problems: [] })
    })

    it('reads each setting the person typed', () => {
        const { values, problems } = readSettings(from({ 'desired-retention': '85', 'new-per-day': ' 5 ', 'reviews-per-day': '0', 'bury-related': 'false' }))
        expect(values).toEqual({ desiredRetention: 0.85, newPerDay: 5, reviewsPerDay: 0, buryRelated: false })
        expect(problems).toEqual([])
    })

    it('takes a percentage written with its sign', () => {
        expect(readSettings(from({ 'desired-retention': '92%' })).values.desiredRetention).toBe(0.92)
    })

    it('keeps the default and says why for a value it cannot use', () => {
        const { values, problems } = readSettings(from({ 'desired-retention': '0.9', 'new-per-day': 'lots' }))
        expect(values.desiredRetention).toBe(0.9)
        expect(values.newPerDay).toBe(20)
        expect(problems.map((problem) => problem.id)).toEqual(['desired-retention', 'new-per-day'])
        expect(problems[0].message).toContain('from 70 to 99')
    })

    it('refuses a retention outside 70 to 99', () => {
        expect(readSettings(from({ 'desired-retention': '100' })).problems).toHaveLength(1)
        expect(readSettings(from({ 'desired-retention': '69' })).problems).toHaveLength(1)
    })
})
