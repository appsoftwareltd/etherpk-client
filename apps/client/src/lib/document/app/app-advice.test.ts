import { describe, expect, it } from 'vitest'

import { addressesIn, adviseOnApp, APP_BLOCK_COMFORTABLE_BYTES, appBlocksIn, followAppHeights } from './app-advice'
import { APP_HEIGHT_CHANGES_MAX, APP_HEIGHT_EVERY_MS } from './app-block'

const codes = (body: string) => adviseOnApp(body).map((advice) => advice.code)

describe('advice on an App Block', () => {
    it('has nothing to say of a block that keeps to the frame', () => {
        expect(adviseOnApp('<title>Bean counter</title>\n<style>p { color: var(--app-text) }</style>\n<p id="n">0</p>\n<script>document.getElementById("n").textContent = "1"</script>')).toEqual([])
    })

    it('names what an app loads from an address, each once, and leaves data and blob addresses alone', () => {
        const body = [
            '<title>Garden</title>',
            '<link rel="stylesheet" href="https://fonts.example/beans.css">',
            '<img src="https://pictures.example/pea.png"><img src="data:image/png;base64,AAAA"><img src=\'pea.png\'>',
            '<style>@import "https://styles.example/a.css"; div { background: url(https://pictures.example/pea.png) } i { background: url(blob:x) }</style>',
        ].join('\n')
        const advice = adviseOnApp(body)
        expect(advice.map((entry) => entry.code)).toEqual(['load-refused'])
        expect(advice[0].message).toContain('https://fonts.example/beans.css, https://pictures.example/pea.png, pea.png, https://styles.example/a.css:')
        expect(advice[0].message).not.toContain('base64')
    })

    it('says a link goes nowhere, apart from a place in the app itself', () => {
        expect(codes('<title>Links</title><a href="#top">Top</a>')).toEqual([])
        expect(adviseOnApp('<title>Links</title><a href="https://example.com/beans">Beans</a>')).toEqual([{ level: 'warning', code: 'link-refused', message: 'In EtherPK, a link in an app goes nowhere: https://example.com/beans.' }])
    })

    it('counts the addresses past the first few', () => {
        const images = Array.from({ length: 11 }, (_, n) => `<img src="https://pictures.example/${n}.png">`).join('')
        expect(adviseOnApp(`<title>Many</title>${images}`)[0].message).toContain('https://pictures.example/7.png and 3 more:')
    })

    it('warns of storage, the network, the device theme and calls the frame refuses', () => {
        expect(codes('<title>A</title><script>localStorage.setItem("a", "b")</script>')).toEqual(['storage'])
        expect(adviseOnApp('<title>A</title><script>document.cookie = "a=b"</script>')[0].message).toContain('The app uses document.cookie.')
        expect(codes('<title>A</title><script>fetch("/beans")</script>')).toEqual(['network'])
        expect(adviseOnApp('<title>A</title><script>new WebSocket("wss://example.com")</script>')[0].message).toBe('The app uses WebSocket. The frame has no network, so every request fails.')
        expect(codes('<title>A</title><style>@media (prefers-color-scheme: dark) { p { color: white } }</style>')).toEqual(['device-theme'])
        expect(adviseOnApp('<title>A</title><script>alert("sown")</script>')[0].message).toBe('The app uses alert. The frame allows no dialogs, windows, forms, printing or downloads.')
        expect(adviseOnApp('<title>A</title><form><input></form>')[0].message).toContain('The app uses a <form>.')
    })

    it('leaves words that only look like the calls alone', () => {
        expect(codes('<title>A</title><p>Fetch the beans, then confirm the order.</p>')).toEqual([])
    })

    it('says an import map is wrong, an import cannot be used, or has no copy yet', () => {
        expect(adviseOnApp('<title>A</title><script type="importmap">{ imports }</script>')).toEqual([{ level: 'error', code: 'import-map', message: 'The import map is not valid JSON. EtherPK shows this message in place of the app.' }])
        expect(codes('<title>A</title><script type="importmap">{ "imports": { "seeds": "./seeds.js" } }</script>')).toEqual(['import-unsupported'])
        const remote = adviseOnApp('<title>A</title><script type="importmap">{ "imports": { "seeds": "https://cdn.example/seeds.js" } }</script>')
        expect(remote.map((entry) => entry.code)).toEqual(['import-not-kept'])
        expect(remote[0].message).toContain('"seeds" is imported from cdn.example')
        expect(codes('<title>A</title><script type="importmap">{ "imports": { "seeds": "../assets/seeds.0f0f0f0f.js" } }</script>')).toEqual([])
    })

    it('does not count the import map’s addresses as loads', () => {
        expect(codes('<title>A</title><script type="importmap">{ "imports": { "seeds": "../assets/seeds.0f0f0f0f.js" } }</script><script type="module" src="x"></script>')).toEqual(['load-refused'])
    })

    it('says a height outside what a frame may be, and what EtherPK makes it', () => {
        expect(adviseOnApp('<title>A</title><meta name="etherpk:height" content="3000">')).toEqual([{ level: 'warning', code: 'height-range', message: 'The app asks for a height of 3000 pixels. A frame is 80 to 2000 pixels tall, so EtherPK makes it 2000.' }])
        expect(codes('<title>A</title><meta content="40" name="etherpk:height">')).toEqual(['height-range'])
        expect(codes('<title>A</title><meta name="etherpk:height" content="480">')).toEqual([])
    })

    it('notes a whole document and a missing title', () => {
        expect(codes('<!doctype html><html><head><title>A</title></head><body></body></html>')).toEqual(['whole-document'])
        expect(codes('<p>Beans</p>')).toEqual(['no-title'])
    })

    it('warns of a block large enough to slow typing in its code', () => {
        const filler = 'a'.repeat(APP_BLOCK_COMFORTABLE_BYTES)
        expect(codes(`<title>A</title><script>// ${filler}</script>`)).toEqual(['large'])
    })
})

describe('the addresses in markup', () => {
    it('reads every candidate of a srcset', () => {
        expect(addressesIn('<img srcset="a.png 1x, data:image/png;base64,AA 2x, https://x.example/b.png 3x">').map((entry) => entry.address)).toEqual(['a.png', 'https://x.example/b.png'])
    })
})

describe('the App Blocks in a document', () => {
    it('finds each one, under a bullet too, with its outline indentation taken off', () => {
        const text = ['- Garden', '  ```app', '  <title>One</title>', '    <p>indented</p>', '  ```', '- ```js', '  const a = 1', '  ```', '', '```app', '<title>Two</title>', '```'].join('\n')
        expect(appBlocksIn(text)).toEqual([
            { line: 2, body: '<title>One</title>\n  <p>indented</p>' },
            { line: 10, body: '<title>Two</title>' },
        ])
    })

    it('keeps a fence inside a longer one as the app’s own text', () => {
        expect(appBlocksIn('````app\n<pre>\n```\n</pre>\n````')).toEqual([{ line: 1, body: '<pre>\n```\n</pre>' }])
    })
})

describe('how a frame follows the heights its app reports', () => {
    it('takes reports far enough apart, and skips a height it already has', () => {
        expect(followAppHeights([{ at: 0, height: 200 }, { at: 1000, height: 200 }, { at: 2000, height: 300 }])).toEqual({ changes: [{ at: 0, height: 200 }, { at: 2000, height: 300 }], heldAt: null })
    })

    it('takes the last of reports that come close together, once the wait is over', () => {
        const follow = followAppHeights([{ at: 0, height: 200 }, { at: 10, height: 210 }, { at: 20, height: 220 }])
        expect(follow.changes).toEqual([{ at: 0, height: 200 }, { at: APP_HEIGHT_EVERY_MS, height: 220 }])
    })

    it('stops following after too many changes in a while', () => {
        const reports = Array.from({ length: APP_HEIGHT_CHANGES_MAX + 3 }, (_, n) => ({ at: n * 200, height: 100 + n }))
        const follow = followAppHeights(reports)
        expect(follow.changes).toHaveLength(APP_HEIGHT_CHANGES_MAX)
        expect(follow.heldAt).toBe(APP_HEIGHT_CHANGES_MAX * 200)
    })

    it('holds a reported height to what a frame may be', () => {
        expect(followAppHeights([{ at: 0, height: 5000 }]).changes).toEqual([{ at: 0, height: 2000 }])
    })
})
