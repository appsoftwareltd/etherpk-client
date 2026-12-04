import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { readAppSource } from './app-block'
import { buildAppDocument, escapeAttribute, publishedAppFrame } from './app-document'

const runs = Number(process.env.APP_FUZZ_RUNS ?? 300)

/** An attribute's value as a browser reads it back, for the four entities `escapeAttribute` writes. */
const unescapeAttribute = (text: string) => text.replace(/&(amp|quot|lt|gt);/g, (_all, name: string) => ({ amp: '&', quot: '"', lt: '<', gt: '>' })[name] ?? '')

/** Text with the marks an app would use to break out of where it is written. */
const hostileText = fc.array(fc.oneof(fc.string(), fc.constantFrom('"', "'", '<', '>', '&', '&quot;', '&amp;', '</script>', '</iframe>', '<!--', '-->', ' ', ' ', '\\', '\n', '</title>', '<script type="importmap">', '</style>')), { maxLength: 12 }).map((parts) => parts.join(''))

describe('any app at all', () => {
    it('goes into srcdoc and comes back as the same document, and never ends the attribute', () => {
        fc.assert(
            fc.property(hostileText, hostileText, (body, library) => {
                const app = readAppSource(body)
                const modules = new Map([['seeds', library]])
                const frame = publishedAppFrame(app, modules)
                const srcdoc = /srcdoc="([^"]*)"><\/iframe><\/figure>\n$/.exec(frame)
                expect(srcdoc).not.toBeNull()
                expect(unescapeAttribute(srcdoc?.[1] ?? '')).toBe(buildAppDocument(app, { modules, theme: 'auto' }))
                // Outside its quoted values, the frame's markup is the publisher's and never the app's.
                expect(frame.replace(/="[^"]*"/g, '=""')).toBe('<figure class=""><iframe class="" title="" sandbox="" allow="" loading="" width="" height="" data-app-height="" srcdoc=""></iframe></figure>\n')
            }),
            { seed: 20261203, numRuns: runs },
        )
    })

    it('holds its kept imports as text that reads back the same and cannot end its element', () => {
        fc.assert(
            fc.property(hostileText, hostileText, (name, library) => {
                const html = buildAppDocument(readAppSource(''), { modules: new Map([[name, library]]), theme: 'light' })
                const held = /<script type="application\/json" id="etherpk-app-modules">(.*?)<\/script>/s.exec(html)?.[1] ?? ''
                expect(held).not.toContain('<')
                expect(JSON.parse(held)).toEqual({ [name]: library })
            }),
            { seed: 20261203, numRuns: runs },
        )
    })

    it('escapes an attribute so that it reads back as written', () => {
        fc.assert(
            fc.property(hostileText, (text) => {
                expect(escapeAttribute(text)).not.toContain('"')
                expect(unescapeAttribute(escapeAttribute(text))).toBe(text)
            }),
            { seed: 20261203, numRuns: runs },
        )
    })
})
