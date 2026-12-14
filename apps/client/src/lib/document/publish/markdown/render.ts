/**
 * The markdown → HTML renderer of a [[Published Site]] (ADR 0082): markdown-it over the
 * document's body with the rules the format needs on top of GFM, the as-notes precedent
 * ported onto the editor's own parsers wherever one exists. Every construct the editor
 * knows is listed in the plan's syntax table; this file is that table's implementation.
 *
 * Diagrams and code highlighting are asynchronous (a browser for Mermaid, lazily loaded
 * grammars for code), so they are pre-rendered by the orchestrator and handed in as lookups;
 * the renderer itself is synchronous and pure over its inputs.
 */

import MarkdownIt, { type Token } from 'markdown-it'

import { isSafeAssetName } from '../../../storage/fs/asset-names'
import { APP_FENCE_INFO, readAppSource } from '../../app/app-block'
import { isExtensionFenceInfo } from '../../extension-fence'
import { MAP_FENCE_INFO, readMapBody } from '../../map-text'
import { MAP_FENCE } from '../../mind-map/map-block'
import { type ParsedAlt, displayMaxWidth, parseImageDisplaySizeHint } from '../../view/augmentations/image-display-size'
import { mediaKindOfTarget } from '../../media-line'
import { publishSlug } from '../../wikilink/derive'
import { listItemEndRule } from './list-item-end-rule'
import { inlineHtmlRule } from './inline-html-rule'
import { markRule } from './mark-rule'
import { mathRule, renderMath } from './math-rule'
import { taskRule } from './task-rule'
import { type WikilinkResolve, wikilinkRule } from './wikilink-rule'

export interface RendererOptions {
    resolve: WikilinkResolve
    /** The site-relative href for an asset the document references by name, or null to leave the reference alone. */
    assetHref(name: string): string | null
    /** Pre-rendered SVG for a Mermaid fence's source, when the host could render it. */
    mermaidSvg?(source: string): string | undefined
    /** Pre-highlighted HTML (the `<code>` element's inner HTML) for a fence, when the host could highlight it. */
    highlighted?(lang: string, code: string): string | undefined
    /**
     * The picture the host drew of a Map Block, by its fence's body, written into the site beside
     * the pages. A Map Block is published as its picture or not at all, never as its lines, which
     * hold where each place is (ADR 0118).
     */
    mapPicture?(source: string): MapPictureRef | undefined
    /**
     * What an extension made of a fence, by its info word and body (`publishFence`): a picture the
     * site holds or a link, null for one left out, undefined for one no extension published. An
     * [[Extension Fence]] with no output is left out, never printed as its data (ADR 0138).
     */
    fenceOutput?(lang: string, code: string): FenceOutputRef | null | undefined
    /**
     * The frame an App Block is published as, by its fence's body: markup the publisher made, with the
     * app's document inside it (ADR 0219). Absent, or with no answer, an app is left out: it is never
     * written into a page as markup of the page's own, and never printed as its code.
     */
    appFrame?(code: string): string | undefined
    /** The address of the script that sets a frame's height to what its app reports, written once into a page that needs it. */
    appFramesScript?: string
    /** Write a wikilink as its words, with no link: for a print (ADR 0207). */
    wikilinksAsText?: boolean
    /**
     * What HTML in the document is: markup written as it is, as on a site (`true`, the default);
     * the text the editor shows (`false`); or, for a print, the [[Inline HTML]] the editor draws
     * written as its elements and every other piece of HTML as text (`'inline'`).
     */
    rawHtml?: boolean | 'inline'
    /**
     * The HTML to write in place of what has no picture here, a recording among them. Absent, or
     * answering undefined: a site leaves an Extension Fence and a map out, and has a player for a
     * recording.
     */
    omitted?(what: Omitted): string | undefined
}

/** Something a document shows that has no picture to print. */
export type Omitted = { kind: 'extension'; info: string } | { kind: 'map' } | { kind: 'app'; title: string } | { kind: 'video' | 'audio'; name: string }

/** A fence an extension published, as a page shows it: its picture, or a link with a picture from the web. */
export type FenceOutputRef =
    | { kind: 'picture'; src: string; alt: string; width: number; height: number }
    | { kind: 'link'; href: string; text: string; image?: { src: string; alt: string; width?: number; height?: number } }

/** A fence an extension published, as HTML the publisher writes: the extension never writes markup into a site. */
function fenceOutputHtml(output: FenceOutputRef): string {
    if (output.kind === 'picture') {
        return `<figure class="diagram diagram-extension"><img src="${escapeHtml(output.src)}" alt="${escapeHtml(output.alt)}" width="${output.width}" height="${output.height}" loading="lazy"></figure>\n`
    }
    const size = (image: NonNullable<typeof output.image>) => (image.width && image.height ? ` width="${Math.round(image.width)}" height="${Math.round(image.height)}"` : '')
    const image = output.image ? `<img src="${escapeHtml(output.image.src)}" alt="${escapeHtml(output.image.alt)}"${size(output.image)} loading="lazy">` : ''
    return `<figure class="diagram diagram-link"><a href="${escapeHtml(output.href)}">${image}</a><figcaption><a href="${escapeHtml(output.href)}">${escapeHtml(output.text)}</a></figcaption></figure>\n`
}

/** A drawn Map Block, as a page shows it. */
export interface MapPictureRef {
    /** The picture's site-relative address. */
    src: string
    /** What is on the map, by name and never by where (`mapAltText`). */
    alt: string
    width: number
    height: number
}

/** The names on a Map Block, one line for the search index and the excerpt; never its coordinates. */
function mapNames(source: string): string {
    return readMapBody(source.split('\n'))
        .items.map((item) => item.name)
        .filter((name) => name !== '')
        .join(', ')
}

export interface TocItem {
    level: number
    id: string
    text: string
}

export interface RenderedDocument {
    html: string
    toc: TocItem[]
    hasMath: boolean
    hasMermaid: boolean
    /** The document holds an app whose frame follows its content's height, so the page needs the script that sets it. */
    hasApps: boolean
    /** A Mermaid fence the host could not pre-render was left as `<pre class="mermaid">`. */
    mermaidFallback: boolean
    /** The body as plain text, for the search index and the feed. */
    text: string
    /** The first two hundred characters of that text, on a word boundary. */
    excerpt: string
    /** Asset names the rendered document references. */
    assets: string[]
}

export interface FenceRef {
    lang: string
    code: string
}

export interface DocumentRenderer {
    render(body: string): RenderedDocument
    /** One line of markdown as inline HTML (a backlink's context, a heading's text). */
    renderInline(text: string): string
    /** Every fenced block in the body with its language, for the orchestrator's pre-render pass. */
    fences(body: string): FenceRef[]
}

/** A fence as the parser gives it: how deep it is nested, and how far its opening line is indented (`markFenceIndents`). */
interface FenceToken {
    level: number
    meta: unknown
}

/**
 * Whether a fence spelled as a Mind Map's block is the map's own: one in no bullet and with no
 * indent, where the map reads its block (`findMapBlocks`). Any other is code, printed as written.
 */
function atPageStart(token: FenceToken): boolean {
    return token.level === 0 && ((token.meta as { indent?: number } | null)?.indent ?? 0) === 0
}

/**
 * Whether a fence nothing drew is left out of the page: one a publisher left out (`output` null), and
 * an Extension Fence, which is never printed as its data. Text spelled as a Mind Map's block inside a
 * bullet, or indented, is code and is printed as written.
 */
function leftOut(output: unknown, lang: string, token: FenceToken): boolean {
    if (lang === MAP_FENCE && !atPageStart(token)) return false
    return output === null || isExtensionFenceInfo(lang)
}

/** Notes on each fence of a parsed text how far its opening line is indented: the parser keeps the nesting and not the column. */
function markFenceIndents(state: { src: string; tokens: Token[] }): void {
    const lines = state.src.split('\n')
    for (const token of state.tokens) {
        if (token.type !== 'fence' || !token.map) continue
        token.meta = { ...(token.meta as object | null), indent: /^[ \t]*/.exec(lines[token.map[0]] ?? '')![0].length }
    }
}

/** A document-relative asset reference: any number of `../`, `assets/`, the name. */
const ASSET_REF = /^(?:\.\.\/)*assets\/(.+)$/

/**
 * The asset a reference names, decoded, or null when it names none. A name that decodes to
 * anything but one file inside `assets/` is not an asset: it would become a bundle path, and a site
 * folder, outside `assets/` (see `isSafeAssetName`). The link is then left as the author wrote it.
 */
function assetNameOf(ref: string): string | null {
    const match = ASSET_REF.exec(ref)
    if (!match) return null
    const raw = match[1].split(/[?#]/)[0]
    let name: string
    try {
        name = decodeURIComponent(raw)
    } catch {
        name = raw
    }
    return isSafeAssetName(name) ? name : null
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const EXCERPT_LENGTH = 200

export function excerptOf(text: string): string {
    const flat = text.replace(/\s+/g, ' ').trim()
    if (flat.length <= EXCERPT_LENGTH) return flat
    const cut = flat.slice(0, EXCERPT_LENGTH)
    const space = cut.lastIndexOf(' ')
    return `${space > EXCERPT_LENGTH / 2 ? cut.slice(0, space) : cut}…`
}

/** The plain text of a token stream: what a reader would select, one line per block. */
function plainText(tokens: readonly Token[]): string {
    const lines: string[] = []
    for (const token of tokens) {
        if (token.type === 'inline' && token.children) {
            let line = ''
            for (const child of token.children) {
                if (child.type === 'text' || child.type === 'code_inline') line += child.content
                else if (child.type === 'softbreak' || child.type === 'hardbreak') line += ' '
            }
            if (line.trim() !== '') lines.push(line.trim())
        } else if (token.type === 'fence' || token.type === 'code_block') {
            const text = fenceText(token.info.trim().split(/\s+/)[0] ?? '', token.content)
            if (text !== '') lines.push(text)
        }
    }
    return lines.join('\n')
}

/** What a fenced block adds to a page's plain text: nothing for a diagram, maths or an extension's data. */
function fenceText(info: string, content: string): string {
    if (info === MAP_FENCE_INFO) return mapNames(content)
    // An app is read as its name: its markup and script are not a page's words (ADR 0220).
    if (info === APP_FENCE_INFO) return readAppSource(content).title
    // An Extension Fence's body is its extension's data, never a site's text (ADR 0138).
    if (info === 'mermaid' || info === 'math' || isExtensionFenceInfo(info)) return ''
    return content.trim()
}

/**
 * The browser's own player for a recording in the graph's files written as `target`, or null when it
 * is none. A video is as wide as the editor draws it: its column, or its display-size hint's width
 * where that is less. It has the editor's one shape too, so the page does not move as it loads.
 */
function mediaElement(asset: string | null, target: string, src: string, alt: ParsedAlt): string | null {
    const media = asset === null ? null : mediaKindOfTarget(target)
    if (media === null) return null
    const width = alt.maxWidth === undefined ? '100%' : displayMaxWidth(alt.maxWidth)
    const style = media === 'video' ? ` style="width:${width};aspect-ratio:16/9"` : ''
    return `<${media} controls preload="metadata" src="${escapeHtml(src)}" aria-label="${escapeHtml(alt.cleanAlt)}"${style}></${media}>`
}

export function createDocumentRenderer(options: RendererOptions): DocumentRenderer {
    const md = new MarkdownIt({ html: options.rawHtml !== false, linkify: true, typographer: false })
    md.core.ruler.after('block', 'fence-indent', markFenceIndents)
    // markdown-it refuses `file:` links as unsafe; the editor renders them (they copy their path,
    // ADR 0079's neighbour `file-link.ts`), and on a static site the link is merely inert.
    const validateLink = md.validateLink
    md.validateLink = (url) => validateLink(url) || /^file:\/\//i.test(url)
    listItemEndRule(md)
    wikilinkRule(md, options.resolve, options.wikilinksAsText)
    markRule(md)
    mathRule(md)
    taskRule(md)
    if (options.rawHtml === 'inline') inlineHtmlRule(md)

    // Per-render state the rules below write into; reset by `render`.
    let state = { toc: [] as TocItem[], ids: new Set<string>(), hasMath: false, hasMermaid: false, hasApps: false, mermaidFallback: false, assets: [] as string[] }

    /** Where the site serves the asset `name`, noted as one the page uses; null when it is none or is not published. */
    function publishedAsset(name: string | null): string | null {
        const href = name === null ? null : options.assetHref(name)
        if (name === null || href === null) return null
        if (!state.assets.includes(name)) state.assets.push(name)
        return href
    }

    /** A recording in the graph's files: the browser's player, or what is said in its place where none plays. */
    function recording(name: string | null, src: string, href: string | null, alt: ParsedAlt): string | null {
        const media = name === null ? null : mediaKindOfTarget(src)
        const said = name === null || media === null ? undefined : options.omitted?.({ kind: media, name: alt.cleanAlt || name })
        return said ?? mediaElement(name, src, href ?? src, alt)
    }

    /** What is written in place of a block with no picture: nothing on a site, which says so in its report. */
    const omitted = (what: Omitted): string => options.omitted?.(what) ?? ''

    /** A Map Block's picture. */
    function mapFence(code: string): string {
        // The publisher stops before rendering a page whose map it could not draw, so a map
        // without a picture here is one no host was asked for: it is left out, never printed.
        const picture = options.mapPicture?.(code)
        if (!picture) return omitted({ kind: 'map' })
        return `<figure class="map"><img src="${escapeHtml(picture.src)}" alt="${escapeHtml(picture.alt)}" width="${picture.width}" height="${picture.height}" loading="lazy"></figure>\n`
    }

    /** An App Block's frame, and after the first one that follows its content, the script that sets its height. */
    function appFence(code: string): string {
        const frame = options.appFrame?.(code)
        if (frame === undefined) return omitted({ kind: 'app', title: readAppSource(code).title })
        const follows = frame.includes('data-app-height="content"')
        const script = follows && !state.hasApps && options.appFramesScript !== undefined ? `<script src="${escapeHtml(options.appFramesScript)}" defer></script>\n` : ''
        if (follows) state.hasApps = true
        return frame + script
    }

    const defaultImage = md.renderer.rules.image
    md.renderer.rules.image = (tokens, idx, opts, env, self) => {
        const token = tokens[idx]
        const src = String(token.attrGet('src') ?? '')
        const name = assetNameOf(src)
        const href = publishedAsset(name)
        if (href !== null) token.attrSet('src', href)
        // The alt as the editor shows it: the display-size hint stripped, and applied as a cap
        // that, as in the editor, never reaches past the theme's content column.
        const alt = self.renderInlineAsText(token.children ?? [], opts, env)
        const parsed = parseImageDisplaySizeHint(alt)
        // Image syntax over a recording in the graph's files: the browser's own player, since the
        // editor's is not shipped to a published site. The original target decides, not the
        // rewritten one, so a recording on another site stays the image syntax it was written as.
        const player = recording(name, src, href, parsed)
        if (player !== null) return player
        token.attrSet('alt', parsed.cleanAlt)
        if (parsed.maxWidth !== undefined) {
            const style = [`max-width:${displayMaxWidth(parsed.maxWidth)}`]
            if (parsed.maxHeight !== undefined) style.push(`max-height:${parsed.maxHeight}px`)
            token.attrSet('style', style.join(';'))
        }
        // Not `defaultImage`: it re-derives alt from the children, which still carry the hint.
        const attrs = (token.attrs ?? []).map(([k, v]) => `${k}="${escapeHtml(String(v))}"`).join(' ')
        void defaultImage
        return `<img ${attrs}>`
    }

    const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, opts, _env, self) => self.renderToken(tokens, idx, opts))
    md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
        const token = tokens[idx]
        const href = String(token.attrGet('href') ?? '')
        const name = assetNameOf(href)
        if (name !== null) {
            const rewritten = options.assetHref(name)
            if (rewritten !== null) {
                // A link to a page of a PDF keeps its page: `#page=12` is the browser's own syntax too.
                const fragment = href.indexOf('#')
                token.attrSet('href', fragment === -1 ? rewritten : `${rewritten}${href.slice(fragment)}`)
                if (!state.assets.includes(name)) state.assets.push(name)
            }
        }
        return defaultLinkOpen(tokens, idx, opts, env, self)
    }

    md.renderer.rules.fence = (tokens, idx) => {
        const token = tokens[idx]
        const lang = token.info.trim().split(/\s+/)[0] ?? ''
        const code = token.content
        if (lang === 'mermaid') {
            state.hasMermaid = true
            const svg = options.mermaidSvg?.(code)
            if (svg !== undefined) return `<figure class="diagram diagram-mermaid">${svg}</figure>\n`
            state.mermaidFallback = true
            return `<pre class="mermaid">${escapeHtml(code)}</pre>\n`
        }
        if (lang === 'math') {
            state.hasMath = true
            return `<div class="math math-block">${renderMath(code.replace(/\n$/, ''), true)}</div>\n`
        }
        if (lang === 'etherpk-cipher') return '' // never reached: such a document is excluded before rendering
        if (lang === MAP_FENCE_INFO) return mapFence(code)
        if (lang === APP_FENCE_INFO) return appFence(code)
        const output = options.fenceOutput?.(lang, code)
        if (output) return fenceOutputHtml(output)

        // Left out, or published by nothing: an Extension Fence is never printed as its data.
        if (leftOut(output, lang, token)) return omitted({ kind: 'extension', info: lang })
        const highlighted = options.highlighted?.(lang, code)
        const cls = lang === '' ? '' : ` class="language-${escapeHtml(lang)}"`
        const inner = highlighted ?? escapeHtml(code)
        return `<pre><code${cls}>${inner}</code></pre>\n`
    }

    // A table's narrowest width is set by its longest words, so a table of many columns can be wider
    // than a phone's column however its cells wrap. Each one sits in a box that scrolls sideways,
    // styled here rather than by the theme so every theme and every theme's copy gets it. The box
    // takes focus so a keyboard can scroll it too.
    md.renderer.rules.table_open = (tokens, idx, opts, _env, self) =>
        `<div class="table-scroll" tabindex="0" style="overflow-x:auto">\n${self.renderToken(tokens, idx, opts)}`
    md.renderer.rules.table_close = (tokens, idx, opts, _env, self) => `${self.renderToken(tokens, idx, opts)}</div>\n`

    md.renderer.rules.heading_open = (tokens, idx, opts, _env, self) => {
        const token = tokens[idx]
        const inline = tokens[idx + 1]
        const text = inline?.type === 'inline' ? self.renderInlineAsText(inline.children ?? [], opts, _env) : ''
        const level = Number(token.tag.slice(1))
        const base = publishSlug(text) || 'section'
        let id = base
        for (let n = 2; state.ids.has(id); n++) id = `${base}-${n}`
        state.ids.add(id)
        token.attrSet('id', id)
        if (level >= 2 && level <= 4) state.toc.push({ level, id, text })
        return self.renderToken(tokens, idx, opts)
    }

    function render(body: string): RenderedDocument {
        state = { toc: [], ids: new Set(), hasMath: false, hasMermaid: false, hasApps: false, mermaidFallback: false, assets: [] }
        const env = {}
        const tokens = md.parse(body, env)
        const html = md.renderer.render(tokens, md.options, env)
        const hasMath = state.hasMath || html.includes('class="math math-inline"')
        const text = plainText(tokens)
        return {
            html,
            toc: state.toc,
            hasMath,
            hasMermaid: state.hasMermaid,
            hasApps: state.hasApps,
            mermaidFallback: state.mermaidFallback,
            text,
            excerpt: excerptOf(text),
            assets: state.assets,
        }
    }

    function renderInline(text: string): string {
        return md.renderInline(text, {})
    }

    function fences(body: string): FenceRef[] {
        const out: FenceRef[] = []
        for (const token of md.parse(body, {})) {
            if (token.type !== 'fence') continue
            const lang = token.info.trim().split(/\s+/)[0] ?? ''
            // Text spelled as a Mind Map's block inside a bullet, or indented, is code (the fence rule
            // above prints it): nothing is made for it ahead of the render.
            if (lang === MAP_FENCE && !atPageStart(token)) continue
            out.push({ lang, code: token.content })
        }
        return out
    }

    return { render, renderInline, fences }
}
