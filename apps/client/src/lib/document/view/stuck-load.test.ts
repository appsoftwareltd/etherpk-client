import { describe, expect, it } from 'vitest'

import { STUCK_LOAD_MESSAGE, STUCK_LOAD_MS, stuckLoadLimit } from './stuck-load'

describe('how long an editor waits for its text before it says the load is stuck', () => {
    it('is ten seconds', () => {
        expect(STUCK_LOAD_MS).toBe(10_000)
        expect(stuckLoadLimit(undefined, true)).toBe(10_000)
        expect(stuckLoadLimit(undefined, false)).toBe(10_000)
    })
    it('takes a spec’s shorter limit on a dev server, and never in a build', () => {
        expect(stuckLoadLimit(300, true)).toBe(300)
        expect(stuckLoadLimit(300, false)).toBe(10_000)
    })
    it('ignores a limit that is no number of milliseconds', () => {
        for (const given of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '300', null]) expect(stuckLoadLimit(given, true)).toBe(10_000)
    })
    it('says what is happening in one sentence of its own', () => {
        expect(STUCK_LOAD_MESSAGE).toMatch(/^This page is taking a long time to load\./)
    })
})
