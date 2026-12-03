/**
 * The redirects of a [[Published Site]]: one small page for each alias of a published document, at
 * the address the alias would have as a page's name, that sends a reader on to the document. A
 * page that is renamed, or merged into another, keeps its old name as an alias, so the address it
 * had still leads somewhere.
 *
 * A redirect is a file, because a static site has no server to answer with a 301: the page asks
 * the browser to move on at once (`http-equiv="refresh"`), holds a link for a reader whose browser
 * does not, and tells a search engine which address is the page's own. The precedent is Jekyll's
 * `redirect_from`.
 *
 * Pages come first. A redirect never takes an address a page or a generated page has, and one that
 * cannot have the alias's own address is left out and reported, never numbered: `shed-2.html` is
 * an address nobody ever linked to. Built from the published documents alone, as every derived
 * file is, so a document the site leaves out has no redirect either.
 */

import { conceptKey } from '../backlinks/backlink-index'
import { publishSlug } from '../wikilink/derive'
import { RESERVED_SLUGS } from './slugs'
import type { PublishDocument } from './types'

export interface AliasRedirect {
    /** The alias, as the document writes it. */
    alias: string
    /** The document the alias names. */
    concept: string
    /** Where the redirect is in the site: the alias's slug, with `.html`. */
    path: string
    /** The document's page, site-relative. */
    to: string
}

export interface SkippedAlias {
    alias: string
    concept: string
    /** The slug the alias makes. Empty when it makes none. */
    wanted: string
    /**
     * Why the alias has no redirect: its name leaves nothing once made into an address, another
     * document's page has the address, a page the site generates has it, or another document's
     * alias took it first.
     */
    reason: 'no-address' | 'page' | 'generated' | 'alias'
    /** The document whose page or alias has the address. */
    takenBy?: string
}

export interface RedirectAllocation {
    redirects: AliasRedirect[]
    skipped: SkippedAlias[]
}

/** slug → the document whose page, or whose redirect, is at that address. */
type Addresses = ReadonlyMap<string, string>

/**
 * What the address `wanted` holds for an alias of `concept`, whose page is at `own`: `free` when a
 * redirect can go there, `leads-here` when the address already leads to the document, or why the
 * alias has no redirect and whose address it is.
 */
function addressFor(wanted: string, concept: string, own: string, pages: Addresses, claimed: Addresses): 'free' | 'leads-here' | Pick<SkippedAlias, 'reason' | 'takenBy'> {
    if (wanted === '') return { reason: 'no-address' }
    if (wanted === own || claimed.get(wanted) === concept) return 'leads-here'
    if (pages.has(wanted)) return { reason: 'page', takenBy: pages.get(wanted) }
    if (RESERVED_SLUGS.includes(wanted)) return { reason: 'generated' }
    if (claimed.has(wanted)) return { reason: 'alias', takenBy: claimed.get(wanted) }
    return 'free'
}

/**
 * A redirect for each alias of `documents`, in the order given. `slugs` is conceptKey → slug for
 * the same documents, the home page at `index`. An alias whose address already leads to its own
 * document (the page's own address, or an earlier alias of it) needs nothing and is not reported.
 */
export function allocateRedirects(documents: readonly PublishDocument[], slugs: ReadonlyMap<string, string>): RedirectAllocation {
    const redirects: AliasRedirect[] = []
    const skipped: SkippedAlias[] = []
    const addressed = documents.flatMap((doc) => {
        const own = slugs.get(conceptKey(doc.concept))
        return own === undefined ? [] : [{ doc, own }]
    })
    const pages = new Map(addressed.map(({ doc, own }) => [own, doc.concept]))
    const claimed = new Map<string, string>()

    for (const { doc, own } of addressed) {
        for (const alias of doc.aliases) {
            const wanted = publishSlug(alias)
            const found = addressFor(wanted, doc.concept, own, pages, claimed)
            if (found === 'leads-here') continue
            if (found !== 'free') {
                skipped.push({ alias, concept: doc.concept, wanted, reason: found.reason, ...(found.takenBy === undefined ? {} : { takenBy: found.takenBy }) })
                continue
            }
            claimed.set(wanted, doc.concept)
            redirects.push({ alias, concept: doc.concept, path: `${wanted}.html`, to: `${own}.html` })
        }
    }
    return { redirects, skipped }
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export interface RedirectPage {
    /** The page to go to, site-relative: a slug the publisher made, so it needs no escaping. */
    to: string
    /** The page's title, as text. */
    title: string
    /** The site's absolute address, without a closing slash, when the publication has one. */
    siteUrl?: string
}

/**
 * The redirect's file. It is the publisher's own and uses no theme: a reader sees it for a moment
 * at most, and a layout would bring the menu, the search and the backlinks of a page that has
 * none. `noindex` and the canonical link keep a search engine on the page itself, and the link in
 * the body serves a reader whose browser does not follow the refresh.
 */
export function redirectHtml(page: RedirectPage): string {
    const title = escapeHtml(page.title)
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        `<title>${title}</title>`,
        ...(page.siteUrl === undefined ? [] : [`<link rel="canonical" href="${escapeHtml(page.siteUrl)}/${page.to}">`]),
        '<meta name="robots" content="noindex">',
        `<meta http-equiv="refresh" content="0; url=${page.to}">`,
        '</head>',
        '<body>',
        `<p>This page has moved to <a href="${page.to}">${title}</a>.</p>`,
        '</body>',
        '</html>',
        '',
    ].join('\n')
}
