import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { conceptKey } from '../backlinks/backlink-index'
import { publishSlug } from '../wikilink/derive'
import { allocateRedirects } from './redirects'
import { RESERVED_SLUGS, allocateSlugs } from './slugs'
import type { PublishDocument } from './types'

/**
 * A redirect is an address that used to be a page's, so the rules are about addresses: a redirect
 * never stands where a page or a generated page does, no two redirects share an address, each
 * leads to the page its alias names, and its address is the alias's own, never a numbered one.
 * Whatever the names and aliases are, every alias is a redirect, is reported, or already leads to
 * its page.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261203 : Number(seed) }
}

/**
 * Names from a few letters, a space and marks an address drops, so two names often make one
 * address, with the generated pages' names among them.
 */
const name = fc.oneof(
    { weight: 6, arbitrary: fc.stringMatching(/^[abAB &!?_-]{0,5}$/) },
    { weight: 1, arbitrary: fc.constantFrom('Index', '404', 'Journal', 'Posts', 'index!') },
)

const documents: fc.Arbitrary<{ docs: PublishDocument[]; home: boolean }> = fc
    .record({
        pages: fc.array(fc.record({ concept: name, aliases: fc.array(name, { maxLength: 4 }), slug: fc.option(name, { nil: undefined }) }), { maxLength: 6 }),
        home: fc.boolean(),
    })
    .map(({ pages, home }) => {
        // No two documents of a graph share a name, whatever the case.
        const seen = new Set<string>()
        const docs: PublishDocument[] = []
        for (const page of pages) {
            const key = conceptKey(page.concept)
            if (seen.has(key)) continue
            seen.add(key)
            docs.push({ concept: page.concept, kind: 'page', aliases: page.aliases, text: page.slug === undefined ? '' : `---\nslug: ${JSON.stringify(page.slug)}\n---\n` })
        }
        return { docs, home: home && docs.length > 0 }
    })

describe('allocateRedirects (properties)', () => {
    it('never puts a redirect on a page’s address, and accounts for every alias', () => {
        fc.assert(
            fc.property(documents, ({ docs, home }) => {
                // As a publish does: the home page is index.html and takes no address of its own.
                const homeDoc = home ? docs[0] : undefined
                const slugs = new Map(allocateSlugs(docs.filter((d) => d !== homeDoc)))
                if (homeDoc) slugs.set(conceptKey(homeDoc.concept), 'index')
                const { redirects, skipped } = allocateRedirects(docs, slugs)

                const pagePaths = new Set([...slugs.values(), ...RESERVED_SLUGS].map((slug) => `${slug}.html`))
                const redirectPaths = redirects.map((r) => r.path)
                for (const path of redirectPaths) expect(pagePaths.has(path)).toBe(false)
                expect(new Set(redirectPaths).size).toBe(redirectPaths.length)

                for (const redirect of redirects) {
                    const owner = docs.find((d) => d.concept === redirect.concept)
                    expect(owner?.aliases).toContain(redirect.alias)
                    expect(redirect.to).toBe(`${slugs.get(conceptKey(redirect.concept))}.html`)
                    expect(redirect.path).toBe(`${publishSlug(redirect.alias)}.html`)
                }

                // Every alias: a redirect, reported, or an address that already leads to its page.
                const leadsTo = new Map(redirects.map((r) => [r.path, r.to]))
                for (const owner of docs) {
                    const to = `${slugs.get(conceptKey(owner.concept))}.html`
                    for (const alias of owner.aliases) {
                        const path = `${publishSlug(alias)}.html`
                        const reported = skipped.some((s) => s.alias === alias && s.concept === owner.concept)
                        expect(reported || path === to || leadsTo.get(path) === to).toBe(true)
                        // Never both: an alias that is reported has no redirect to its page.
                        if (reported) expect(leadsTo.get(path) === to).toBe(false)
                    }
                }
            }),
            fuzz(500),
        )
    })
})
