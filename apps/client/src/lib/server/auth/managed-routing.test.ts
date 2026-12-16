import { describe, expect, it } from 'vitest'
import {
    buildManagedClientSsoCheckUrl,
    managedClientSsoCheckResponse,
    shouldAskWhetherSignedInElsewhere,
    shouldAttemptManagedClientSso,
} from './managed-routing'

describe('managed Client automatic SSO', () => {
    const documentRequest = {
        configured: true,
        method: 'GET',
        pathname: '/',
        acceptsHtml: true,
        sessionAvailable: false,
        suppressed: false,
        attempted: false,
        checked: false,
        arrivedFromAnotherOrigin: false,
    }

    it.each(['/', '/home', '/dashboard'])(
        'checks Corporate SSO for an anonymous document request to %s',
        (pathname) => {
            expect(shouldAttemptManagedClientSso({ ...documentRequest, pathname })).toBe(true)
        },
    )

    it('leaves the page an EBook reads in alone, because the app frames it', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, pathname: '/__etherpk-ebook/reader.html' })).toBe(false)
    })

    it('leaves the page an App Frame opens alone, because the app frames it', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, pathname: '/__etherpk-app/frame.html' })).toBe(false)
    })

    it('does not repeat a silent check on its immediate return request', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, attempted: true })).toBe(false)
    })

    // Without the marker every signed-out page load would run the check, four redirects through
    // Corporate each, until Corporate's per-address authorize limit answers raw JSON.
    it('does not check again for a while after a silent miss', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, checked: true })).toBe(false)
    })

    it('checks again on arrival from another origin, as from Corporate just after signing in there', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, checked: true, arrivedFromAnotherOrigin: true }))
            .toBe(true)
    })

    it("never repeats on the check's own return, which also arrives from Corporate", () => {
        expect(shouldAttemptManagedClientSso({
            ...documentRequest,
            attempted: true,
            checked: true,
            arrivedFromAnotherOrigin: true,
        })).toBe(false)
    })

    // A cacheable 303 would be replayed from the HTTP cache on Back and Forward, without its
    // cookies, until the browser gives up with ERR_TOO_MANY_REDIRECTS.
    it('answers the silent check with a redirect no cache may keep', () => {
        const response = managedClientSsoCheckResponse(new URL('https://app.example.com/graph/sync/demo-graph'))

        expect(response.status).toBe(303)
        expect(response.headers.get('location')).toBe('/auth/login?redirect=%2Fgraph%2Fsync%2Fdemo-graph&prompt=none')
        expect(response.headers.get('cache-control')).toBe('no-store')
    })

    it('keeps an explicit Client-only disconnect stable', () => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, suppressed: true })).toBe(false)
    })

    it('preserves the requested Client page in a silent login hand-off', () => {
        expect(buildManagedClientSsoCheckUrl(new URL('https://app.example.com/dashboard?view=shared')))
            .toBe('/auth/login?redirect=%2Fdashboard%3Fview%3Dshared&prompt=none')
    })

    it.each([
        { name: 'standalone mode', change: { configured: false } },
        { name: 'an existing Client session', change: { sessionAvailable: true } },
        { name: 'a non-document request', change: { acceptsHtml: false } },
        { name: 'a POST request', change: { method: 'POST' } },
        { name: 'an OAuth route', change: { pathname: '/auth/callback' } },
        { name: 'a SvelteKit asset', change: { pathname: '/_app/immutable/entry/start.js' } },
        // A service sends an extension's sign-in back there with its code in the query, which a
        // redirect through the account site would carry with it.
        { name: "an extension's sign-in return", change: { pathname: '/extension-sign-in' } },
    ])('does not check SSO for $name', ({ change }) => {
        expect(shouldAttemptManagedClientSso({ ...documentRequest, ...change })).toBe(false)
    })
})

// After a silent miss the Client does not check again on its own for thirty minutes. Within that
// time a page asks the account site whether the browser has signed in there since, and checks only
// on a yes (continueIfSignedInElsewhere), so a sign-in made there is noticed on the next load.
describe('asking the account site whether the browser has signed in there since', () => {
    const missedRecently = {
        configured: true,
        method: 'GET',
        pathname: '/dashboard',
        acceptsHtml: true,
        sessionAvailable: false,
        suppressed: false,
        attempted: false,
        checked: true,
        arrivedFromAnotherOrigin: false,
    }

    it('asks on a load the silent check skipped only because of a recent miss', () => {
        expect(shouldAskWhetherSignedInElsewhere(missedRecently)).toBe(true)
    })

    it.each([
        { name: 'no recent miss (the silent check runs instead)', change: { checked: false } },
        { name: 'an arrival from another site (the silent check runs instead)', change: { arrivedFromAnotherOrigin: true } },
        { name: "the silent check's own return", change: { attempted: true } },
        { name: 'a signed-in visit', change: { sessionAvailable: true } },
        { name: 'a browser that forgot Managed Sync here', change: { suppressed: true } },
        { name: 'a Client with no Managed Sync', change: { configured: false } },
        { name: 'a sign-in or sign-out step', change: { pathname: '/auth/signing-out' } },
        { name: "an extension's sign-in return", change: { pathname: '/extension-sign-in' } },
        { name: 'a non-document request', change: { acceptsHtml: false } },
    ])('does not ask for $name', ({ change }) => {
        expect(shouldAskWhetherSignedInElsewhere({ ...missedRecently, ...change })).toBe(false)
    })
})
