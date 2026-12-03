/**
 * Augmentation: mark wikilink segments with `.cm-wikilink`, driven by the nested
 * parser + code-suppression (not a regex). A pure decoration over unaltered
 * markdown (ADR 0001). Each segment carries its `data-concept`; links to a concept
 * with no document get `.cm-wikilink--missing`, and a plain click opens the concept
 * (as a [[Draft]] when it has no document yet). Holding the mod key (Ctrl / ⌘)
 * suppresses that and just places the cursor, which is how link text is edited —
 * inverted from the usual editor convention so touch, which has no modifier, can
 * follow a link at all. From the keyboard, Alt+Enter follows the link at the caret,
 * Mod+Alt+Enter opens it in the Pane to the right and Mod+Alt+Shift+Enter in the Pane below
 * (ADR 0155), and Shift+F10 or the
 * ContextMenu key opens its menu there. A link to a [[Favourite]] or a [[Protected Document]] is
 * followed by its indicators (`wikilink-indicators.ts`), which a press treats as the link. The model lives in
 * `#lib/document/wikilink/index.js` (see Wikilinks.md, ADR 0011).
 */

import { foldedRanges } from '@codemirror/language'
import { type ChangeDesc, type EditorState, type Extension, type Range, RangeSetBuilder, StateEffect, type Transaction } from '@codemirror/state'
import {
    type Command,
    Decoration,
    type DecorationSet,
    EditorView,
    keymap,
    ViewPlugin,
    type ViewUpdate,
} from '@codemirror/view'

import { conceptKey } from '../../../storage/fs/identity'
import { isInCode } from '../../wikilink/code-ranges'
import { parseWikilinks } from '../../wikilink/parser'
import {
    analysisFor,
    editorAnalysisField,
    type EditorAnalysis,
} from '../analysis/editor-analysis'
import { EXTERNAL } from '../cm-document'
import { isOwnEditing } from '../own-editing'
import { editorHasKeyboard } from '../table-cell'
import { isFindReplace } from '../../find/find-edit'
import { type LinkAt, type WikilinkEdit, WikilinkEpisode } from './wikilink-episode'
import { hasIndicators, WIKILINK_TARGET, type WikilinkIndicators, WikilinkIndicatorsWidget, wikilinkIndicatorsTheme } from './wikilink-indicators'

export interface WikilinkIndexUpdate {
    full: boolean
    changedConceptKeys: ReadonlySet<string>
}

export interface WikilinkAugmentationOptions {
    /** True if the concept has no document (→ `.cm-wikilink--missing`). */
    isMissing?: (concept: string) => boolean
    /**
     * What the page a link opens is, drawn as icons after the link's closing brackets
     * (`wikilink-indicators.ts`): a [[Favourite]], a [[Protected Document]]. Absent, no link has any.
     */
    indicators?: (concept: string) => WikilinkIndicators
    /**
     * Subscribe to a change of indicators the index does not report, a favourite added or removed;
     * returns an unsubscribe. A page protected or unprotected arrives through `onIndexUpdated`.
     */
    onIndicatorsChanged?: (listener: () => void) => () => void
    /** Open the concept (plain click). A missing concept opens as a [[Draft]] (ADR 0050). */
    onOpen?: (concept: string) => void
    /** Open the concept in the Pane to the right of the editor's (Mod+Alt+Enter, ADR 0155). */
    onOpenToTheRight?: (concept: string) => void
    /** Open the concept in the Pane below the editor's (Mod+Alt+Shift+Enter, ADR 0155). */
    onOpenBelow?: (concept: string) => void
    /**
     * Subscribe to graph-index updates; returns an unsubscribe. Without this the
     * missing/exists styling is only as fresh as the last EDIT: an editor mounted while
     * the index was still building kept every link dashed-as-missing until the user
     * happened to type in it (live, 2026-07-29).
     */
    onIndexUpdated?: (listener: (update: WikilinkIndexUpdate) => void) => () => void
    /**
     * An editing episode in a link ended having changed concepts (ADR 0065, amended 2026-10-03):
     * the renames it proposes, outermost first, each what a link named before and names now.
     */
    onLinksEdited?: (edits: readonly WikilinkEdit[]) => void
    /** A right-click or long-press on a link, with the pointer position for the menu. */
    onContextMenu?: (concept: string, x: number, y: number) => void
}

/**
 * Whether one of the user's own transactions may open an editing episode: typing, deleting,
 * pasting, dragging, undoing, as CodeMirror marks them.
 *
 * A wrap or an unwrap (wrap-selection.ts, ADR 0077) writes its markers around the selection and
 * leaves the selected text as it was, so a link INSIDE the selection is not being edited: `[[A]]
 * [[B]]` wrapped in `[` reads to the bracket matcher as a link named `[A` until the second press
 * balances it, and that proposed renaming A (live, 2026-09-18). But a wrap made inside one link's
 * text does change that link: `[[Physics Two]]` with "Two" wrapped in `[` twice is
 * `[[Physics [[Two]]]]`, a new name for Physics Two (live, 2026-10-03). So a wrap or an unwrap
 * opens an episode only when one link holds every change it makes between its brackets.
 */
export function opensWikilinkEpisode(tr: Transaction): boolean {
    // A replace from the find box asked its rename question before it wrote (ADR 0153 §6).
    if (!isOwnEditing(tr) || isFindReplace(tr)) return false
    if (!tr.isUserEvent('input.wrap') && !tr.isUserEvent('input.unwrap')) return true
    const ranges: { from: number; to: number }[] = []
    tr.changes.iterChangedRanges((fromA, toA) => ranges.push({ from: fromA, to: toA }))
    if (ranges.length === 0) return false
    const first = ranges[0].from
    const last = ranges[ranges.length - 1].to
    return linksOnLineAt(tr.startState, first, last).some((link) =>
        ranges.every((range) => link.from + 2 <= range.from && range.to <= link.to - 2),
    )
}

/**
 * The balanced wikilinks on the line holding `from`, at absolute offsets (`to` just past the
 * last `]`). Links never span lines; a link inside code or inside the frontmatter block is not a
 * reference and is left out.
 */
export function linksOnLineAt(state: EditorState, from: number, to: number): LinkAt[] {
    const analysis = analysisFor(state)
    if (from <= analysis.frontmatterEnd) return []
    const line = state.doc.lineAt(from)
    if (to > line.to) return []
    const links: LinkAt[] = []
    for (const link of parseWikilinks(line.text)) {
        const start = line.from + link.start
        const end = line.from + link.end + 1
        if (isInCode(analysis.codeRanges, start, end - 1)) continue
        links.push({ concept: link.concept, from: start, to: end })
    }
    return links
}

/** Feeds the episode tracker from editor updates and reports an ended edit (ADR 0065). */
function episodePlugin(options: WikilinkAugmentationOptions): Extension {
    return ViewPlugin.fromClass(
        class {
            private readonly episode = new WikilinkEpisode()

            update(update: ViewUpdate): void {
                const localChanges: { from: number; to: number }[] = []
                for (const tr of update.transactions) {
                    // Only this user's own editing counts: a write-back from the workspace
                    // (EXTERNAL) and another member's edit arriving through the collaborative
                    // binding carry no user event, and neither may open an episode.
                    if (!tr.docChanged || tr.annotation(EXTERNAL) || !opensWikilinkEpisode(tr)) continue
                    tr.changes.iterChangedRanges((fromA, toA) => localChanges.push({ from: fromA, to: toA }))
                }
                if (!this.episode.open && localChanges.length === 0) return
                const edits = this.episode.update({
                    localChanges,
                    // The episode opens on the outermost link the first change is an edit of, and
                    // pairs every link that was inside it with what holds its range afterwards
                    // (wikilink-episode.ts); both read the line's links, before and after.
                    linksBefore: (from, to) => linksOnLineAt(update.startState, from, to),
                    linksAfter: (from, to) => linksOnLineAt(update.state, from, to),
                    mapPos: (pos, assoc) => update.changes.mapPos(pos, assoc),
                    caret: update.state.selection.main.head,
                    // In a table's cell the keyboard is in the cell's editor, and the links are still this document's.
                    focused: editorHasKeyboard(update.view),
                })
                // After the update cycle, so the View's own listener has already forwarded the
                // text to the store the workspace will read.
                if (edits.length > 0) queueMicrotask(() => options.onLinksEdited?.(edits))
            }

            destroy(): void {
                // The view is gone and its links with it: nothing pairs, so nothing is proposed.
                this.episode.close(() => [])
            }
        },
    )
}

/**
 * The concept of the link at the caret, for the keys that act on one: the innermost link holding
 * the caret, anywhere from just before its `[[` to just after its `]]`. Null for a range selection
 * or a caret outside every link. Links in code and in the frontmatter block are not links here
 * either: the shared analysis leaves them out.
 */
export function wikilinkAtCaret(state: EditorState): string | null {
    const { main } = state.selection
    if (!main.empty) return null
    const head = main.head
    const segments = analysisFor(state).wikilinks
    // The segment the caret is in; failing that, the one it sits just after.
    const segment =
        segments.find((candidate) => candidate.start <= head && head < candidate.end) ??
        segments.find((candidate) => candidate.end === head)
    return segment?.wikilink.concept ?? null
}

/**
 * Alt+Enter: open the link at the caret with `open`, as a click on it does; Mod+Alt+Enter, in
 * the Pane to the right, and Mod+Alt+Shift+Enter, in the Pane below. Not handled outside a link,
 * so the keys under it keep their meaning.
 */
function followLinkAtCaret(open: ((concept: string) => void) | undefined): Command {
    return ({ state }) => {
        const concept = wikilinkAtCaret(state)
        if (!concept || !open) return false
        open(concept)
        return true
    }
}

/**
 * Shift+F10 and the ContextMenu key: the link's Context Menu at the caret, as a right-click on the
 * link raises it. The menu takes focus, so the browser's own menu a Menu key raises on release
 * lands on it and is refused there (ContextMenu.svelte).
 */
function linkMenuAtCaret(options: WikilinkAugmentationOptions): Command {
    return (view) => {
        const concept = wikilinkAtCaret(view.state)
        if (!concept || !options.onContextMenu) return false
        const coords = view.coordsAtPos(view.state.selection.main.head)
        if (!coords) return false
        options.onContextMenu(concept, coords.left, coords.bottom)
        return true
    }
}

const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP_PX = 10

/**
 * Right-click, and a touch long-press, on a link raise its Context Menu (ADR 0065). Editor-level
 * handlers rather than per-element ones, as for asset links: a mark decoration has no element
 * this augmentation owns across rebuilds. The click a long-press generates is swallowed so the
 * link does not also open under the menu.
 */
function contextMenuHandlers(options: WikilinkAugmentationOptions): Extension {
    let timer: ReturnType<typeof setTimeout> | undefined
    let start: { x: number; y: number } | null = null
    /** A touch press raised the menu: the mousedown and click its release generates are swallowed. */
    let fired = false
    /** The press under way is a finger's. A mouse's right-click is followed by no click to swallow. */
    let touch = false
    const clear = () => {
        if (timer) clearTimeout(timer)
        timer = undefined
        start = null
    }
    const conceptAt = (event: Event): string | null =>
        (event.target as HTMLElement | null)?.closest?.(WIKILINK_TARGET)?.getAttribute('data-concept') ?? null

    return EditorView.domEventHandlers({
        contextmenu(event) {
            const concept = conceptAt(event)
            if (!concept || !options.onContextMenu) return false
            event.preventDefault()
            // A platform that raises contextmenu for a touch hold (Android) gets one menu, not
            // one from here and one from the timer; the click that follows is swallowed too. A
            // mouse's right-click has no click to follow, so it must not arm the swallow: the
            // next plain click on a link would be eaten, and only the one after would open it.
            clear()
            if (touch) fired = true
            options.onContextMenu(concept, event.clientX, event.clientY)
            return true
        },
        pointerdown(event) {
            // A new press is a new gesture: nothing of the last one is left to swallow.
            fired = false
            touch = event.pointerType === 'touch'
            if (!touch || !options.onContextMenu) return false
            const concept = conceptAt(event)
            if (!concept) return false
            start = { x: event.clientX, y: event.clientY }
            const { clientX, clientY } = event
            timer = setTimeout(() => {
                fired = true
                clear()
                options.onContextMenu?.(concept, clientX, clientY)
            }, LONG_PRESS_MS)
            return false
        },
        pointermove(event) {
            // A drag is a selection or a scroll, not a press.
            if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_SLOP_PX) clear()
            return false
        },
        pointerup() {
            clear()
            return false
        },
        pointercancel() {
            clear()
            return false
        },
        click(event) {
            if (!fired) return false
            fired = false
            event.preventDefault()
            return true
        },
        mousedown(event) {
            // The mousedown a fired long-press generates must not open the link either.
            if (!fired) return false
            event.preventDefault()
            return true
        },
    })
}

/**
 * Carried by the transaction the plugin dispatches when the index says a concept this document
 * links to changed: a page created or removed. Exported for widgets that draw links themselves (a
 * table's cells), which have to redraw their missing-link styling on it too.
 */
export const refreshWikilinks = StateEffect.define<null>()
let decorationBuildCount = 0

/** Content-free counters used by the performance harness and regression tests. */
export function wikilinkDecorationDiagnostics(): { builds: number } {
    return { builds: decorationBuildCount }
}

export function resetWikilinkDecorationDiagnostics(): void {
    decorationBuildCount = 0
}

/**
 * The decorations of one piece of a link: the mark over its text, and after the piece that holds
 * the link's closing brackets, the indicators of the page the link opens, when it has any. A link with
 * another written inside it is drawn in pieces, and the widget follows the last, so each link has
 * its indicators once and a link inside another has them after its own brackets.
 */
function decorationsFor(
    segment: EditorAnalysis['wikilinks'][number],
    options: WikilinkAugmentationOptions,
    hiddenEnds: ReadonlySet<number>,
): Range<Decoration>[] {
    const concept = segment.wikilink.concept
    const missing = options.isMissing?.(concept) ?? false
    const ranges = [
        Decoration.mark({
            class: missing ? 'cm-wikilink cm-wikilink--missing' : 'cm-wikilink',
            attributes: { 'data-augmentation': 'wikilink', 'data-concept': concept },
        }).range(segment.start, segment.end),
    ]
    // `wikilink.end` is the last bracket itself, so the piece that ends one past it closes the link.
    if (segment.end !== segment.wikilink.end + 1 || hiddenEnds.has(segment.end)) return ranges
    const indicators = options.indicators?.(concept)
    // Before the caret at the link's end (`side: -1`), so the caret is drawn where typed text goes:
    // after the indicators, which stay with their link.
    if (indicators && hasIndicators(indicators)) ranges.push(Decoration.widget({ widget: new WikilinkIndicatorsWidget(concept, indicators), side: -1 }).range(segment.end))
    return ranges
}

/**
 * The offsets where text hidden from its end backwards stops: the end of each fold, and of each
 * table a bullet holds, whose text the grid stands in for (base-renderer.ts). A widget standing at
 * such an offset is not hidden with the text before it, so a link that ends there is given none,
 * or its indicators would be drawn beside a folded bullet or after a grid, naming a link nobody can see.
 * A bullet's table shown as text loses the indicators of a link at its very end; its grid's cell has them.
 */
function hiddenTextEnds(state: EditorState): Set<number> {
    const ends = new Set<number>()
    foldedRanges(state).between(0, state.doc.length, (_from, to) => {
        ends.add(to)
    })
    for (const table of analysisFor(state).tables) {
        if (table.headerStart > 0) ends.add(state.doc.line(table.endLine + 1).to)
    }
    return ends
}

/**
 * Whether the folds differ between two states. An edit maps the folds to a set of its own whatever
 * it holds, so across one only the count is compared: a fold the edit itself made or opened.
 */
function foldsChanged(before: EditorState, after: EditorState, docChanged: boolean): boolean {
    const [was, now] = [foldedRanges(before), foldedRanges(after)]
    return docChanged ? was.size !== now.size : was !== now
}

/**
 * Every link's decorations, built from nothing, with the keys of the concepts linked to. Exported
 * for the tests, which read what is drawn without a view.
 */
export function buildWikilinkDecorations(
    state: EditorState,
    options: WikilinkAugmentationOptions,
): { decorations: DecorationSet; referencedKeys: Set<string> } {
    const analysis = analysisFor(state)
    const hiddenEnds = hiddenTextEnds(state)
    decorationBuildCount += 1
    const builder = new RangeSetBuilder<Decoration>()
    const referencedKeys = new Set<string>()
    // The shared analysis owns parsing and code suppression. This full decoration build
    // runs on mount and structural fallback edits; ordinary line edits use the mapped
    // patch path in nextWikilinkDecorations(). Pieces come in document order and a widget
    // sorts ahead of a mark that starts where it stands, so the builder takes them as they come.
    for (const seg of analysis.wikilinks) {
        referencedKeys.add(conceptKey(seg.wikilink.concept))
        for (const range of decorationsFor(seg, options, hiddenEnds)) builder.add(range.from, range.to, range.value)
    }
    return { decorations: builder.finish(), referencedKeys }
}

/**
 * The decorations after a change to the text. An edit the analysis kept to one line
 * (`analysis.incremental`) takes that line's decorations out, moves the rest with the text and
 * draws the line's links again; any other is a build from nothing. A link's indicators stand at its
 * end, which is never past the end of its line, so the line's range holds every one of them.
 *
 * `edits` is how many transactions changed the text to give `changes`. The analysis describes
 * the last alone, so more than one is a build from nothing.
 */
export function nextWikilinkDecorations(
    current: DecorationSet,
    changes: ChangeDesc,
    state: EditorState,
    options: WikilinkAugmentationOptions,
    edits = 1,
): DecorationSet {
    // Nothing moved. The analysis still describes the last edit, which was drawn when it happened.
    if (changes.empty) return current
    const analysis = analysisFor(state)
    const change = analysis.incremental
    if (!change || edits !== 1) return buildWikilinkDecorations(state, options).decorations
    const hiddenEnds = hiddenTextEnds(state)
    const withoutOldLine = current.update({
        filterFrom: change.oldFrom,
        filterTo: change.oldTo,
        filter: () => false,
    })
    const additions = analysis.wikilinks
        .filter((segment) => segment.start >= change.newFrom && segment.end <= change.newTo)
        .flatMap((segment) => decorationsFor(segment, options, hiddenEnds))
    return withoutOldLine.map(changes).update({ add: additions, sort: true })
}

function referencedKeyCounts(analysis: EditorAnalysis): Map<string, number> {
    const counts = new Map<string, number>()
    for (const segment of analysis.wikilinks) {
        const key = conceptKey(segment.wikilink.concept)
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
}

/**
 * Bring the count of links to each concept up to date after an edit kept to one line: the links
 * the line held before come off, and the ones it holds now go on.
 */
function recountEditedLine(
    counts: Map<string, number>,
    previous: EditorAnalysis,
    analysis: EditorAnalysis,
    change: NonNullable<EditorAnalysis['incremental']>,
): void {
    for (const segment of previous.wikilinks) {
        if (segment.start < change.oldFrom || segment.end > change.oldTo) continue
        const key = conceptKey(segment.wikilink.concept)
        const next = (counts.get(key) ?? 1) - 1
        if (next > 0) counts.set(key, next)
        else counts.delete(key)
    }
    for (const segment of analysis.wikilinks) {
        if (segment.start < change.newFrom || segment.end > change.newTo) continue
        const key = conceptKey(segment.wikilink.concept)
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
}

export function wikilinkAugmentation(options: WikilinkAugmentationOptions = {}): Extension {
    const plugin = ViewPlugin.fromClass(
        class {
            decorations: DecorationSet
            private unsubscribe?: () => void
            private unsubscribeIndicators?: () => void
            private destroyed = false
            private referencedKeys = new Set<string>()
            private referencedKeyCounts: Map<string, number>
            constructor(view: EditorView) {
                const built = buildWikilinkDecorations(view.state, options)
                this.decorations = built.decorations
                this.referencedKeys = built.referencedKeys
                this.referencedKeyCounts = referencedKeyCounts(analysisFor(view.state))
                // Deferred: the index can fire mid-update, and CM forbids re-entrant
                // dispatches. The effect makes update() rebuild the decorations.
                const refresh = () =>
                    queueMicrotask(() => {
                        if (!this.destroyed) view.dispatch({ effects: refreshWikilinks.of(null) })
                    })
                this.unsubscribe = options.onIndexUpdated?.((change) => {
                    if (
                        !change.full &&
                        ![...change.changedConceptKeys].some((key) => this.referencedKeys.has(key))
                    ) {
                        return
                    }
                    refresh()
                })
                // A favourite added or removed: rare, and a link may reach the page by an alias, so
                // every link is drawn again and not only the ones naming the favourite.
                this.unsubscribeIndicators = options.onIndicatorsChanged?.(refresh)
            }
            update(update: ViewUpdate) {
                // A fold made or opened hides or shows the link at its end, and with it the link's indicators.
                const refreshed =
                    update.transactions.some((tr) => tr.effects.some((e) => e.is(refreshWikilinks))) ||
                    foldsChanged(update.startState, update.state, update.docChanged)
                const analysis = analysisFor(update.state)
                const edits = update.transactions.filter((tr) => tr.docChanged).length
                if (update.docChanged && !refreshed && analysis.incremental && edits === 1) {
                    const previous = update.startState.field(editorAnalysisField)
                    this.decorations = nextWikilinkDecorations(this.decorations, update.changes, update.state, options, edits)
                    recountEditedLine(this.referencedKeyCounts, previous, analysis, analysis.incremental)
                    this.referencedKeys = new Set(this.referencedKeyCounts.keys())
                } else if (update.docChanged || refreshed) {
                    const built = buildWikilinkDecorations(update.state, options)
                    this.decorations = built.decorations
                    this.referencedKeys = built.referencedKeys
                    this.referencedKeyCounts = referencedKeyCounts(analysis)
                }
            }
            destroy() {
                this.destroyed = true
                this.unsubscribe?.()
                this.unsubscribeIndicators?.()
            }
        },
        { decorations: (v) => v.decorations },
    )

    // A plain click on a link opens it — the one gesture that works on touch, where there is
    // no modifier to hold. Holding the mod key (Ctrl on Win/Linux, ⌘ on macOS) suppresses that,
    // leaving the click to place the caret (and to start a drag-selection) inside the link text,
    // which is how a link is retyped on a desktop; on touch the caret goes outside the link and
    // moves in. Taken on `mousedown` so the caret never moves first, and so the handler still
    // sees its own element: a click-bound handler can lose it to the decoration rebuild that the
    // caret landing on the line triggers.
    const clickHandler = EditorView.domEventHandlers({
        mousedown(event) {
            if (event.metaKey || event.ctrlKey || event.button !== 0) return false
            // The link's text or its indicators: both name the concept.
            const el = (event.target as HTMLElement | null)?.closest(WIKILINK_TARGET)
            const concept = el?.getAttribute('data-concept')
            if (!concept) return false
            event.preventDefault()
            options.onOpen?.(concept)
            return true
        },
    })

    const theme = EditorView.baseTheme({
        '.cm-wikilink': { color: 'var(--gk-accent, #007ACC)', textDecoration: 'underline' },
        // Missing target: link colour like any other wikilink, distinguished only by a
        // dashed underline, so it reads as "not yet a page" rather than an error/warning.
        '.cm-wikilink--missing': {
            textDecorationLine: 'underline',
            textDecorationStyle: 'dashed',
        },
    })
    const keys = keymap.of([
        { key: 'Alt-Enter', run: followLinkAtCaret(options.onOpen) },
        { key: 'Mod-Alt-Enter', run: followLinkAtCaret(options.onOpenToTheRight) },
        { key: 'Mod-Alt-Shift-Enter', run: followLinkAtCaret(options.onOpenBelow) },
        { key: 'Shift-F10', run: linkMenuAtCaret(options) },
        { key: 'ContextMenu', run: linkMenuAtCaret(options) },
    ])

    // The context-menu handlers precede the click handler so a fired long-press swallows the
    // mousedown before it can open the link.
    return [plugin, contextMenuHandlers(options), clickHandler, keys, episodePlugin(options), theme, wikilinkIndicatorsTheme]
}
