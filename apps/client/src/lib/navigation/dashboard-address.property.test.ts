import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { DASHBOARD_PATH, FORMER_DASHBOARD_PATH, movedDashboardAddress } from './dashboard-address'

/**
 * A former Dashboard address, `/graphs` with any query and fragment, leads to `/dashboard` with the
 * same query and the same fragment: a saved link to a tab, a sign-in coming back and a link an older
 * Sync Server or Headless Client printed all land where they pointed. `DASHBOARD_ADDRESS_FUZZ_RUNS`
 * sets the run count.
 */
const RUNS = Number(process.env.DASHBOARD_ADDRESS_FUZZ_RUNS ?? 500)
const SEED = 20261216

const word = fc.stringMatching(/^[A-Za-z0-9._~%+-]{0,12}$/)
const query = fc.array(fc.tuple(fc.stringMatching(/^[a-z]{1,8}$/), word), { maxLength: 4 })
    .map((pairs) => (pairs.length === 0 ? '' : `?${pairs.map(([key, value]) => `${key}=${value}`).join('&')}`))
const fragment = fc.option(fc.stringMatching(/^[A-Za-z0-9=&._~-]{0,16}$/), { nil: null }).map((text) => (text === null ? '' : `#${text}`))

describe('movedDashboardAddress', () => {
    it('keeps the query and the fragment of any former address', () => {
        fc.assert(
            fc.property(query, fragment, (search, hash) => {
                const former = new URL(`${FORMER_DASHBOARD_PATH}${search}${hash}`, 'https://notes.example.org')
                const moved = new URL(movedDashboardAddress(former), 'https://notes.example.org')
                expect(moved.pathname).toBe(DASHBOARD_PATH)
                expect(moved.search).toBe(former.search)
                expect(moved.hash).toBe(former.hash)
                expect(moved.origin).toBe(former.origin)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
