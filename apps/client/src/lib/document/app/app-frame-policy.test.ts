import { describe, expect, it } from 'vitest'

import { APP_FRAME_ALLOW, APP_FRAME_PAGE, APP_FRAME_PATH, APP_FRAME_SANDBOX, appDocumentPolicy, appFrameHeaders, appFramePolicy, appFrameSandboxAttribute } from './app-frame-policy'

const directives = (policy: string) => new Map(policy.split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]))

describe('the policy of an App Frame', () => {
    it('gives the frame scripts and nothing else: no origin, no popups, no forms, no way to the page around it', () => {
        expect(APP_FRAME_SANDBOX).toBe('allow-scripts')
        expect(directives(appFramePolicy()).get('sandbox')).toEqual(['allow-scripts'])
        expect(APP_FRAME_ALLOW).toBe('')
    })

    it.each([['the page', appFramePolicy()], ['an app’s own document', appDocumentPolicy()]])('leaves %s no network', (_what, policy) => {
        const read = directives(policy)
        expect(read.get('default-src')).toEqual(["'none'"])
        expect(read.get('connect-src')).toEqual(["'none'"])
        expect(read.get('frame-src')).toEqual(["'none'"])
        expect(read.get('form-action')).toEqual(["'none'"])
        expect(read.get('base-uri')).toEqual(["'none'"])
        // Nothing in it names a host, a scheme that reaches one, or the Client's own origin.
        for (const [name, sources] of read) {
            if (name === 'frame-ancestors' || name === 'sandbox') continue
            for (const source of sources) expect(["'none'", "'unsafe-inline'", 'blob:', 'data:']).toContain(source)
        }
    })

    it('runs script from the block and from the blob addresses of kept imports, and never evaluates text', () => {
        expect(directives(appFramePolicy()).get('script-src')).toEqual(["'unsafe-inline'", 'blob:'])
        expect(appFramePolicy()).not.toContain('unsafe-eval')
    })

    it('leaves the frame no attribute in a browser, where the page’s own answer sandboxes it, and keeps the attribute in a Native App', () => {
        // A browser asks no service worker for the page of a frame whose attribute leaves it no origin.
        expect(appFrameSandboxAttribute({ nativeApp: false })).toBeNull()
        expect(appFrameSandboxAttribute({ nativeApp: true })).toBe(APP_FRAME_SANDBOX)
        expect(directives(appFramePolicy()).get('sandbox')).toEqual(['allow-scripts'])
    })

    it('lets only the Client frame the page', () => {
        expect(directives(appFramePolicy()).get('frame-ancestors')).toEqual(["'self'"])
    })

    it('writes into a document only what a meta tag can carry', () => {
        expect(appDocumentPolicy()).not.toContain('sandbox')
        expect(appDocumentPolicy()).not.toContain('frame-ancestors')
    })

    it('answers with its policy, no DNS prefetching and no referrer', () => {
        expect(appFrameHeaders()).toEqual({ 'Content-Security-Policy': appFramePolicy(), 'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer' })
    })

    it('is a page of the Client’s own origin that takes a document from its parent alone', () => {
        expect(APP_FRAME_PATH).toBe('/__etherpk-app/frame.html')
        expect(APP_FRAME_PAGE).toContain('e.source!==parent')
        expect(APP_FRAME_PAGE).toContain("d.type!=='document'")
        expect(APP_FRAME_PAGE).not.toMatch(/https?:/)
    })
})
