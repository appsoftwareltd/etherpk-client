/**
 * Augmentation: Logseq-style **outline guide lines** — a quiet vertical thread drawn from each parent
 * bullet down to its last descendant, showing parent/child structure. A self-managed overlay layer
 * (a `<div>` inside the scroller, behind the text) rather than per-line decorations, so the threads
 * span rows cleanly and never collide with the content-clamp mask or the code-block panel. Purely
 * visual; the document is untouched.
 *
 * Geometry is read on the next animation frame after every doc/viewport/size change: a thread's x
 * comes from {@link EditorView.coordsAtPos} on the bullet's `-` (centred under the rendered dot); its
 * y-span uses document-relative block tops, so it scrolls with the content. The branch structure is a
 * single O(n) stack pass mirroring {@link branchRange} (a shallower line ends a branch, and a blank
 * line by its indent: a bare one ends every branch, a soft line at the content column stays in them),
 * so a parent with no children draws nothing. Which threads exist, and which end on a quote,
 * is {@link guideThreads}: a thread whose tree ends in a quote runs on to the bottom of the quote's
 * panel, measured off the panel itself, and a top-level quote bullet that is last in its group gets
 * a thread of its own down the panel. A thread whose tree ends in a media line runs on to the bottom
 * of the player drawn under it, measured off the player. One whose tree ends in an image line opened
 * as text runs on to the bottom of the place the line holds open, measured off the line.
 *
 * A branch can be taller than the rendered viewport, so either end of a thread may lie outside the
 * DOM CodeMirror has built: `coordsAtPos` is null there. Those ends are placed from
 * {@link EditorView.lineBlockAt} (valid for any position; off-screen, an estimate is as good as a
 * measurement) and an off-screen parent's x by the clamp's layout ({@link bulletDotOffset}) from the
 * text area's left edge, found off a rendered dot or, deep inside a code block taller than the
 * rendered range where no bullet is rendered at all, off `.cm-content`'s own box. (Without that
 * second source, the threads beside such a block vanished once its top scrolled away.)
 *
 * Only a null on a RENDERED position means layout is not ready. That used to be one
 * signal: any unmeasurable end was "not ready", and with no other thread in view the redraw retried
 * every frame forever without touching the overlay — a subtree deleted at the foot of a long branch
 * left its threads drawn at the stale position, while the long branch never got one at all.
 *
 * The overlay's own corner is the origin every thread is placed from, and it sits where the
 * scroller's content starts, inside the scroller's side padding, by its static position (no `left`).
 * A document tab centres its text with that padding (Graph Settings → Document width), and the
 * padding changes with the pane's width while the text itself keeps its width. Placed from the
 * scroller's edge, the threads stayed where they were while a pane divider was dragged and the
 * bullets moved with the column, until the editor's next measure, which CodeMirror delays. Placed
 * from the column, the browser moves them with the text in the same layout.
 *
 * Every reading of one redraw has to be of one layout and one scroll position, so
 * {@link computeThreads} first has the editor run any measure it has pending.
 */

import { foldedRanges, syntaxTree } from '@codemirror/language'
import { type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

import { lineIndent } from '../../outliner'
import { analysisFor } from '../analysis/editor-analysis'
import { outlineBaseIn } from './outline-base'
import { hoveredDotLine } from './fold-controls'
import { allFolds, foldedBulletLines } from './outline-folds'
import { quoteEndsAt } from './blockquote-core'
import { bulletDotOffset, proseMetricsField } from './content-clamp'
import { quotePanelBottom } from './markdown-format'
import { heldImageBottom } from './image-embed'
import { mediaPlayerBottom } from './media-embed'
import { GUIDE_WIDTH_PX, type GuideThread, guideThreads } from './outline-guides-core'

interface Thread {
    /** 0-based line of the bullet the thread hangs from. */
    parent: number
    x: number
    top: number
    height: number
}

interface Measured {
    threads: Thread[]
    /** A rendered position could not be measured: layout is not ready, so the caller may retry. */
    incomplete: boolean
}

/** Vertical gap (px) left between a thread's top and the parent dot, so they don't crowd each other. */
const DOT_GAP = 8
/** The dot's and its disc's diameters, in ems of the editor's font (bullet-marker.ts). */
const DOT_EM = 0.36
const DISC_EM = 1

/**
 * Frames to wait for a rendered position to become measurable before drawing what we have. Keeps the
 * overlay from blinking out across a doc swap that re-mounts the editor, without ever letting a
 * position that will not measure (a hidden editor) starve the redraw.
 */
const MAX_RETRIES = 20

/** The dot's centre and its row, measured from the `-` on a rendered bullet line; null when not laid out. */
function measureMarker(view: EditorView, line: { from: number; text: string }): { x: number; top: number; bottom: number } | null {
    const markerPos = line.from + lineIndent(line.text)
    const a = view.coordsAtPos(markerPos)
    // Left-biased (`-1`) so we read the `-` glyph's TRAILING edge, not the start of the next char —
    // the dot carries a `margin-right` (the content gutter), and a default-biased read would land
    // past it and pull the thread off the dot's centre.
    const b = view.coordsAtPos(markerPos + 1, -1)
    return a && b ? { x: (a.left + b.left) / 2, top: a.top, bottom: a.bottom } : null
}

/**
 * The guide threads for `state`, as the overlay draws them: the analysis's branches, and the syntax
 * tree for where a quote ends. `within` is the 0-based line range to keep threads for. The rule
 * tables call this too, so the rows and the overlay cannot be wired differently.
 *
 * In an editor that draws one part of its document from the part's own level (`outline-base.ts`,
 * the Task Editor's description and comments), a thread hangs only from a line the part shows. The
 * task's thread, and the Comments bullet's, would otherwise run down beside every line shown, left of
 * the part's first level, which is drawn at the left edge. A shown parent's branch never reaches past
 * the part, so nothing else is cut. A Block's own lines drawn as its text alone hang none at all.
 */
export function guideThreadsFor(state: EditorState, within?: { from: number; to: number }): GuideThread[] {
    const analysis = analysisFor(state)
    const tree = syntaxTree(state)
    const media = new Set(analysis.mediaLines)
    const threads = guideThreads(analysis.lines, analysis.branchEnds, analysis.outline, (line) => quoteEndsAt(tree, state.doc, line), (line) => media.has(line + 1), within)
    const base = outlineBaseIn(state)
    // A Block's own lines drawn as its text hang no guide: the threads to its nested Blocks lead to
    // lines this editor hides.
    if (base?.plain) return []
    const shown = base?.shown
    const inPart = shown ? threads.filter((thread) => thread.parent >= shown.first && thread.parent <= shown.last) : threads
    // A folded bullet hangs no thread, and a bullet its fold hides draws nothing (outline-folds.ts).
    const folds = allFolds(state)
    if (folds.length === 0) return inPart
    const hidden = (line: number) => {
        const from = state.doc.line(line + 1).from
        return folds.some((fold) => from > fold.from && from <= fold.to)
    }
    const foldedParents = new Set(foldedBulletLines(state).map((line) => line - 1))
    return inPart.filter((thread) => !foldedParents.has(thread.parent) && !hidden(thread.parent))
}

/** The fold starting highest that hides `pos`, a line's end; undefined when the line is shown. */
function outermostFoldOver(folds: readonly { from: number; to: number }[], pos: number): { from: number; to: number } | undefined {
    let outer: { from: number; to: number } | undefined
    for (const fold of folds) if (pos > fold.from && pos <= fold.to && (!outer || fold.from < outer.from)) outer = fold
    return outer
}

/** The rendered `.cm-line` holding `pos`, or null. */
function lineElementAt(view: EditorView, pos: number): Element | null {
    const { node } = view.domAtPos(pos)
    return (node instanceof HTMLElement ? node : node.parentElement)?.closest('.cm-line') ?? null
}

/**
 * The bottom (viewport px) of what is drawn below the text of a thread's last row and belongs to
 * it, or null when the row ends at its text: a quote's panel, which pads its last line, the place
 * an image line holds open while its markdown is edited, or the audio or video player under a
 * media line.
 *
 * `lastPos` is in the row the thread ends on: its last line, or the folded bullet that hides that
 * line. A hidden media line has no player and a folded bullet that is itself one keeps its own,
 * after the fold (media-embed.ts), so under a fold the page is asked whether a player follows the
 * row, and no line's kind is. A fold's row never ends a panel: the quote is inside the fold.
 */
function belowRowBottom(view: EditorView, thread: GuideThread, folded: boolean, lastPos: number): number | null {
    const row = lineElementAt(view, view.state.doc.lineAt(lastPos).from)
    if (!row) return null
    const panel = !folded && thread.toPanel() ? quotePanelBottom(row) : null
    if (panel !== null) return panel
    // Opened as text, the line is as tall as the picture was, with its markdown at the top.
    const held = heldImageBottom(row)
    if (held !== null) return held
    return folded || thread.toPlayer() ? mediaPlayerBottom(row) : null
}

/**
 * Where a thread ends: the bottom of its branch's last row (Logseq-style, the thread spans the whole
 * subtree), a soft line with nothing on it yet included, or, where that line ends a quote, the
 * bottom of the quote's panel, or, where an audio or video player is drawn under that line, the
 * bottom of the player. `viewport` is that in viewport px, or null below the rendered range
 * and inside a block widget, where `block` (the line block's bottom, from the document's top) stands
 * in. `unmeasured` says a rendered position gave no coordinates: layout is not ready.
 *
 * A last line that a fold hides has no row of its own: the thread ends at the bottom of the folded
 * bullet's row, as it would beside the open branch. The fold's start is the end of that bullet's
 * text. Read from the fold's end, or from the fold's side of its start, the position is the fold's
 * zero-height placeholder at the row's top, and the thread stopped a row short: so it is read from
 * the text side (`-1`).
 */
function threadBottom(
    view: EditorView,
    thread: GuideThread,
    folds: readonly { from: number; to: number }[],
    rendered: (pos: number) => boolean,
): { viewport: number | null; block: number; unmeasured: boolean } {
    const lastLine = view.state.doc.line(thread.last + 1)
    const fold = outermostFoldOver(folds, lastLine.to)
    const lastPos = fold ? fold.from : lastLine.to
    const block = view.lineBlockAt(lastPos).bottom
    if (!rendered(lastPos)) return { viewport: null, block, unmeasured: false }
    // A panel or a player is below the row's text, which the row's own coordinates stop short of.
    const below = belowRowBottom(view, thread, fold !== undefined, lastPos)
    if (below !== null) return { viewport: below, block, unmeasured: false }
    const last = view.coordsAtPos(lastPos, fold ? -1 : 1)
    return { viewport: last ? last.bottom : null, block, unmeasured: !last }
}

function computeThreads(view: EditorView, box: HTMLElement): Measured {
    // CodeMirror runs a measure it has pending the first time it is asked where a position is, and
    // that measure can scroll the scroller, sideways too, to bring a caret into view. Asked for only
    // after the overlay's origin was read, the origin was of one scroll position and every bullet of
    // another: the threads were all drawn out by the distance scrolled, and stayed there until the
    // next redraw. So the pending measure is run first, by asking for a position nothing is done with.
    view.coordsAtPos(view.viewport.from)
    const { state } = view
    const analysis = analysisFor(state)
    const lines = analysis.lines
    const ends = analysis.branchEnds
    const ranges = view.visibleRanges
    const rendered = (pos: number): boolean => ranges.some((range) => pos >= range.from && pos <= range.to)
    const visibleFrom = Math.max(0, Math.min(...ranges.map((range) => state.doc.lineAt(range.from).number - 1)))
    const visibleTo = Math.min(lines.length - 1, Math.max(...ranges.map((range) => state.doc.lineAt(range.to).number - 1)))
    // The overlay box lives in the scroller and scrolls with it; (sx, sy) is the viewport position of
    // its own corner, so `coordsAtPos` (viewport) maps to box coords by subtracting it. Read off the
    // box rather than worked out from the scroller, so the threads are right wherever the box is put.
    const origin = box.getBoundingClientRect()
    const sx = origin.left
    const sy = origin.top
    // `lineBlockAt` tops are relative to the document's first line; this is where that sits in the box.
    const docTop = view.documentTop - sy
    const metrics = state.field(proseMetricsField, false) ?? null
    const threads: Thread[] = []
    let incomplete = false
    // The text area's left edge (viewport px), which the clamp lays every bullet out from
    // ({@link bulletDotOffset}): where an off-screen parent's dot is placed from. Found lazily, and
    // `null` when it cannot be found this frame.
    let textLeft: number | null | undefined
    const findTextLeft = (): number | null => {
        if (textLeft !== undefined) return textLeft
        textLeft = null
        if (!metrics) return textLeft
        let bulletRendered = false
        for (let j = visibleFrom; j <= visibleTo; j++) {
            // The analysis's own bullets only (`-1` is prose, frontmatter or fence content): a `- item`
            // inside a code fence is laid out by the panel's rules, not the outline's.
            if (ends[j] < 0) continue
            const line = state.doc.line(j + 1)
            if (!rendered(line.from)) continue
            bulletRendered = true
            // Off a rendered dot where there is one: measured, so exact whatever the fonts did.
            const m = measureMarker(view, line)
            if (m) return (textLeft = m.x - bulletDotOffset(analysis.outline[j].depth, lineIndent(lines[j]), metrics))
        }
        if (bulletRendered) {
            incomplete = true // a rendered bullet that will not measure: layout is not ready
            return textLeft
        }
        // No bullet in the DOM at all: deep inside a code block taller than the rendered range, every
        // line there is code. The text area's own box stands in.
        const content = view.contentDOM
        textLeft = content.getBoundingClientRect().left + content.clientLeft + parseFloat(getComputedStyle(content).paddingLeft)
        return textLeft
    }
    const folds = allFolds(state)
    for (const thread of guideThreadsFor(state, { from: visibleFrom, to: visibleTo })) {
        const i = thread.parent
        const parent = state.doc.line(i + 1)
        let centreX: number
        let top: number
        if (rendered(parent.from)) {
            const m = measureMarker(view, parent)
            if (!m) {
                incomplete = true // rendered but not laid out yet
                continue
            }
            centreX = m.x
            // From just below the parent dot's row centre (the GAP keeps it off the dot).
            top = (m.top + m.bottom) / 2 - sy + DOT_GAP
        } else {
            // The parent is above the rendered range: its dot sits where the clamp lays it out. The
            // top is off-screen, so the block top is as good as the row centre.
            const left = findTextLeft()
            if (left === null || !metrics) continue
            centreX = left + bulletDotOffset(analysis.outline[i].depth, lineIndent(lines[i]), metrics)
            top = view.lineBlockAt(parent.from).top + docTop
        }
        // Snap the line's left edge to the DEVICE-pixel grid (not the CSS grid): at a fractional device
        // ratio (e.g. 125%/150% display scaling) an integer CSS-x lands on a half device-pixel for some
        // lines and a whole one for others, so they antialias to different apparent thicknesses. Rounding
        // the left edge (`centre − half the width`) in device space makes every line land on the same
        // phase → uniform, and as close to the dot's (fractional) centre as the grid allows.
        const dpr = window.devicePixelRatio || 1
        const x = Math.round((centreX - GUIDE_WIDTH_PX / 2) * dpr) / dpr - sx
        const end = threadBottom(view, thread, folds, rendered)
        if (end.unmeasured) incomplete = true
        const bottom = end.viewport !== null ? end.viewport - sy : end.block + docTop
        if (bottom > top) threads.push({ parent: i, x, top, height: bottom - top })
    }
    return { threads, incomplete }
}

const guidePlugin = ViewPlugin.fromClass(
    class {
        readonly box: HTMLElement
        private raf = 0
        private retries = 0
        private warmup: ReturnType<typeof setTimeout>

        constructor(readonly view: EditorView) {
            this.box = document.createElement('div')
            this.box.className = 'cm-outline-guides'
            this.box.setAttribute('aria-hidden', 'true')
            view.scrollDOM.appendChild(this.box)
            this.schedule()
            // Cold-start insurance: on a slow first mount the doc/layout can settle after the first
            // frame; a delayed re-schedule catches that without waiting for the next user interaction.
            this.warmup = setTimeout(() => this.schedule(), 250)
        }

        update(update: ViewUpdate) {
            // The prose metrics too: an off-screen parent's dot is placed with them, so the threads
            // redraw on them directly rather than on whatever re-measure happens to follow.
            const metricsChanged = update.startState.field(proseMetricsField, false) !== update.state.field(proseMetricsField, false)
            const foldsChanged = foldedRanges(update.startState) !== foldedRanges(update.state)
            const hoverChanged = hoveredDotLine(update.startState) !== hoveredDotLine(update.state)
            if (update.docChanged || update.viewportChanged || update.geometryChanged || metricsChanged || foldsChanged || hoverChanged) {
                this.schedule()
            }
        }

        // Redraw on the next animation frame — after the browser has laid out, so `coordsAtPos` is
        // valid. (CM's own `requestMeasure` is unreliable here: a doc swap that re-mounts the editor can
        // cancel the queued measure before it runs.) While a rendered position will not measure and
        // nothing else could be drawn, the overlay is left as it is and we retry the next frame, so it
        // never flickers out across a re-mount — but only for a bounded run of frames: after that the
        // overlay is redrawn from whatever did measure, which may be nothing.
        schedule() {
            this.retries = 0
            this.measure()
        }

        private measure() {
            if (this.raf) cancelAnimationFrame(this.raf)
            this.raf = requestAnimationFrame(() => {
                this.raf = 0
                const { threads, incomplete } = computeThreads(this.view, this.box)
                if (incomplete && this.retries < MAX_RETRIES) {
                    this.retries += 1
                    this.measure()
                    if (threads.length === 0) return
                }
                this.render(threads)
            })
        }

        render(threads: Thread[]) {
            this.box.textContent = ''
            // Under a dot's disc (bullet-marker.ts) the thread starts lower by the disc's extra radius,
            // so the gap between them is the one a dot alone has.
            const hovered = hoveredDotLine(this.view.state)
            const font = parseFloat(getComputedStyle(this.view.contentDOM).fontSize) || 16
            const discExtra = (font * (DISC_EM - DOT_EM)) / 2
            for (const t of threads) {
                const drop = hovered !== null && t.parent === hovered - 1 ? Math.min(discExtra, t.height) : 0
                const line = this.box.appendChild(document.createElement('div'))
                line.className = 'cm-outline-guide'
                line.style.cssText = `position:absolute;left:${t.x}px;top:${t.top + drop}px;width:${GUIDE_WIDTH_PX}px;height:${t.height - drop}px`
            }
        }

        destroy() {
            if (this.raf) cancelAnimationFrame(this.raf)
            clearTimeout(this.warmup)
            this.box.remove()
        }
    },
)

const theme = EditorView.baseTheme({
    // The overlay sits behind the text; the threads are GUIDE_WIDTH_PX wide, in the strong border colour.
    // No `left`: the box keeps its static position, the start of the scroller's content, so it moves
    // with the text when the scroller's side padding changes (see the note at the top of the file).
    '.cm-outline-guides': { position: 'absolute', top: '0', zIndex: '0', pointerEvents: 'none' },
    '.cm-outline-guide': { background: 'var(--gk-border-strong, rgba(10,10,10,0.16))' },
})

/** The outline guide-line augmentation (Dual Mode Editor.md). Mounted in DocumentView. */
export function outlineGuidesAugmentation(): Extension {
    return [guidePlugin, theme]
}
