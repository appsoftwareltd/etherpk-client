import { describe, expect, it } from 'vitest'

import { coversOrigin, extensionFrameHeaders, extensionFramePage, extensionFramePath, extensionFramePathForBase, extensionFramePolicy, extensionFrameSandboxAttribute, releaseOfFramePath } from './frame-policy'

const HASH = 'q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c='
const directives = (policy: string) => new Map(policy.split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]))

describe('the policy of an extension’s frame', () => {
    it('leaves out a declared host that names the Client’s own origin, itself or under a wildcard', () => {
        const policy = directives(extensionFramePolicy({ hosts: ['https://app.example.com', 'https://*.example.com', 'https://api.example.org'], runtimeHash: HASH, clientOrigin: 'https://app.example.com' }))
        expect(policy.get('connect-src')).toEqual(['https://api.example.org'])
        expect(coversOrigin('https://app.example.com', 'https://app.example.com')).toBe(true)
        expect(coversOrigin('https://*.example.com', 'https://app.example.com')).toBe(true)
        expect(coversOrigin('https://*.app.example.com', 'https://app.example.com')).toBe(false)
        expect(coversOrigin('https://app.example.com:8443', 'https://app.example.com')).toBe(false)
        expect(coversOrigin('https://app.example.com', 'http://localhost:5285')).toBe(false)
    })

    it('gives the frame scripts and its own forms’ submit, and nothing else: no origin, no frames, nowhere a form may send, no way to the page around it', () => {
        const policy = directives(extensionFramePolicy({ hosts: [], runtimeHash: HASH }))
        // Scripts, and forms: without `allow-forms` a browser never fires a form's submit event, so no
        // extension's own form handler would run. Where a form may send is `form-action`, which is nowhere.
        expect(policy.get('sandbox')).toEqual(['allow-scripts', 'allow-forms'])
        expect(policy.get('form-action')).toEqual(["'none'"])
        expect(policy.get('default-src')).toEqual(["'none'"])
        expect(policy.get('connect-src')).toEqual(["'none'"])
        expect(policy.get('frame-src')).toEqual(["'none'"])
        expect(policy.get('form-action')).toEqual(["'none'"])
        expect(policy.get('base-uri')).toEqual(["'none'"])
        expect(policy.get('frame-ancestors')).toEqual(["'self'"])
    })

    it('runs the Frame Runtime by its hash and the extension’s code from blob addresses, and nothing by a nonce or by evaluating text', () => {
        const script = directives(extensionFramePolicy({ hosts: ['https://api.example.com'], runtimeHash: HASH })).get('script-src')
        expect(script).toEqual([`'sha256-${HASH}'`, 'blob:'])
        expect(extensionFramePolicy({ hosts: [], runtimeHash: HASH })).not.toMatch(/nonce|unsafe-eval|unsafe-inline' blob|'self'.*script/)
        // A declared host is somewhere to send to, never somewhere to load script from.
        expect(script).not.toContain('https://api.example.com')
    })

    it('lets the frame reach its declared hosts and no others', () => {
        const policy = directives(extensionFramePolicy({ hosts: ['https://api.example.com', 'https://*.example.org'], runtimeHash: HASH }))
        expect(policy.get('connect-src')).toEqual(['https://api.example.com', 'https://*.example.org'])
        expect(policy.get('img-src')).toEqual(['data:', 'blob:', 'https://api.example.com', 'https://*.example.org'])
        expect(policy.get('media-src')).toEqual(['data:', 'blob:', 'https://api.example.com', 'https://*.example.org'])
    })

    it('leaves out a host no manifest may name, so a manifest cannot add a directive', () => {
        const policy = extensionFramePolicy({ hosts: ["https://api.example.com; script-src 'unsafe-inline'", '*', 'https://ok.example.com', 'https://ok.example.com', "'self'", 'http://plain.example.com'], runtimeHash: HASH })
        expect(directives(policy).get('connect-src')).toEqual(['https://ok.example.com'])
        expect(policy.match(/script-src/g)).toHaveLength(1)
    })

    it('refuses a hash that is not one', () => {
        expect(() => extensionFramePolicy({ hosts: [], runtimeHash: "x' 'unsafe-inline" })).toThrow('no hash')
        expect(() => extensionFramePolicy({ hosts: [], runtimeHash: '' })).toThrow('no hash')
    })

    it('answers with its policy, no DNS prefetching and no referrer', () => {
        expect(extensionFrameHeaders({ hosts: [], runtimeHash: HASH })).toEqual({ 'Content-Security-Policy': extensionFramePolicy({ hosts: [], runtimeHash: HASH }), 'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer' })
    })

    it('leaves the frame no attribute in a browser and keeps the attribute in a Native App', () => {
        expect(extensionFrameSandboxAttribute({ nativeApp: false })).toBeNull()
        expect(extensionFrameSandboxAttribute({ nativeApp: true })).toBe('allow-scripts allow-forms')
    })
})

describe('the address of an extension’s frame page', () => {
    it('names the release, and is read back', () => {
        expect(extensionFramePath('orchard', '1.0.0')).toBe('/__etherpk-extension/orchard/1.0.0/frame.html')
        expect(releaseOfFramePath('/__etherpk-extension/orchard/1.0.0/frame.html')).toEqual({ id: 'orchard', key: '1.0.0' })
        expect(extensionFramePathForBase('/extensions/orchard/sha512-ab_cd/')).toBe('/__etherpk-extension/orchard/sha512-ab_cd/frame.html')
    })

    it.each(['/__etherpk-extension/orchard/frame.html', '/__etherpk-extension/orchard/1.0.0/other.html', '/__etherpk-extension/orchard/1.0.0/frame.html/more', '/__etherpk-extension/../1.0.0/frame.html', '/__etherpk-extension/orchard/%2e%2e/frame.html', '/extensions/orchard/1.0.0/frame.html', '/__etherpk-extension//1.0.0/frame.html'])('reads no release from %s', (path) => {
        expect(releaseOfFramePath(path)).toBeNull()
    })

    it('refuses to make an address of anything but a release', () => {
        expect(() => extensionFramePath('orchard', '../x')).toThrow('does not name a release')
        expect(() => extensionFramePath('', '1.0.0')).toThrow('does not name a release')
    })
})

describe('the frame page', () => {
    it('holds the Frame Runtime as its one script and an empty body', () => {
        const page = extensionFramePage('boot()')
        expect(page.match(/<script>/g)).toHaveLength(1)
        expect(page).toContain('<script>boot()</script>')
        expect(page).toContain('<body></body>')
    })
})
