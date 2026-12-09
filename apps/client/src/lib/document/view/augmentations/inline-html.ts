/**
 * [[Inline HTML]] in the editor: an element written in a line (`<span style="color: red">text</span>`)
 * draws its text as the element would, with the kept style (`inline-html.ts` says which elements and
 * which properties), and its tags are hidden like an [[Inline Mark]]'s markers: shown raw while the
 * caret is on their line (line-kind reveal, reveal-policy.ts), hidden everywhere else. A `<br>` off
 * the caret's line breaks the line there. A pure decoration over unaltered markdown (ADR 0001).
 *
 * The tags are the syntax tree's `HTMLTag` nodes, so one in inline code or a fence is never read as
 * one, and an HTML block (a line that is only HTML) stays prose (Editor Content Rules → Inline HTML).
 */

import { syntaxTree } from '@codemirror/language'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'

import { type InlineHtmlElement, inlineHtmlInTree } from '../../inline-html'
import { hiddenSyntax, hiddenSyntaxPlugin, type HiddenSyntaxSpec, type RevealState } from './base-renderer'
import { CODE_FONT_SIZE } from './code-highlight'

/** The class every drawn element's text carries, and the one naming its element (`cm-md-html-b`). */
export const INLINE_HTML_CLASS = 'cm-md-html'

/** A `<br>` drawn: the line breaks where it is written. */
class LineBreakWidget extends WidgetType {
    toDOM(): HTMLElement {
        const br = document.createElement('br')
        br.className = 'cm-md-html-br'
        return br
    }
    eq(): boolean {
        return true
    }
    ignoreEvent(): boolean {
        return false
    }
}

const lineBreak = Decoration.replace({ widget: new LineBreakWidget() })

/**
 * The marks over each element's text and the hidden tags in `[from, to]`. The element's own tag is
 * the mark's element, so `<b>` text is bold and `<sub>` text sits low as the browser draws them, and
 * its kept style is the mark's style attribute. `mark` also takes the [[Highlight]]'s wash.
 */
export function inlineHtmlDecorations(state: EditorState, from: number, to: number, reveal: RevealState): Range<Decoration>[] {
    const decos: Range<Decoration>[] = []
    for (const element of inlineHtmlInTree(syntaxTree(state), (a, b) => state.sliceDoc(a, b), from, to)) {
        decos.push(...elementDecorations(element, reveal))
    }
    return decos
}

/** The element's mark over its text, and each of its tags hidden off the caret's line (a `<br>` drawn as a break). */
function elementDecorations(element: InlineHtmlElement, reveal: RevealState): Range<Decoration>[] {
    const { open, close } = element
    if (!close) return reveal.lineRevealedAt(open.from) ? [] : [lineBreak.range(open.from, open.to)]
    const decos: Range<Decoration>[] = []
    if (close.from > open.to) decos.push(elementMark(element).range(open.to, close.from))
    if (!reveal.lineRevealedAt(open.from)) decos.push(hiddenSyntax.range(open.from, open.to))
    if (!reveal.lineRevealedAt(close.from)) decos.push(hiddenSyntax.range(close.from, close.to))
    return decos
}

/** The mark that draws an element's text as the element, with its kept style. */
function elementMark(element: InlineHtmlElement): Decoration {
    const classes = [INLINE_HTML_CLASS, `${INLINE_HTML_CLASS}-${element.name}`]
    if (element.name === 'mark') classes.push('cm-md-highlight')
    return Decoration.mark({
        tagName: element.name,
        class: classes.join(' '),
        ...(element.style ? { attributes: { style: element.style } } : {}),
    })
}

/**
 * Sizes the browser draws below the text around them are floored at 14px, as every read text is
 * (Text Size And Contrast). A `<kbd>` is a key cap in the code font.
 */
const theme = EditorView.baseTheme({
    [`.${INLINE_HTML_CLASS}-small, .${INLINE_HTML_CLASS}-sub, .${INLINE_HTML_CLASS}-sup`]: { fontSize: 'max(0.875rem, 0.85em)' },
    [`.${INLINE_HTML_CLASS}-kbd`]: {
        fontFamily: 'var(--gk-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        fontSize: CODE_FONT_SIZE,
        border: '1px solid var(--gk-border-strong, rgba(127,127,127,0.4))',
        borderRadius: '4px',
        padding: '0 0.3em',
    },
})

/** Inline HTML as a declaration over the base renderer (base-renderer.ts). */
export const inlineHtmlSpec: HiddenSyntaxSpec = { pieces: inlineHtmlDecorations }

/** The Inline HTML augmentation. */
export function inlineHtmlAugmentation(): Extension {
    return [hiddenSyntaxPlugin(inlineHtmlSpec), theme]
}
