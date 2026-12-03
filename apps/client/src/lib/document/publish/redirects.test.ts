import { describe, expect, it } from 'vitest'

import { conceptKey } from '../backlinks/backlink-index'
import { allocateRedirects, redirectHtml } from './redirects'
import { allocateSlugs } from './slugs'
import type { PublishDocument } from './types'

function doc(concept: string, aliases: string[] = [], text = ''): PublishDocument {
    return { concept, kind: 'page', text, aliases }
}

/** The redirects of `documents`, with their slugs allocated as a publish allocates them. */
function redirectsOf(documents: PublishDocument[], home?: PublishDocument) {
    const slugs = new Map(allocateSlugs(documents.filter((d) => d !== home)))
    if (home) slugs.set(conceptKey(home.concept), 'index')
    return allocateRedirects(documents, slugs)
}

describe('allocateRedirects', () => {
    it('gives each alias the address its name would have as a page, leading to the page', () => {
        const { redirects, skipped } = redirectsOf([doc('Garden Tools', ['Shed', 'Spades And Forks']), doc('Kitchen')])
        expect(redirects).toEqual([
            { alias: 'Shed', concept: 'Garden Tools', path: 'shed.html', to: 'garden-tools.html' },
            { alias: 'Spades And Forks', concept: 'Garden Tools', path: 'spades-and-forks.html', to: 'garden-tools.html' },
        ])
        expect(skipped).toEqual([])
    })

    it('leads to the address a `slug:` key chose, and to index.html for the home page', () => {
        const home = doc('Welcome', ['Start Here'])
        const tools = doc('Garden Tools', ['Shed'], '---\nslug: tools\n---\n')
        expect(redirectsOf([home, tools], home).redirects).toEqual([
            { alias: 'Start Here', concept: 'Welcome', path: 'start-here.html', to: 'index.html' },
            { alias: 'Shed', concept: 'Garden Tools', path: 'shed.html', to: 'tools.html' },
        ])
    })

    it('slugs a scoped alias as a scoped name, brackets dropped', () => {
        expect(redirectsOf([doc('Waves', ['[[Physics]] Waves'])]).redirects[0].path).toBe('physics-waves.html')
    })

    it('never takes a page’s address, and says which page has it', () => {
        // "Garden & Tools" and "Garden Tools" make the same address: the page keeps it.
        const { redirects, skipped } = redirectsOf([doc('Kitchen', ['Garden & Tools']), doc('Garden Tools')])
        expect(redirects).toEqual([])
        expect(skipped).toEqual([{ alias: 'Garden & Tools', concept: 'Kitchen', wanted: 'garden-tools', reason: 'page', takenBy: 'Garden Tools' }])
    })

    it('never takes the address of a page the site generates', () => {
        const { redirects, skipped } = redirectsOf([doc('Kitchen', ['Index', '404', 'Journal', 'Posts'])])
        expect(redirects).toEqual([])
        expect(skipped.map((s) => [s.wanted, s.reason])).toEqual([
            ['index', 'generated'],
            ['404', 'generated'],
            ['journal', 'generated'],
            ['posts', 'generated'],
        ])
    })

    it('gives an address two aliases make to the first, and never adds a number to the second', () => {
        const { redirects, skipped } = redirectsOf([doc('Kitchen', ['Pots & Pans']), doc('Garden', ['Pots Pans'])])
        expect(redirects).toEqual([{ alias: 'Pots & Pans', concept: 'Kitchen', path: 'pots-pans.html', to: 'kitchen.html' }])
        expect(skipped).toEqual([{ alias: 'Pots Pans', concept: 'Garden', wanted: 'pots-pans', reason: 'alias', takenBy: 'Kitchen' }])
    })

    it('says nothing of an alias whose address already leads to its page', () => {
        // The page's own address, its home address, and a second alias of the same page.
        const home = doc('Index', ['index!'])
        const { redirects, skipped } = redirectsOf([home, doc('Garden Tools', ['garden tools!', 'Shed', 'shed?'])], home)
        expect(redirects.map((r) => r.path)).toEqual(['shed.html'])
        expect(skipped).toEqual([])
    })

    it('skips an alias that leaves nothing once made into an address', () => {
        const { redirects, skipped } = redirectsOf([doc('Garden', ['???'])])
        expect(redirects).toEqual([])
        expect(skipped).toEqual([{ alias: '???', concept: 'Garden', wanted: '', reason: 'no-address' }])
    })

    it('leaves out a document that has no address', () => {
        expect(allocateRedirects([doc('Garden', ['Shed'])], new Map())).toEqual({ redirects: [], skipped: [] })
    })
})

describe('redirectHtml', () => {
    it('sends a browser to the page at once, and gives a reader a link', () => {
        const html = redirectHtml({ to: 'garden-tools.html', title: 'Garden Tools' })
        expect(html).toContain('<meta http-equiv="refresh" content="0; url=garden-tools.html">')
        expect(html).toContain('<p>This page has moved to <a href="garden-tools.html">Garden Tools</a>.</p>')
        expect(html.startsWith('<!doctype html>\n<html lang="en">')).toBe(true)
        expect(html.endsWith('</html>\n')).toBe(true)
    })

    it('keeps a search engine on the page: the stub is not indexed, and names the page’s address when the site has one', () => {
        const without = redirectHtml({ to: 'garden-tools.html', title: 'Garden Tools' })
        expect(without).toContain('<meta name="robots" content="noindex">')
        expect(without).not.toContain('rel="canonical"')
        const withUrl = redirectHtml({ to: 'garden-tools.html', title: 'Garden Tools', siteUrl: 'https://garden.example.com' })
        expect(withUrl).toContain('<link rel="canonical" href="https://garden.example.com/garden-tools.html">')
    })

    it('escapes the page’s title', () => {
        const html = redirectHtml({ to: 'pots.html', title: 'Pots <& "Pans">' })
        expect(html).toContain('<title>Pots &lt;&amp; &quot;Pans&quot;&gt;</title>')
        expect(html).toContain('>Pots &lt;&amp; &quot;Pans&quot;&gt;</a>')
    })
})
