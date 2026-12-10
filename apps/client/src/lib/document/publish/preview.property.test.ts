import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { discoverPublications } from './publication'
import { type PublishEnvironment, publishPublication } from './publish'
import type { PublishDocument } from './types'

/**
 * The Theme editor's preview (`preview: true`) is the site Publish makes, so a person sees their
 * theme over their own pages. Whatever maps the pages hold and whichever of them fail to draw,
 * the preview renders every page, draws every map that can be drawn, puts one note in place of
 * each map that cannot, and never prints a map's coordinates. When nothing fails, it is the
 * site byte for byte. And a publish never writes the preview's notes, whatever it leaves out.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const PLACES = ['Garden', 'Kitchen', 'Shed', 'Orchard', 'Pond', 'Gate']
const NOTE = '<p class="etherpk-preview-left-out"><em>This map could not be drawn in the preview.'

/** A map of one or two places, each written once in the whole site, so a map's lines name it alone. */
interface MapSpec {
    places: string[]
    fails: boolean
}

const site = fc
    .array(fc.array(fc.record({ places: fc.subarray(PLACES, { minLength: 1, maxLength: 2 }), fails: fc.boolean() }), { maxLength: 3 }), { minLength: 1, maxLength: 4 })
    .map((pages) => {
        let n = 0
        // Coordinates unique to each map, so no two maps share a source and each is drawn or not on its own.
        return pages.map((maps) => maps.map((map): MapSpec & { source: string } => ({ ...map, source: map.places.map((place) => `${place} @ 50.${String(10000 + n++).padStart(5, '0')}, -4.07890`).join('\n') })))
    })

function documentsOf(pages: (MapSpec & { source: string })[][]): PublishDocument[] {
    const page = (concept: string, text: string): PublishDocument => ({ concept, kind: 'page', text, aliases: [] })
    return [
        page('Site', `---\npublication:\n  id: site\n---\n${pages.map((_, i) => `- [[Page ${i}]]`).join('\n')}\n`),
        ...pages.map((maps, i) => page(`Page ${i}`, `---\npublic: true\npublications: [site]\n---\nIntro ${i}.\n\n${maps.map((map) => `\`\`\`map\n${map.source}\n\`\`\`\n`).join('\n')}\nEnd ${i}.\n`)),
    ]
}

const theme: PublishEnvironment['loadTheme'] = async () => ({
    theme: {
        manifest: { name: 'plain', version: '1.0.0', contract: 1, kinds: ['docs'], includes: [] } as never,
        files: new Map([
            ['layouts/page.html', '<!doctype html><title>{{page.title}}</title><main>{{{page.content}}}</main>'],
            ['layouts/home.html', '<!doctype html><title>{{site.title}}</title><main>{{{page.content}}}</main>'],
            ['layouts/404.html', '<!doctype html><title>404</title>'],
        ]),
    },
    source: 'bundled',
})

/** A host that draws each map unless the site says it fails. */
function environment(pages: (MapSpec & { source: string })[][], drawAll = false): PublishEnvironment {
    const failing = new Set(pages.flat().filter((map) => map.fails && !drawAll).map((map) => `${map.source}\n`))
    return {
        loadTheme: theme,
        renderMap: async (source) => {
            if (failing.has(source)) throw new Error('the map tiles did not load')
            return { bytes: new TextEncoder().encode(source.split(' @')[0]), type: 'image/png', width: 800, height: 450 }
        },
        now: () => new Date('2026-12-09T12:00:00Z'),
    }
}

describe('a preview of a site with maps', () => {
    it('renders every page, drawing each map that can be drawn and a note in place of each that cannot', async () => {
        await fc.assert(
            fc.asyncProperty(site, async (pages) => {
                const documents = documentsOf(pages)
                const publication = discoverPublications(documents).publications.find((p) => p.id === 'site')!
                const { bundle, report } = await publishPublication({ documents, readAsset: async () => null }, publication, environment(pages), { preview: true })
                expect(report.ok).toBe(true)
                pages.forEach((maps, i) => {
                    const html = bundle.get(`page-${i}.html`) as string
                    expect(html).toContain(`Intro ${i}.`)
                    expect(html).toContain(`End ${i}.`)
                    expect(html.split('<figure class="map">').length - 1).toBe(maps.filter((map) => !map.fails).length)
                    expect(html.split(NOTE).length - 1).toBe(maps.filter((map) => map.fails).length)
                })
                for (const [path, content] of bundle) if (typeof content === 'string') expect(content, path).not.toMatch(/50\.1\d{4}/)
            }),
            fuzz(150),
        )
    })

    it('is the site Publish makes when every map draws', async () => {
        await fc.assert(
            fc.asyncProperty(site, async (pages) => {
                const documents = documentsOf(pages)
                const publication = discoverPublications(documents).publications.find((p) => p.id === 'site')!
                const source = { documents, readAsset: async () => null }
                const published = await publishPublication(source, publication, environment(pages, true))
                const previewed = await publishPublication(source, publication, environment(pages, true), { preview: true })
                expect([...previewed.bundle.keys()].sort()).toEqual([...published.bundle.keys()].sort())
                for (const [path, content] of published.bundle) expect(previewed.bundle.get(path), path).toEqual(content)
            }),
            fuzz(60),
        )
    })

    it("never puts the preview's notes on a published site, whatever it leaves out", async () => {
        // Extension content no extension here draws: a site leaves it out, and says so in its report alone.
        const withExtension = site.chain((pages) => fc.array(fc.boolean(), { minLength: pages.length, maxLength: pages.length }).map((flags) => ({ pages, flags })))
        await fc.assert(
            fc.asyncProperty(withExtension, async ({ pages, flags }) => {
                const documents = documentsOf(pages).map((doc, i) => (i > 0 && flags[i - 1] ? { ...doc, text: `${doc.text}\n\`\`\`orchard.plan\n{"rows":3}\n\`\`\`\n` } : doc))
                const publication = discoverPublications(documents).publications.find((p) => p.id === 'site')!
                const { bundle, report } = await publishPublication({ documents, readAsset: async () => null }, publication, environment(pages, true))
                expect(report.ok).toBe(true)
                for (const [path, content] of bundle) if (typeof content === 'string') expect(content, path).not.toContain('etherpk-preview-left-out')
            }),
            fuzz(60),
        )
    })
})
