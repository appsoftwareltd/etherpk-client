/**
 * Augmentation: keep each wikilink whole on a row (Editor Content Rules → Wikilinks).
 *
 * A link that does not fit at the end of a row moves whole to the next, rather than breaking after
 * a hyphen of `[[2026-03-14]]` or between the words of `[[Kitchen Garden Notes]]`. Only a link wider
 * than a whole row breaks inside, and then within the row, so a link never runs past the column and
 * the document never scrolls sideways.
 *
 * Each link the document writes, brackets and all, with whatever is written against it up to the
 * white space either side (a bracket, a quote, a comma), is wrapped in one inline-block box
 * (`cm-wikilink-whole`) no wider than its line: the browser moves an inline-block that does not fit
 * to the next row, and wraps its text inside only when it is wider than the line itself. The box is
 * an outer decoration (`EditorView.outerDecorations`), so it is the outermost element over the
 * link: every other mark on the link (wikilink.ts's pieces, formatting, find, spelling) is drawn
 * inside it and none splits it. Its end is inclusive, so the link's indicators are in it too. A
 * scoped concept is one box, the link inside it with it. Text after a link wider than its line
 * starts on the row after the box, since the box's last row takes the line's width.
 *
 * The link's own text inside the box stays inline (`.cm-wikilink`), so a click on the space right of
 * a long link's last row lands on the box, not the link, and places the caret instead of opening it.
 *
 * Only the lines in view are decorated, from the shared analysis, walked from the first link in view
 * to the last ({@link wholeWikilinkRanges}).
 */
import { type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

import { analysisFor } from '../analysis/editor-analysis'

/**
 * The box around one whole link. Inclusive at its end, so the link's indicators, drawn at its end
 * (`side: -1`, wikilink.ts), are inside the box and never left alone at the start of the next row.
 */
const whole = Decoration.mark({ class: 'cm-wikilink-whole', inclusiveEnd: true })

/**
 * The range kept whole around each link the document writes, in document order: the link, `[[` to
 * `]]`, and whatever is written against it up to the white space either side, such as `(`, a quote,
 * `),` or another link, so a row never breaks between a link and a bracket against it, as no row of
 * plain text would (an inline-block may be broken before and after). A scoped concept is one range,
 * the link inside it with it. Links in code are no links (the analysis leaves them out).
 */
export function wholeWikilinkRanges(state: EditorState, from = 0, to = state.doc.length): { from: number; to: number }[] {
    const out: { from: number; to: number }[] = []
    const segments = analysisFor(state).wikilinks
    // A link never spans lines, so the walk starts at the first piece on `from`'s line (the pieces
    // are in document order) and stops past `to`: a rebuild costs the links in range, not the document's.
    const lineStart = state.doc.lineAt(Math.min(from, state.doc.length)).from
    for (let i = firstSegmentAt(segments, lineStart); i < segments.length; i++) {
        const segment = segments[i]
        if (segment.start > to) break
        // `wikilink.end` is the closing `]` itself, inclusive.
        const link = attached(state, segment.wikilink.start, segment.wikilink.end + 1)
        if (link.to < from) continue
        const last = out.at(-1)
        // The pieces of a scoped concept come in order, the outer link's first, and reach as far as
        // it; two links written against each other reach into each other: either way, one range.
        if (last && link.from <= last.to) {
            last.to = Math.max(last.to, link.to)
            continue
        }
        out.push(link)
    }
    return out
}

/** `from` to `to` widened over the characters written against it on its line, to the white space either side. */
function attached(state: EditorState, from: number, to: number): { from: number; to: number } {
    const line = state.doc.lineAt(from)
    let start = from - line.from
    let end = to - line.from
    while (start > 0 && !/\s/.test(line.text[start - 1])) start--
    while (end < line.text.length && !/\s/.test(line.text[end])) end++
    return { from: line.from + start, to: line.from + end }
}

/** The index of the first piece that starts at or after `pos`, by binary search over the ordered pieces. */
function firstSegmentAt(segments: readonly { start: number }[], pos: number): number {
    let low = 0
    let high = segments.length
    while (low < high) {
        const mid = (low + high) >>> 1
        if (segments[mid].start < pos) low = mid + 1
        else high = mid
    }
    return low
}

function build(view: EditorView): DecorationSet {
    const ranges: Range<Decoration>[] = []
    let after = -1
    for (const { from, to } of view.visibleRanges) {
        for (const link of wholeWikilinkRanges(view.state, from, to)) {
            // A link straddling two visible ranges (a widget splits them) is boxed once.
            if (link.from < after) continue
            ranges.push(whole.range(link.from, link.to))
            after = link.to
        }
    }
    return Decoration.set(ranges)
}

const plugin = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet
        constructor(view: EditorView) {
            this.decorations = build(view)
        }
        update(update: ViewUpdate) {
            if (update.docChanged || update.viewportChanged) this.decorations = build(update.view)
        }
    },
    {
        // Outer decorations: drawn outside every other mark and split by none (CodeMirror's facet
        // for marks that must stay one element), so the box is one element around the whole link.
        provide: (p) => EditorView.outerDecorations.of((view) => view.plugin(p)?.decorations ?? Decoration.none),
    },
)

const theme = EditorView.baseTheme({
    '.cm-wikilink-whole': {
        display: 'inline-block',
        maxWidth: '100%',
        // Inside a link wider than its line: break between words first, and anywhere only where a
        // word is itself wider than the line.
        overflowWrap: 'anywhere',
        // A line carrying the outliner's hanging indent passes its negative `text-indent` down,
        // which would pull the box's first row left of its own edge (content-clamp.ts).
        textIndent: '0',
    },
})

/** The whole-link boxes, as outer decorations (module comment). */
export function wikilinkWholeAugmentation(): Extension {
    return [plugin, theme]
}
