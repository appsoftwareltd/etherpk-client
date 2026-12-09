/**
 * [[Inline HTML]]: an HTML element written inside a line of a document, such as
 * `<span style="color: red">text</span>`, drawn as the styled text it describes, as Logseq draws it.
 *
 * Only text-level elements are drawn ({@link INLINE_HTML_TAGS}), and of their attributes only
 * `style`, cut down to properties that change how the text itself looks ({@link cleanStyle}): its
 * colour, background, border, spacing, weight, size. Nothing that places it elsewhere on the screen
 * (`position`, `display`, `transform`), nothing that loads anything (`url(…)`), and no length that
 * reaches over what is beside it: none negative, and none past a small bound ({@link MAX_LENGTH}),
 * since an inline element's padding, border and letters paint over the lines around it. A graph can have other [[Member]]s, and what one writes is
 * drawn in everyone's app: this keeps it to the text it was written in. A [[Published Site]] holds
 * nothing of the person's, and keeps drawing a document's HTML as written (Publishing.md).
 *
 * An element is drawn only when its closing tag follows it inside the same paragraph or mark (or it
 * is a `<br>`). An unclosed tag, a tag outside the set, or a line that is only HTML (an HTML block,
 * a `<div>`) stays the text it is, as all HTML did before (Editor Content Rules → Inline HTML).
 *
 * The tags are found by the editor's markdown parser (`HTMLTag` nodes), so a tag inside inline code
 * or a fence is never one. Everything here is pure over text and the syntax tree: the editor's
 * augmentation (`view/augmentations/inline-html.ts`), the read-only line (`inline-parts.ts`), the
 * print (`publish/markdown/inline-html-rule.ts`) and the search index (`index-derive.ts`) all read
 * the same answer.
 */

import type { SyntaxNode, Tree } from '@lezer/common'
import { parser } from '@lezer/markdown'

import { editorMarkdownExtensions } from './view/augmentations/scheme-url-autolink'

/** The elements drawn: text-level ones, which style the words they hold and nothing around them. */
export const INLINE_HTML_TAGS: ReadonlySet<string> = new Set(['span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'kbd', 'sub', 'sup', 'small', 'br'])

/** The elements with no closing tag. */
const VOID_TAGS: ReadonlySet<string> = new Set(['br'])

/** The CSS properties kept from a `style`: how the text looks, never where it is or what it loads. */
export const INLINE_HTML_PROPERTIES: ReadonlySet<string> = new Set([
    'color',
    'background',
    'background-color',
    'border',
    'border-color',
    'border-style',
    'border-width',
    'border-radius',
    'padding',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'margin',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'font-weight',
    'font-style',
    'font-size',
    'font-family',
    'text-decoration',
    'text-decoration-line',
    'text-decoration-color',
    'text-decoration-style',
    'text-transform',
    'letter-spacing',
])

/**
 * The CSS functions a kept value may call: colours. No `url()`, and no arithmetic (`calc()`), which
 * would take a length past its bound.
 */
const CSS_FUNCTIONS: ReadonlySet<string> = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch'])

/**
 * The largest length kept, by unit: enough for a badge's padding, a border, a heading-sized word,
 * and not enough to cover the lines around it. A `font-size` may be larger than the rest. A unit
 * not listed (`vh`, `vw`, `cm`) is not kept.
 */
const MAX_LENGTH: Readonly<Record<string, { any: number; fontSize: number }>> = {
    px: { any: 24, fontSize: 48 },
    pt: { any: 18, fontSize: 36 },
    em: { any: 1.5, fontSize: 3 },
    rem: { any: 1.5, fontSize: 3 },
    '%': { any: 0, fontSize: 300 },
}

/** Whether every length in `value` is within its bound for `property`. A plain number (a weight) is no length. */
function lengthsWithin(property: string, value: string): boolean {
    // A colour function's percentages are not lengths.
    const outsideCalls = value.replace(/[a-z-]+\s*\([^)]*\)/gi, ' ')
    for (const match of outsideCalls.matchAll(/(\d*\.?\d+)([a-z%]*)/gi)) {
        const unit = match[2].toLowerCase()
        if (unit === '') continue
        // A colour's hex digits (`#c0ffee`) and a name with digits are not lengths.
        if (match.index > 0 && /[#a-z-]/i.test(outsideCalls[match.index - 1])) continue
        const bound = MAX_LENGTH[unit]
        if (!bound || Number(match[1]) > (property === 'font-size' ? bound.fontSize : bound.any)) return false
    }
    return true
}

/** The longest value kept: a colour, a border or a font list fits in far less. */
const MAX_VALUE_LENGTH = 120

/** The characters a kept value is written in: no `\`, `;`, `<`, `&`, `@`, `!`, `/`, `:` or `*`. */
const VALUE_CHARACTERS = /^[a-z0-9#.,%()\s'"+-]+$/i

/** A minus sign on a number: a negative length, which could pull the text over what is beside it. */
const NEGATIVE_NUMBER = /(^|[\s(,+*])-\s*[\d.]/

/** Whether `value` is one kept for `property`. */
function cleanValue(property: string, value: string): boolean {
    if (value.length === 0 || value.length > MAX_VALUE_LENGTH) return false
    if (!VALUE_CHARACTERS.test(value) || NEGATIVE_NUMBER.test(value)) return false
    return lengthsWithin(property, value) && callsAllowed(value) && quotesPair(value)
}

/** Whether every function `value` calls is a colour function. */
function callsAllowed(value: string): boolean {
    return [...value.matchAll(/([a-z-]*)\s*\(/gi)].every((call) => CSS_FUNCTIONS.has(call[1].toLowerCase()))
}

/** Quotes are for a font's name: they must pair, so a value cannot carry an open quote out of itself. */
function quotesPair(value: string): boolean {
    return (value.match(/"/g)?.length ?? 0) % 2 === 0 && (value.match(/'/g)?.length ?? 0) % 2 === 0
}

/**
 * A `style` attribute's value cut down to the declarations kept: each property in
 * {@link INLINE_HTML_PROPERTIES} with a value of plain words, numbers, colours and the functions in
 * {@link CSS_FUNCTIONS}. Written back as `property: value` pairs joined by `; `, in the order
 * written; a declaration not kept is left out and the rest kept.
 */
export function cleanStyle(raw: string): string {
    const kept: string[] = []
    for (const declaration of raw.split(';')) {
        const colon = declaration.indexOf(':')
        if (colon < 0) continue
        const property = declaration.slice(0, colon).trim().toLowerCase()
        const value = declaration.slice(colon + 1).trim().replace(/\s+/g, ' ')
        if (INLINE_HTML_PROPERTIES.has(property) && cleanValue(property, value)) kept.push(`${property}: ${value}`)
    }
    return kept.join('; ')
}

/** A tag read: the element's name, whether it opens, closes or stands alone, and its kept style. */
export interface InlineHtmlTag {
    name: string
    kind: 'open' | 'close' | 'void'
    /** The kept declarations ({@link cleanStyle}); empty for none. */
    style: string
}

/** CommonMark's attribute: a name, then optionally `=` and an unquoted, single- or double-quoted value. */
const ATTRIBUTE = /\s+([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y

/**
 * The tag `source` (`<span style="…">`, `</span>`, `<br/>`) read, or null when it is not a tag of an
 * element drawn. Attributes other than `style` are read past and dropped.
 */
export function parseInlineTag(source: string): InlineHtmlTag | null {
    const close = /^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>$/.exec(source)
    if (close) return closingTag(close[1].toLowerCase())
    const head = /^<([a-zA-Z][a-zA-Z0-9]*)/.exec(source)
    if (!head) return null
    const name = head[1].toLowerCase()
    if (!INLINE_HTML_TAGS.has(name)) return null
    const { style, at } = readAttributes(source, head[0].length)
    const end = /^\s*(\/)?>$/.exec(source.slice(at))
    if (!end) return null
    if (VOID_TAGS.has(name)) return { name, kind: 'void', style: '' }
    // A self-closed `<span/>` holds nothing to style.
    return end[1] ? null : { name, kind: 'open', style }
}

/** The closing tag of `name`, when it is an element drawn that has one. */
function closingTag(name: string): InlineHtmlTag | null {
    return INLINE_HTML_TAGS.has(name) && !VOID_TAGS.has(name) ? { name, kind: 'close', style: '' } : null
}

/** The attributes of an opening tag from `from`: its kept style, and where they end. */
function readAttributes(source: string, from: number): { style: string; at: number } {
    let at = from
    let style = ''
    ATTRIBUTE.lastIndex = at
    for (let match = ATTRIBUTE.exec(source); match; match = ATTRIBUTE.exec(source)) {
        if (match[1].toLowerCase() === 'style') style = cleanStyle(match[2] ?? match[3] ?? match[4] ?? '')
        at = ATTRIBUTE.lastIndex
    }
    return { style, at }
}

/** A tag as the published page and the print write it: its name, and its kept style. */
export function printInlineTag(tag: InlineHtmlTag): string {
    if (tag.kind === 'close') return `</${tag.name}>`
    if (tag.kind === 'void' || tag.style === '') return `<${tag.name}>`
    return `<${tag.name} style="${tag.style.replace(/"/g, '&quot;')}">`
}

/** One tag of a run of text: where it is, and what was written. */
export interface TagAt {
    from: number
    to: number
    source: string
}

/** An element drawn: its name, its kept style, its opening tag and, unless it is a `<br>`, its closing one. */
export interface InlineHtmlElement {
    name: string
    style: string
    open: { from: number; to: number }
    close: { from: number; to: number } | null
}

/**
 * The elements the tags of one run of text make, in order of their opening tags. A closing tag
 * closes the nearest open element of its name; any opened inside it and not yet closed stay text,
 * as does a closing tag with nothing to close and an opening tag never closed.
 */
export function pairInlineHtml(tags: readonly TagAt[]): InlineHtmlElement[] {
    const elements: InlineHtmlElement[] = []
    const open: { tag: InlineHtmlTag; at: TagAt }[] = []
    for (const at of tags) {
        const tag = parseInlineTag(at.source)
        if (!tag) continue
        if (tag.kind === 'void') {
            elements.push({ name: tag.name, style: '', open: { from: at.from, to: at.to }, close: null })
        } else if (tag.kind === 'open') {
            open.push({ tag, at })
        } else {
            let index = open.length - 1
            while (index >= 0 && open[index].tag.name !== tag.name) index--
            if (index < 0) continue
            const opened = open[index]
            open.length = index
            elements.push({ name: opened.tag.name, style: opened.tag.style, open: { from: opened.at.from, to: opened.at.to }, close: { from: at.from, to: at.to } })
        }
    }
    return elements.sort((a, b) => a.open.from - b.open.from)
}

/** The `HTMLTag` children of `parent`, in order. */
function tagsOf(parent: SyntaxNode, slice: (from: number, to: number) => string): TagAt[] {
    const tags: TagAt[] = []
    for (let child = parent.firstChild; child; child = child.nextSibling) {
        if (child.name === 'HTMLTag') tags.push({ from: child.from, to: child.to, source: slice(child.from, child.to) })
    }
    return tags
}

/**
 * The elements in `[from, to]` of a document's syntax tree. Tags pair within the paragraph, heading,
 * table cell or mark that holds them (their parent node), so an element is never drawn across a
 * construct it does not hold whole. Every tag of a holder is read even when only part of the holder
 * is in the range, so an element whose ends fall either side of the range is still found.
 */
export function inlineHtmlInTree(tree: Tree, slice: (from: number, to: number) => string, from = 0, to = Number.MAX_SAFE_INTEGER): InlineHtmlElement[] {
    const holders = new Map<string, SyntaxNode>()
    tree.iterate({
        from,
        to,
        enter(node) {
            if (node.name !== 'HTMLTag') return
            const parent = node.node.parent
            if (parent) holders.set(`${parent.from}:${parent.to}:${parent.type.id}`, parent)
        },
    })
    const elements: InlineHtmlElement[] = []
    for (const holder of holders.values()) elements.push(...pairInlineHtml(tagsOf(holder, slice)))
    return elements.sort((a, b) => a.open.from - b.open.from)
}

/** The editor's own markdown parser, as the read-only line uses it (`inline-parts.ts`). */
const markdown = parser.configure(editorMarkdownExtensions)

/** A quick test that `text` may hold a tag at all, so text with none is never parsed for one. */
export function mayHoldInlineHtml(text: string): boolean {
    return /<\/?[a-zA-Z]/.test(text)
}

/** The elements in a run of document source, parsed on its own. */
export function inlineHtmlInSource(text: string): InlineHtmlElement[] {
    if (!mayHoldInlineHtml(text)) return []
    return inlineHtmlInTree(markdown.parse(text), (a, b) => text.slice(a, b))
}

/**
 * `text` with the tags of every element drawn taken out, and the words between them kept: what a
 * search reads, since the tags are not shown. A tag written over two lines leaves its line break,
 * so the text keeps its lines.
 */
export function withoutInlineHtml(text: string): string {
    const elements = inlineHtmlInSource(text)
    if (elements.length === 0) return text
    const cuts = elements.flatMap((element) => (element.close ? [element.open, element.close] : [element.open])).sort((a, b) => a.from - b.from)
    let out = ''
    let at = 0
    for (const cut of cuts) {
        out += text.slice(at, cut.from) + text.slice(cut.from, cut.to).replace(/[^\n]/g, '')
        at = cut.to
    }
    return out + text.slice(at)
}
