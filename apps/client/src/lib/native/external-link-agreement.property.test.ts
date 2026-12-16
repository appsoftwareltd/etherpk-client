import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { opensAnotherSite } from '@appsoftwareltd/etherpk-shared'

vi.mock('$app/navigation', () => ({ goto: vi.fn() }))

import { externalAddress } from './links'

/**
 * The open-external mark (ExternalLinkMark, `opensAnotherSite`) is drawn on exactly the web links
 * a Native App hands to the system (`externalAddress`): a link marked as leaving the app leaves it,
 * and a link that leaves the app is marked. Run count: EXTERNAL_LINK_RUNS (default 500).
 */
const RUNS = Number(process.env.EXTERNAL_LINK_RUNS ?? 500)
const ORIGINS = ['https://installed.app.etherpk.com', 'http://localhost:5173']

/** Web addresses near the app's own: the same host on another scheme or port, a longer host, paths. */
const nearby = fc
    .tuple(
        fc.constantFrom('http', 'https'),
        fc.constantFrom('installed.app.etherpk.com', 'localhost', 'app.etherpk.com', 'installed.app.etherpk.com.example.com'),
        fc.constantFrom('', ':5173', ':8080', ':443', ':80'),
        fc.constantFrom('', '/', '/account', '/account/tokens?x=1', '#top'),
    )
    .map(([scheme, host, port, path]) => `${scheme}://${host}${port}${path}`)
const relative = fc.constantFrom('/dashboard', '?tab=sync', '#heading', 'account/tokens', '/')

describe('the open-external mark and the links a Native App sends out', () => {
    it('agree on every web link', () => {
        fc.assert(
            fc.property(fc.oneof(nearby, relative, fc.webUrl({ withQueryParameters: true, withFragments: true })), fc.constantFrom(...ORIGINS), (href, origin) => {
                expect(opensAnotherSite(href, `${origin}/dashboard`)).toBe(externalAddress(href, origin) !== null)
            }),
            { seed: 20261209, numRuns: RUNS },
        )
    })
})
