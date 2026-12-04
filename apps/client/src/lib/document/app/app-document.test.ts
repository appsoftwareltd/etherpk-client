import { describe, expect, it } from 'vitest'

import { readAppSource } from './app-block'
import { APP_FRAMES_SCRIPT, buildAppDocument, escapeAttribute, publishedAppFrame } from './app-document'
import { appDocumentPolicy } from './app-frame-policy'

const app = readAppSource('<title>Bean counter</title>\n<p id="count">0</p>\n<script type="module">import { sow } from "seeds"</script>')

describe('the document an App Frame shows', () => {
    const html = buildAppDocument(app, { modules: new Map([['seeds', 'export const sow = "</script><script>alert(1)</script>"']]), theme: 'dark' })

    it('starts with its policy, before anything of the app’s', () => {
        const policy = html.indexOf(`<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(appDocumentPolicy())}">`)
        expect(policy).toBeGreaterThan(0)
        expect(policy).toBeLessThan(html.indexOf('<p id="count">'))
        expect(policy).toBeLessThan(html.indexOf('<script'))
    })

    it('turns DNS prefetching and the referrer off', () => {
        expect(html).toContain('<meta http-equiv="x-dns-prefetch-control" content="off">')
        expect(html).toContain('<meta name="referrer" content="no-referrer">')
    })

    it('holds the app’s markup as written, after the script that starts it', () => {
        expect(html).toContain('<p id="count">0</p>\n<script type="module">import { sow } from "seeds"</script>')
        expect(html.indexOf('RTCPeerConnection')).toBeLessThan(html.indexOf('<p id="count">'))
    })

    it('holds a kept import’s text where no text of it can end the element it is in', () => {
        const held = /<script type="application\/json" id="etherpk-app-modules">(.*?)<\/script>/s.exec(html)?.[1] ?? ''
        expect(held).not.toContain('<')
        expect(JSON.parse(held)).toEqual({ seeds: 'export const sow = "</script><script>alert(1)</script>"' })
    })

    it('tells the app the theme’s colours, and takes none that is not a colour', () => {
        expect(html).toContain('color-scheme:dark')
        const coloured = buildAppDocument(app, { modules: new Map(), theme: 'light', colours: { background: 'rgb(250, 250, 250)', text: '#111', muted: '#555', border: 'red}</style><script>alert(1)</script>', accent: '#06c' } })
        expect(coloured).toContain('--app-background:rgb(250, 250, 250)')
        expect(coloured).toContain('--app-border:#d4d4d4')
        expect(coloured).not.toContain('alert(1)')
    })

    it('follows the device’s theme where the page around it names none', () => {
        expect(buildAppDocument(app, { modules: new Map(), theme: 'auto' })).toContain('@media (prefers-color-scheme:dark)')
    })
})

describe('an app as a published page holds it', () => {
    it('is a frame with scripts and nothing else, its document in srcdoc, and no file of its own', () => {
        const frame = publishedAppFrame(app, new Map())
        expect(frame).toMatch(/^<figure class="app"><iframe class="app-frame" title="Bean counter" sandbox="allow-scripts" allow="" loading="lazy" width="100%" height="320" data-app-height="content" srcdoc="/)
        expect(frame).not.toContain(' src=')
        expect(frame).not.toContain('allow-same-origin')
    })

    it('keeps the height the app asks for', () => {
        expect(publishedAppFrame(readAppSource('<meta name="etherpk:height" content="480">'), new Map())).toContain('height="480" data-app-height="fixed"')
    })

    it('writes nothing of the app into the page’s own markup', () => {
        const hostile = readAppSource('<title>"><script>alert(1)</script></title>\n"></iframe><script>alert(2)</script>')
        const frame = publishedAppFrame(hostile, new Map())
        // One quoted value: every quote and angle bracket of the app is escaped inside it.
        const values = frame.replace(/="[^"]*"/g, '=""')
        expect(values).toBe('<figure class=""><iframe class="" title="" sandbox="" allow="" loading="" width="" height="" data-app-height="" srcdoc=""></iframe></figure>\n')
    })

    it('sets a frame’s height only for the frame that spoke, held to what a frame may be', () => {
        expect(APP_FRAMES_SCRIPT).toContain('contentWindow===e.source')
        expect(APP_FRAMES_SCRIPT).toContain('Math.min(2000,Math.max(80,')
        expect(APP_FRAMES_SCRIPT).toContain('iframe.app-frame[data-app-height="content"]')
    })
})
