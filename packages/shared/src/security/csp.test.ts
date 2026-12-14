import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { cspDirectives, inlineScriptHashes } from './csp'
import { PLAYER_FRAME_HOSTS } from './frame-hosts'

function appHtml(body: string): string {
    const path = join(mkdtempSync(join(tmpdir(), 'csp-')), 'app.html')
    writeFileSync(path, body)
    return path
}

const THEME_SCRIPT = '\n  document.documentElement.dataset.theme = "dark"\n'

describe('inlineScriptHashes', () => {
    it('hashes the exact bytes between the script tags', () => {
        const path = appHtml(`<head><script>${THEME_SCRIPT}</script></head>`)
        const expected = `sha256-${createHash('sha256').update(THEME_SCRIPT).digest('base64')}`
        expect(inlineScriptHashes(path)).toEqual([expected])
    })

    it('ignores scripts loaded from a src, which script-src self already covers', () => {
        const path = appHtml('<head><script defer src="https://example.test/a.js"></script></head>')
        expect(inlineScriptHashes(path)).toEqual([])
    })

    it('hashes every inline script, not only the first', () => {
        const path = appHtml('<head><script>a()</script><script>b()</script></head>')
        expect(inlineScriptHashes(path)).toHaveLength(2)
    })

    it('tracks an edit to the template rather than going stale', () => {
        const before = inlineScriptHashes(appHtml('<script>a()</script>'))
        const after = inlineScriptHashes(appHtml('<script>a() // changed</script>'))
        expect(before).not.toEqual(after)
    })
})

describe('cspDirectives', () => {
    const path = appHtml(`<head><script>${THEME_SCRIPT}</script></head>`)

    it('allows only same-origin scripts and the template hash', () => {
        const scriptSrc = cspDirectives({ appHtmlPath: path })['script-src']
        expect(scriptSrc).toContain("'self'")
        expect(scriptSrc).not.toContain('https://analytics.appsoftware.com')
        expect(scriptSrc.some((source) => source.startsWith('sha256-'))).toBe(true)
        expect(scriptSrc).not.toContain("'unsafe-inline'")
        expect(scriptSrc).not.toContain("'unsafe-eval'")
    })

    it('names no analytics host: Corporate adds one per response, and only when analytics is configured', () => {
        // The policy is baked into the image, and whether analytics runs is a deployment
        // setting (ANALYTICS_WEBSITE_ID), so the build names no third-party host.
        const directives = cspDirectives({ appHtmlPath: path })
        expect(directives['connect-src']).not.toContain('https://analytics.appsoftware.com')
    })

    it('loads styles and fonts from the app itself, never from Google Fonts', () => {
        // Inter is bundled with each app, so a page load tells no third party the visitor's
        // address.
        const directives = cspDirectives({ appHtmlPath: path })
        expect(directives['style-src']).toEqual(["'self'", "'unsafe-inline'"])
        expect(directives['font-src']).toEqual(["'self'", 'data:'])
    })

    it('allows WebAssembly compilation, which the SQLite document index needs', () => {
        // Narrower than 'unsafe-eval': it permits WASM compilation and nothing else.
        expect(cspDirectives({ appHtmlPath: path })['script-src']).toContain("'wasm-unsafe-eval'")
    })

    it('forbids plugins, base tag rewriting and framing', () => {
        const directives = cspDirectives({ appHtmlPath: path })
        expect(directives['object-src']).toEqual(["'none'"])
        expect(directives['base-uri']).toEqual(["'self'"])
        expect(directives['frame-ancestors']).toEqual(["'none'"])
    })

    it('sets no form-action, which would break cross-origin managed sign out', () => {
        // Chrome enforces form-action across a form POST's redirect chain, and managed sign out
        // is a same-origin POST that redirects to Corporate. See the note in csp.ts.
        expect(cspDirectives({ appHtmlPath: path })['form-action']).toBeUndefined()
    })

    it('pins connect-src to the app itself when it only talks to itself', () => {
        const connectSrc = cspDirectives({ appHtmlPath: path })['connect-src']
        expect(connectSrc).toEqual(["'self'", 'blob:'])
    })

    it('lets the app read its own object URLs, which an asset viewer needs', () => {
        // Asset bytes already reach <img> and <video> as blob: URLs; a viewer that PARSES them
        // (pdf.js fetches the file it is given) goes through connect-src instead. Without this
        // the PDF tab could not read the file at all. A blob: URL is same-origin and addresses
        // nothing outside the app, so this grants no reach it did not already have.
        expect(cspDirectives({ appHtmlPath: path })['connect-src']).toContain('blob:')
        // And it is NOT a way back to framing: ADR 0055's directives are untouched.
        expect(cspDirectives({ appHtmlPath: path })['object-src']).toEqual(["'none'"])
        expect(cspDirectives({ appHtmlPath: path })['frame-src']).toBeUndefined()
    })

    it("frames the video players' hosts beside the app's own origin, and only where an app asks (ADR 0137)", () => {
        // 'self' is what frames fell back to through default-src before any frame-src, and the
        // Theme editor's preview is framed from the app's own origin (its service worker's route).
        const frameSrc = cspDirectives({ appHtmlPath: path, frameHosts: PLAYER_FRAME_HOSTS })['frame-src']
        expect(frameSrc).toEqual(["'self'", 'https://www.youtube-nocookie.com', 'https://player.vimeo.com'])
    })

    it('takes only https origins as frame hosts, so no object URL or whole scheme is framed (ADR 0055)', () => {
        expect(() => cspDirectives({ appHtmlPath: path, frameHosts: ['blob:'] })).toThrow(/https origins/)
        expect(() => cspDirectives({ appHtmlPath: path, frameHosts: ['https:'] })).toThrow(/https origins/)
        expect(() => cspDirectives({ appHtmlPath: path, frameHosts: ["'self'"] })).toThrow(/https origins/)
    })

    it('opens connect-src to any HTTPS origin for the Client, whose Sync Server is configurable', () => {
        const connectSrc = cspDirectives({ appHtmlPath: path, allowArbitrarySyncOrigins: true })['connect-src']
        expect(connectSrc).toContain('https:')
        expect(connectSrc).toContain('wss:')
    })

    it("reaches a model server on the person's own machine over loopback, and no other plain-HTTP address (ADR 0147)", () => {
        const connectSrc = cspDirectives({ appHtmlPath: path, allowArbitrarySyncOrigins: true, allowLoopbackHttp: true })['connect-src']
        expect(connectSrc).toEqual(expect.arrayContaining(['http://localhost:*', 'http://127.0.0.1:*']))
        // CSP's host grammar has no IPv6 literal: Chrome logs `http://[::1]:*` as an invalid source.
        expect(connectSrc.some((source) => source.includes('['))).toBe(false)
        // Loopback only: a whole scheme would let the page talk to any plain-HTTP host.
        expect(connectSrc).not.toContain('http:')
        expect(cspDirectives({ appHtmlPath: path, allowArbitrarySyncOrigins: true })['connect-src']).not.toContain('http://localhost:*')
    })

    it('opens a WebSocket to the Git Bridge on loopback, and to no other plain address (ADR 0202)', () => {
        const connectSrc = cspDirectives({ appHtmlPath: path, allowGitBridge: true })['connect-src']
        expect(connectSrc).toContain('ws://127.0.0.1:*')
        expect(connectSrc).not.toContain('ws:')
        expect(cspDirectives({ appHtmlPath: path, allowLoopbackHttp: true })['connect-src']).not.toContain('ws://127.0.0.1:*')
    })

    it('adds the plain-text schemes only in development', () => {
        expect(cspDirectives({ appHtmlPath: path, dev: true })['connect-src']).toContain('ws:')
        expect(cspDirectives({ appHtmlPath: path })['connect-src']).not.toContain('ws:')
    })

    it('adds the plain-text schemes for a plain-HTTP loopback deployment too', () => {
        // docker/staging serves the Client over http on *.localhost names; its CSP is baked at
        // build time, so the build has to be told that its Sync Server is http:/ws: as well.
        const directives = cspDirectives({
            appHtmlPath: path,
            allowArbitrarySyncOrigins: true,
            allowRemoteImages: true,
            plaintext: true,
        })
        expect(directives['connect-src']).toContain('http:')
        expect(directives['connect-src']).toContain('ws:')
        expect(directives['img-src']).toContain('http:')
    })

    it('keeps img-src to the app, data: and blob: unless remote images are asked for', () => {
        expect(cspDirectives({ appHtmlPath: path })['img-src']).toEqual(["'self'", 'data:', 'blob:'])
    })

    it('opens img-src to any HTTPS origin for the Client, whose documents may embed images from the web', () => {
        const imgSrc = cspDirectives({ appHtmlPath: path, allowRemoteImages: true })['img-src']
        expect(imgSrc).toContain('https:')
        expect(imgSrc).toContain('blob:')
        expect(imgSrc).not.toContain('http:')
    })

    it('adds plain http: images only in development, where the app itself is served over http', () => {
        expect(cspDirectives({ appHtmlPath: path, allowRemoteImages: true, dev: true })['img-src']).toContain('http:')
        expect(cspDirectives({ appHtmlPath: path, dev: true })['img-src']).not.toContain('http:')
    })

    it('allows the module workers the importer and the document index run in', () => {
        expect(cspDirectives({ appHtmlPath: path })['worker-src']).toEqual(["'self'", 'blob:'])
    })

    it('enforces Trusted Types with the named policies when asked, and reports where it is told (ADR 0130)', () => {
        const directives = cspDirectives({
            appHtmlPath: path,
            trustedTypesPolicies: ['svelte-trusted-html', 'default'],
            reportUri: '/api/csp-report',
        })
        // SvelteKit quotes the 'script' keyword itself; 'allow-duplicates' it leaves alone.
        expect(directives['require-trusted-types-for']).toEqual(['script'])
        expect(directives['trusted-types']).toEqual(['svelte-trusted-html', 'default', "'allow-duplicates'"])
        expect(directives['report-uri']).toEqual(['/api/csp-report'])
    })

    it('leaves Trusted Types and reporting out unless asked: the Sync Server and Corporate keep their policies', () => {
        const directives = cspDirectives({ appHtmlPath: path })
        expect(directives['require-trusted-types-for']).toBeUndefined()
        expect(directives['trusted-types']).toBeUndefined()
        expect(directives['report-uri']).toBeUndefined()
    })
})
