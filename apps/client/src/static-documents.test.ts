import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * No file under `static/` is a document a browser runs script from.
 *
 * A file there is answered as it is, without the headers the server puts on a page, so nothing in its
 * answer refuses a frame. An App Frame carries no `sandbox` attribute in a browser
 * (`lib/document/app/app-frame-policy.ts`), and the Client's `frame-src` lets a frame go to any address
 * of the Client's own origin. Every page refuses to be framed. A static file cannot, so an app can put
 * one in its frame, where the file has the Client's origin. A picture or a text there does nothing. A
 * page with script would run as the Client does, at an address the app chose.
 *
 * A document that has to be served from here goes through a route instead, as the page an App Frame
 * opens and the page an EBook reads in do, each with a policy of its own.
 */

const STATIC = fileURLToPath(new URL('../static', import.meta.url))

/** Kinds a browser draws as a document and runs script in. An SVG is one too, and is read below. */
const DOCUMENT_KINDS = new Set(['.html', '.htm', '.xhtml', '.xht', '.xml', '.xsl', '.xslt', '.svgz', '.mht', '.mhtml', '.shtml'])

/** What makes an SVG run script when it is opened as a document. */
const SVG_SCRIPT = [/<script/i, /\son[a-z]+\s*=/i, /javascript:/i, /<foreignObject/i, /<(?:iframe|embed|object)\b/i]

function filesUnder(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name)) : [join(folder, entry.name)]))
}

/** The static files that would run script when framed, each with why. */
function scriptedStaticFiles(files: readonly { path: string; text(): string }[]): string[] {
    return files.flatMap((file) => {
        const kind = extname(file.path).toLowerCase()
        if (DOCUMENT_KINDS.has(kind)) return [`${file.path}: a ${kind} file is a document. Serve it from a route that answers with a policy of its own.`]
        if (kind === '.svg' && SVG_SCRIPT.some((pattern) => pattern.test(file.text()))) return [`${file.path}: this SVG holds script or a frame. Take the script out, or serve the file from a route with a policy.`]
        return []
    })
}

describe('the Client’s static files', () => {
    it('hold no document that runs script, since a static file cannot refuse to be framed', () => {
        const files = filesUnder(STATIC).map((path) => ({ path: relative(STATIC, path), text: () => readFileSync(path, 'utf8') }))
        expect(files.length).toBeGreaterThan(10)
        expect(scriptedStaticFiles(files)).toEqual([])
    })

    it('names a page, and an SVG with script, a handler or a frame in it', () => {
        const file = (path: string, text = '') => ({ path, text: () => text })
        const found = scriptedStaticFiles([
            file('help/index.html'),
            file('feed.xml'),
            file('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>'),
            file('beans.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>sow()</script></svg>'),
            file('peas.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="sow()"></svg>'),
            file('shed.svg', '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><p>x</p></foreignObject></svg>'),
            file('garden.png'),
            file('notes.md', '<script>not a document</script>'),
        ])
        expect(found.map((line) => line.split(':')[0])).toEqual(['help/index.html', 'feed.xml', 'beans.svg', 'peas.svg', 'shed.svg'])
    })
})
