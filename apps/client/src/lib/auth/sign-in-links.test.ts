import { describe, expect, it } from 'vitest'
import { currentReturnPath, managedSignInHref, returnHereSignedIn, signInReturnPath, syncConnectHref } from './sign-in-links'

describe('sign-in links', () => {
    it('carries the page to come back to through managed sign-in', () => {
        expect(managedSignInHref('/graph/sync/graph-1/Meeting%20notes?view=a'))
            .toBe('/auth/login?redirect=%2Fgraph%2Fsync%2Fgraph-1%2FMeeting%2520notes%3Fview%3Da')
        expect(managedSignInHref()).toBe('/auth/login')
    })

    it('carries the page to come back to through Sync settings', () => {
        expect(syncConnectHref('/graph/sync/graph-1')).toBe('/dashboard?sync=connect&return=%2Fgraph%2Fsync%2Fgraph-1')
        expect(syncConnectHref()).toBe('/dashboard?sync=connect')
    })

    // A sign-in started on the Dashboard comes back to the same tab and server sub-tab, marked so
    // the page says it worked, with no notice from an earlier arrival carried along.
    it('comes back to the page a sign-in started on, tab and sub-tab included, marked as signed in', () => {
        expect(returnHereSignedIn(new URL('https://app.example.com/dashboard?tab=sync&server=sync.example.com')))
            .toBe('/dashboard?tab=sync&server=sync.example.com&managed=connected')
        expect(returnHereSignedIn(new URL('https://app.example.com/dashboard'))).toBe('/dashboard?managed=connected')
        expect(returnHereSignedIn(new URL('https://app.example.com/dashboard?managed=signed-out&sync=disconnected&tab=device')))
            .toBe('/dashboard?tab=device&managed=connected')
    })

    // The home page only says what EtherPK is, so there is nothing to come back to once signed in:
    // the person came for their graphs.
    it('goes on to the Dashboard, marked as signed in, from the home page', () => {
        for (const page of ['/home', '/home?ref=launch', '/home/']) {
            expect(signInReturnPath(new URL(`https://app.example.com${page}`))).toBe('/dashboard?managed=connected')
        }
    })

    it('comes back to any other page the sign-in started on', () => {
        expect(signInReturnPath(new URL('https://app.example.com/graph/sync/graph-1/d/Garden?view=a'))).toBe('/graph/sync/graph-1/d/Garden?view=a')
        expect(signInReturnPath(new URL('https://app.example.com/dashboard?tab=sync'))).toBe('/dashboard?tab=sync')
        expect(signInReturnPath(new URL('https://app.example.com/homework'))).toBe('/homework')
    })

    it('reads the return path from a location or URL, query included', () => {
        expect(currentReturnPath(new URL('https://app.example.com/graph/sync/graph-1?view=a#top'))).toBe('/graph/sync/graph-1?view=a')
    })
})
