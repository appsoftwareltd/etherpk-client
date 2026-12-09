/**
 * [[Inline HTML]] in a print (ADR 0207): the elements the editor draws, written as the elements
 * with their kept style (`inline-html.ts`), and every other piece of HTML in the document written as
 * the text the editor shows. A site writes a document's HTML as written instead (`rawHtml: true`).
 *
 * markdown-it reads every tag (`html: true`), and this rule then decides each one. A tag pairs only
 * with tags inside the same container (the paragraph, or the emphasis or link around it), as the
 * editor pairs tags inside one syntax node, so the two draw the same elements. An HTML block, a line
 * that is only HTML, is written as a paragraph of its text, as the editor shows it.
 */

import type { MarkdownIt, StateCore, Token } from 'markdown-it'

import { pairInlineHtml, parseInlineTag, printInlineTag, type TagAt } from '../../inline-html'
import { OWN_MARKUP } from './own-markup'

/** Turn `token` into text showing what was written. */
function asText(token: Token): void {
    token.type = 'text'
    token.tag = ''
    token.nesting = 0
}

/** Decide each `html_inline` of one inline token's children: an element's tag, or text. */
function decideInlineTags(children: Token[]): void {
    // Tags grouped by the container they sit in: the path of open markdown tokens around them.
    const groups = new Map<string, TagAt[]>()
    const path: number[] = []
    children.forEach((child, index) => {
        if (child.nesting === 1) path.push(index)
        else if (child.nesting === -1) path.pop()
        else if (child.type === 'html_inline' && child.info !== OWN_MARKUP) {
            const key = path.join('/')
            const group = groups.get(key) ?? []
            group.push({ from: index, to: index + 1, source: child.content })
            groups.set(key, group)
        }
    })
    const drawn = new Set<number>()
    for (const tags of groups.values()) {
        for (const element of pairInlineHtml(tags)) {
            drawn.add(element.open.from)
            if (element.close) drawn.add(element.close.from)
        }
    }
    children.forEach((child, index) => {
        if (child.type !== 'html_inline' || child.info === OWN_MARKUP) return
        const tag = drawn.has(index) ? parseInlineTag(child.content) : null
        if (tag) child.content = printInlineTag(tag)
        else asText(child)
    })
}

/** Install the rule; `md` must read HTML (`html: true`). */
export function inlineHtmlRule(md: MarkdownIt): void {
    // Straight after the inline parse, before any rule adds markup of the publisher's own.
    md.core.ruler.after('inline', 'etherpk_inline_html', (state: StateCore) => {
        for (const token of state.tokens) {
            if (token.type === 'inline' && token.children) decideInlineTags(token.children)
        }
    })
    // A line that is only HTML is the text it is, as a paragraph.
    md.renderer.rules.html_block = (tokens, index) => `<p>${md.utils.escapeHtml(tokens[index].content.replace(/\n+$/, ''))}</p>\n`
}
