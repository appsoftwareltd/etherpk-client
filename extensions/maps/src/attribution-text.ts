import type { Map as MapLibreMap } from 'maplibre-gl'

/**
 * The credits a map's sources ask for, as their HTML, each shown once (`uniqueCredits`). Read from
 * the sources as loaded, since a style often leaves its credit to the tile set's own description.
 */
export function mapCredits(map: MapLibreMap): string[] {
    const credits: string[] = []
    for (const id of Object.keys(map.getStyle()?.sources ?? {})) {
        const html = map.getSource(id)?.attribution
        if (typeof html === 'string') credits.push(html)
    }
    return uniqueCredits(credits)
}

/**
 * A basemap's credit as plain text, for a picture of a map, which draws it on a canvas. Sources
 * give their credit as HTML (`<a href="…">© OpenStreetMap</a>`). An extension writes no HTML to the
 * page (Trusted Types, ADR 0130), so the text is read off the markup here instead of parsed from it.
 */
export function attributionText(html: string): string {
    return html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<\/?[a-zA-Z][^>]*>/g, '')
        .replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (reference, name: string) => characterFor(name) ?? reference)
        .replace(/\s+/g, ' ')
        .trim()
}

/** A run of a credit's words, linked to a web address or not. */
export interface CreditPart {
    text: string
    /** An `http:` or `https:` address, as the credit linked it. */
    href?: string
}

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i

/**
 * A basemap's credit as runs of words and links, for the map's credit strip, which draws them as
 * elements of its own: an extension writes no HTML to the page (Trusted Types, ADR 0130). A link
 * keeps its address only when it is a web address, so a credit cannot put a script or a page of
 * the app behind its words. Spaces run together as a page would show them.
 */
export function attributionParts(html: string): CreditPart[] {
    const parts: CreditPart[] = []
    const add = (text: string, href: string | undefined) => {
        if (text === '') return
        const last = parts.at(-1)
        if (last && last.href === href) last.text += text
        else parts.push(href === undefined ? { text } : { text, href })
    }
    const source = html.replace(/<!--[\s\S]*?-->/g, '')
    let href: string | undefined
    let at = 0
    for (const tag of source.matchAll(TAG)) {
        add(decode(source.slice(at, tag.index)), href)
        at = tag.index + tag[0].length
        if (tag[2].toLowerCase() !== 'a') continue
        href = tag[1] === '/' ? undefined : webAddress(HREF.exec(tag[3]))
    }
    add(decode(source.slice(at)), href)
    return tidy(parts)
}

/** Every run's spaces run together, across the runs too, with none at either end and no empty run. */
function tidy(parts: CreditPart[]): CreditPart[] {
    const tidied: CreditPart[] = []
    let spaceBefore = true
    for (const part of parts) {
        let text = part.text.replace(/\s+/g, ' ')
        if (spaceBefore && text.startsWith(' ')) text = text.slice(1)
        if (text === '') continue
        spaceBefore = text.endsWith(' ')
        const last = tidied.at(-1)
        if (last && last.href === part.href) last.text += text
        else tidied.push({ ...part, text })
    }
    const last = tidied.at(-1)
    if (last?.text.endsWith(' ')) {
        last.text = last.text.slice(0, -1)
        if (last.text === '') tidied.pop()
    }
    return tidied
}

function decode(text: string): string {
    return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (reference, name: string) => characterFor(name) ?? reference)
}

function webAddress(match: RegExpExecArray | null): string | undefined {
    if (!match) return undefined
    try {
        const url = new URL(decode(match[1] ?? match[2] ?? match[3]))
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
    } catch {
        // Not an address on its own (`/about`, or no address at all): the words stay, unlinked.
        return undefined
    }
}

/**
 * The credits a map's sources ask for, each shown once, as MapLibre's own credit control showed
 * them: blank ones dropped, and one that another already holds (Mapbox's street credit inside its
 * satellite credit) left to that one. Shortest first.
 */
export function uniqueCredits(credits: readonly string[]): string[] {
    const kept = [...new Set(credits.filter((credit) => credit.trim() !== ''))].sort((a, b) => a.length - b.length)
    return kept.filter((credit, i) => !kept.slice(i + 1).some((longer) => longer.includes(credit)))
}

/** The named references credits are written with; any other name stays as it was written. */
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®' }

function characterFor(name: string): string | undefined {
    if (name.startsWith('#')) {
        const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined
    }
    return NAMED[name]
}
