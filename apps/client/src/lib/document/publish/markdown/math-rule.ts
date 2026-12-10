/**
 * Inline maths, `$…$` on one line, read by the editor's own scan (`scanInlineMath`,
 * `math-inline-core.ts`), so a published page and the editor cannot disagree on what is maths: a
 * line with two prices stays text, and so does `$$x$$`. Rendered by KaTeX at publish time, so the
 * site needs its stylesheet and fonts and no script.
 */

import katex from 'katex'
import { type InlineMathSpan, scanInlineMath } from '../../view/augmentations/math-inline-core'
import { OWN_MARKUP } from './own-markup'
import type { MarkdownIt, StateInline } from 'markdown-it'

const DOLLAR = 0x24

export function renderMath(tex: string, displayMode: boolean): string {
    return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'htmlAndMathml' })
}

/**
 * The spans of the line of `src` that holds `pos`, and where that line starts. markdown-it calls
 * the rule at every `$` of a paragraph, so the last line scanned is kept.
 */
function lineSpans(): (src: string, pos: number) => { start: number; spans: InlineMathSpan[] } {
    let last: { line: string; spans: InlineMathSpan[] } | null = null
    return (src, pos) => {
        const start = src.lastIndexOf('\n', pos - 1) + 1
        const newline = src.indexOf('\n', pos)
        const line = src.slice(start, newline === -1 ? src.length : newline)
        if (last?.line !== line) last = { line, spans: scanInlineMath(line) }
        return { start, spans: last.spans }
    }
}

export function mathRule(md: MarkdownIt): void {
    const spansAt = lineSpans()
    md.inline.ruler.before('escape', 'etherpk_math', (state: StateInline, silent: boolean): boolean => {
        const { src, pos, posMax } = state
        if (src.charCodeAt(pos) !== DOLLAR) return false
        const { start, spans } = spansAt(src, pos)
        const span = spans.find((s) => start + s.from === pos)
        // A span that runs past the end of what is being parsed (a link's text) is not one here.
        if (!span || start + span.to > posMax) return false
        // Skipped over, not written: markdown-it looks ahead this way, and refuses a rule that stays put.
        if (!silent) {
            const token = state.push('html_inline', '', 0)
            token.content = `<span class="math math-inline">${renderMath(span.tex, false)}</span>`
            // The publisher's own markup, not the document's: a print keeps it (inline-html-rule.ts).
            token.info = OWN_MARKUP
        }
        state.pos = start + span.to
        return true
    })
}
