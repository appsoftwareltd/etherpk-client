/**
 * Augmentation: the buttons extensions draw after links to a concept (`surface/link-actions.ts`),
 * such as Flashcards' Review button after `[[Flashcard]]`. They are drawn with the cluster the
 * buttons after an [[Asset Reference]] use (`inline-actions.ts`): after the link, quiet until the
 * pointer is near, always shown on touch, where each takes a finger's 44px.
 *
 * - **Which links.** A link outside code, inline math and the frontmatter, not inside another link,
 *   that opens the page a registered concept's link opens (the concept itself, or an alias of its
 *   page), and that a person can see: not in a fold, and not in a table a bullet holds, whose grid
 *   stands in for its text (`hidden-text.ts`). Nothing is drawn, and no extension is asked, in a
 *   [[Protected Document]]: an extension never learns of one.
 * - **What is asked.** Each registration answers for each such link on screen, with the document,
 *   the link's line in the body (frontmatter left out, as the index counts), the concept as written
 *   and the line's text. The registrations are asked again when one says its answers changed, when
 *   one comes or goes, and when the index updates a name that reaches a registered page or a link
 *   that has buttons (an alias added or taken away, say). Refreshes within one task are drawn once,
 *   and an editor with no such link on screen and nothing drawn is not redrawn at all.
 * - **Line-local.** Only the links of the visible ranges are read, found by a binary search of the
 *   analysis's sorted segments, and a link is matched by one lookup in the index, never a walk of
 *   its concepts. An edit the analysis kept to one line asks about that line's links alone and
 *   moves the other buttons with the text, as the wikilink decorations do: typing costs the line,
 *   whatever is on screen ([[Document Editor]], "Keep ordinary edit work line-local").
 * - **A press** resolves the link from where the button is now (`posAtDOM`), never from a position
 *   kept when it was drawn: CodeMirror reuses a widget's DOM across edits. The registration is asked
 *   again there, and the button runs only when the registration still answers with it in the same
 *   place of the row. `addChildBullet`, which the extension may call later, resolves the link again
 *   then, and refuses when its line has changed. A button that fails, at once or later, is told to
 *   the person in a notice and to the console with its extension's name.
 * - **From the keyboard**, the same buttons are rows of the link's Context Menu
 *   (`linkMenuActions`), since Tab indents in the editor and never reaches them. A registration
 *   about the whole line (`forLine`) has them on the line's menu too (`lineMenuActions`), raised by
 *   a right-click anywhere on its words or on another link in it, as a task's rows are.
 *
 * A hand-written ViewPlugin, not a base-renderer spec: it hides no syntax and reveals nothing, and
 * only adds a widget after a link, as the asset link's cluster does.
 */
import { isolateHistory } from '@codemirror/commands'
import { type ChangeDesc, type EditorState, type Extension, Facet, type Range, StateEffect, type TransactionSpec } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view'

import type { IndexUpdate, LinkActionEditor, LinkActionTarget } from '@appsoftwareltd/etherpk-extension-api'

import type { WikilinkMenuAction } from '#lib/surface/context-menu.js'
import type { ContributionRegistry } from '#lib/surface/contribution-registry.js'
import { type ClientLinkAction, type ClientLinkActions, hearLinkActions, LINK_ACTIONS_KIND, linkActionsAt, listLinkActions } from '#lib/surface/link-actions.js'

import { conceptKey } from '#lib/storage/fs/identity.js'

import type { FencedBlockRange } from '../../fenced-code'
import { firstChildIndentation, firstChildSpot, isBulletLine, parentIndex } from '../../outliner'
import { analysisFor, bodyStartsAfter } from '../analysis/editor-analysis'
import { blockInsertableAfter, changeKeepsOutline } from '../block-insert'
import { bodyWritable, LOCKED_BODY_MESSAGE } from '../body-writable'
import { editorDocument } from '../editor-document'
import { foldsChanged, hiddenBefore } from './hidden-text'
import { actionClusterTheme, buildActionCluster, relabelActionCluster } from './inline-actions'
import { scanInlineMath } from './math-inline-core'
import { isProtectedDocumentFacet } from './protected-document'

export interface LinkActionsOptions {
    /** The open graph's registrations, or null with no graph open. */
    registry: () => ContributionRegistry | null
    /**
     * The key of the page a link to `concept` opens: its own, or its page's when it is an alias
     * (`concept-keys.ts`). One lookup, asked for every link on screen.
     */
    pageOf: (concept: string) => string
    /** Hear the index update, when an alias may have come or gone. Returns the way to stop. */
    onIndexUpdated?: (listener: (update: Pick<IndexUpdate, 'full' | 'changedConceptKeys'>) => void) => () => void
    /** Tell the person what a button could not do, in the Client's notice: `error` for a fault, `info` for a press that changed nothing. */
    notify: (text: string, tone: 'info' | 'error') => void
}

/** The line a button was pressed on is not the line there now. */
export const LINE_CHANGED_NOTICE = 'The line changed before the new block could be added, so nothing was written. Press the button on the line again.'

/** The line a menu row was opened on is not the line there now. */
export const MENU_LINE_CHANGED_NOTICE = 'That line changed or moved while the menu was open, so nothing was done. Open the menu again.'

/** A bullet under the line would not be its child, or would move the lines after it. */
export const OUTLINE_NOTICE = 'A block could not be added under this line without rearranging the lines that follow, so nothing was written. Add the block yourself.'

/** The editor takes no edit, so no bullet went in. */
export const READ_ONLY_NOTICE = 'This document cannot be edited, so no block was added.'

/**
 * What the person is told when a button's own code fails. A label says what the button does and
 * may go on to say more ("Preview this Flashcard: due tomorrow"): the notice names it by its
 * opening words.
 */
export function linkActionFailedNotice(label: string): string {
    const name = /^[^.:]*/.exec(label)![0].trim()
    return `"${name}" could not run. Try again in a moment.`
}

/** The options of the augmentation an editor carries, for its widgets and the link's menu. Null in an editor without it. */
const linkActionsConfig = Facet.define<LinkActionsOptions, LinkActionsOptions | null>({ combine: (values) => values[0] ?? null })

/** Asks the plugin to ask every registration again. */
const refreshLinkActions = StateEffect.define<null>()

/** One button of a link, with the registration that answered it. */
export interface PlacedLinkAction {
    action: ClientLinkAction
    registration: ClientLinkActions
}

/** One link with buttons: where they go, where the link is, and what they are. */
export interface PlacedLinkActions {
    /** Just past the link's `]]`. */
    pos: number
    target: LinkActionTarget
    /** Each registration's buttons, in the order the registrations were added. */
    actions: readonly PlacedLinkAction[]
}

/** A link as the analysis reads it: from its first `[` to its last `]`, and the concept it names. */
interface Link {
    start: number
    end: number
    concept: string
}

/** The analysis's wikilink segments: sorted by start, never overlapping. */
type Segments = ReturnType<typeof analysisFor>['wikilinks']

interface Span {
    from: number
    to: number
}

/** The index of the first segment that ends at or after `pos`: the segments are sorted and do not overlap. */
function firstSegmentFrom(segments: Segments, pos: number): number {
    let low = 0
    let high = segments.length
    while (low < high) {
        const middle = (low + high) >> 1
        if (segments[middle].end < pos) low = middle + 1
        else high = middle
    }
    return low
}

/** Each link with a segment in `[from, to]`, once: a link with another inside it comes as several segments. */
function linksBetween(segments: Segments, from: number, to: number): Link[] {
    const links = new Map<number, Link>()
    for (let i = firstSegmentFrom(segments, from); i < segments.length && segments[i].start <= to; i++) links.set(segments[i].wikilink.start, segments[i].wikilink)
    return [...links.values()]
}

/** Whether another link of the link's own line holds it: a link never spans lines, so nor does nesting. */
function insideAnother(state: EditorState, segments: Segments, link: Link): boolean {
    const line = state.doc.lineAt(link.start)
    return linksBetween(segments, line.from, line.to).some((outer) => outer.start !== link.start && outer.start <= link.start && outer.end >= link.end)
}

/** Whether the link is inside `$…$` on its line: TeX, which is drawn as math and is no link a button follows. */
function insideMath(state: EditorState, link: Link): boolean {
    const line = state.doc.lineAt(link.start)
    if (!line.text.includes('$')) return false
    const [start, end] = [link.start - line.from, link.end - line.from]
    return scanInlineMath(line.text).some((span) => span.from < start && end < span.to)
}

/** The registrations for the page each one's concept opens, in the order they were added. */
function registrationsByPage(registrations: readonly ClientLinkActions[], pageOf: (concept: string) => string): Map<string, ClientLinkActions[]> {
    const byPage = new Map<string, ClientLinkActions[]>()
    for (const registration of registrations) {
        const page = pageOf(registration.concept)
        byPage.set(page, [...(byPage.get(page) ?? []), registration])
    }
    return byPage
}

/** A link a registration is drawn for, with the registrations for its page. */
interface RegisteredLink {
    link: Link
    registrations: ClientLinkActions[]
}

/**
 * The links in `ranges` a registration is drawn for, once each, with those registrations: outside
 * math, inside no other link, and hidden by no fold or table grid. Nothing in an editor that shows
 * no document of the graph, or in a [[Protected Document]]. Nesting, math and hiding are read only
 * for a link a registration names, and no registration is asked anything here.
 */
function registeredLinks(state: EditorState, registrations: readonly ClientLinkActions[], pageOf: (concept: string) => string, ranges: readonly Span[]): RegisteredLink[] {
    if (!state.facet(editorDocument) || registrations.length === 0 || state.facet(isProtectedDocumentFacet)()) return []
    const byPage = registrationsByPage(registrations, pageOf)
    const segments = analysisFor(state).wikilinks
    const seen = new Set<number>()
    const found: RegisteredLink[] = []
    for (const range of ranges) {
        for (const link of linksBetween(segments, range.from, range.to)) {
            if (seen.has(link.end)) continue
            const matching = byPage.get(pageOf(link.concept))
            if (!matching) continue
            seen.add(link.end)
            if (followedByButtons(state, segments, link)) found.push({ link, registrations: matching })
        }
    }
    return found
}

/** Whether a link is one buttons can follow: a link of its own, outside math, that a person can see. */
function followedByButtons(state: EditorState, segments: Segments, link: Link): boolean {
    return !insideAnother(state, segments, link) && !insideMath(state, link) && !hiddenBefore(state, link.end + 1)
}

/**
 * The links in `ranges` that open a registered concept's page, inside no other link and hidden by
 * nothing, with the buttons each registration answers, in order. Pure over the state: what the
 * plugin draws, and what its tests read.
 */
export function placeLinkActions(
    state: EditorState,
    registrations: readonly ClientLinkActions[],
    pageOf: (concept: string) => string,
    ranges: readonly Span[] = [{ from: 0, to: state.doc.length }],
): PlacedLinkActions[] {
    const found = registeredLinks(state, registrations, pageOf, ranges)
    if (found.length === 0) return []
    const shown = state.facet(editorDocument)!
    const bodyStart = bodyStartsAfter(state)
    const placed: PlacedLinkActions[] = []
    for (const { link, registrations: matching } of found) {
        const pos = link.end + 1
        const line = state.doc.lineAt(pos)
        const target: LinkActionTarget = { document: shown.concept, line: line.number - 1 - bodyStart, concept: link.concept, text: line.text, ...(shown.panelId !== undefined ? { panelId: shown.panelId } : {}) }
        const actions = matching.flatMap((registration) => linkActionsAt(registration, target).map((action) => ({ action, registration })))
        if (actions.length > 0) placed.push({ pos, target, actions })
    }
    return placed
}

/** The buttons of the link that ends just before `pos` now, each registration asked again, or null when it has none. */
function placedAt(state: EditorState, options: LinkActionsOptions, pos: number): PlacedLinkActions | null {
    const registry = options.registry()
    if (!registry) return null
    return placeLinkActions(state, listLinkActions(registry), options.pageOf, [{ from: pos, to: pos }]).find((placed) => placed.pos === pos) ?? null
}

/**
 * The button of `placed` a press on the `index`th button of a drawn row is for, by its id. The row
 * was drawn from an earlier answer, so the button counts only where the answer still has that id in
 * that place: two registrations may each answer a button under one id, and each press is for the
 * registration whose button it was. Where the row has since changed shape, the press is for the
 * one button with that id, or for none.
 */
export function pressedAction(placed: PlacedLinkActions, id: string, index: number): PlacedLinkAction | null {
    const here = placed.actions[index]
    if (here?.action.id === id) return here
    const named = placed.actions.filter((one) => one.action.id === id)
    return named.length === 1 ? named[0] : null
}

/** Whether the link `now` is still on the line `pressed` was on: the same words in the same document. */
export function onPressedLine(pressed: PlacedLinkActions, now: PlacedLinkActions | null): now is PlacedLinkActions {
    return now !== null && now.target.document === pressed.target.document && now.target.text === pressed.target.text
}

/** Why no bullet can go under a line: nothing in the editor can be written, the line is gone, it is no bullet, or the bullet would not sit under it. */
export type ChildBulletRefusal = 'read-only' | 'no-line' | 'not-a-bullet' | 'outline'

type ChildBulletChange = TransactionSpec & { changes: { from: number; to: number; insert: string }; selection: { anchor: number } }

/**
 * Where an empty bullet goes under the bullet on body line `line`, or why none can: see
 * {@link childBulletChange}.
 */
export function planChildBullet(state: EditorState, line: number): { change: ChildBulletChange } | { refused: ChildBulletRefusal } {
    if (!bodyWritable(state)) return { refused: 'read-only' }
    const number = line + 1 + bodyStartsAfter(state)
    if (line < 0 || number > state.doc.lines) return { refused: 'no-line' }
    const owner = state.doc.line(number)
    if (!isBulletLine(owner.text)) return { refused: 'not-a-bullet' }
    const analysis = analysisFor(state)
    // The outliner reads the lines and never changes them.
    const lines = analysis.lines as string[]
    const blocks = analysis.fencedBlocks as FencedBlockRange[]
    const spot = firstChildSpot(lines, number - 1, blocks)
    const after = state.doc.line(spot.after + 1)
    if (!blockInsertableAfter(state, after.from)) return { refused: 'outline' }
    // Indented as the bullet's children are, tabs included (`firstChildIndentation`).
    const bullet = `${firstChildIndentation(lines, number - 1, blocks)}- `
    const change = { from: after.to, to: after.to, insert: `\n${bullet}` }
    if (!changeKeepsOutline(state, change)) return { refused: 'outline' }
    // The new line must read as this bullet's own child. Text of the bullet indented short of its
    // content column ends the bullet's branch as the outline reads it, and a bullet put in after
    // that text would be a child of nothing.
    const now = [...lines.slice(0, spot.after + 1), bullet, ...lines.slice(spot.after + 1)]
    if (parentIndex(now, spot.after + 1) !== number - 1) return { refused: 'outline' }
    return { change: { changes: change, selection: { anchor: change.from + change.insert.length }, userEvent: 'input.complete', annotations: isolateHistory.of('full') } }
}

/**
 * The transaction that puts an empty bullet under the bullet on body line `line`, as its first child
 * (indented as its children are where it has children), with the caret in it, as an undo step of its
 * own: typing the answer straight after is another, as after a block put in at the caret. Null where
 * nothing can go in: not a bullet, a body that cannot be written, a line that is no longer there, or
 * a change that would rearrange the outline around it (the rule a block an extension puts in
 * follows) or leave the new bullet under no bullet at all.
 */
export function childBulletChange(state: EditorState, line: number): ChildBulletChange | null {
    const plan = planChildBullet(state, line)
    return 'change' in plan ? plan.change : null
}

/**
 * Put the empty child bullet in and give the editor the keyboard. False where nothing went in, a
 * filter of the editor's dropping the change included. The person is told here when the editor
 * takes no edit, the line has gone or the outline would be rearranged: the extension that asked
 * hears only false, and says for itself what to do about a line that is no bullet.
 */
export function addChildBullet(view: EditorView, line: number, notify: LinkActionsOptions['notify']): boolean {
    const plan = planChildBullet(view.state, line)
    if ('refused' in plan) {
        if (plan.refused === 'read-only') notify(view.state.facet(isProtectedDocumentFacet)() ? LOCKED_BODY_MESSAGE : READ_ONLY_NOTICE, 'info')
        if (plan.refused === 'no-line') notify(LINE_CHANGED_NOTICE, 'info')
        if (plan.refused === 'outline') notify(OUTLINE_NOTICE, 'info')
        return false
    }
    const before = view.state.doc
    view.dispatch({ ...plan.change, scrollIntoView: true })
    if (view.state.doc === before) return false
    view.focus()
    return true
}

/**
 * Run a button of `pressed`, the link as it was when the button was pressed. `resolve` finds the
 * link again when the extension asks for a bullet, which may be after a dialog: the line must still
 * be the one pressed. A button that throws, or whose answer is a promise that rejects, is reported
 * to the console with its extension's name and to the person in a notice. False where it threw.
 */
function runLinkAction(view: EditorView, options: LinkActionsOptions, pressed: PlacedLinkActions, entry: PlacedLinkAction, resolve: () => PlacedLinkActions | null): boolean {
    const editor: LinkActionEditor = {
        addChildBullet: () => {
            // Asked for after the editor's tab was closed (a dialog stood between): there is no
            // document to write to and no line to speak of, so nothing is said.
            if (!view.dom.isConnected) return false
            const now = resolve()
            if (!onPressedLine(pressed, now)) {
                options.notify(LINE_CHANGED_NOTICE, 'info')
                return false
            }
            return addChildBullet(view, now.target.line, options.notify)
        },
    }
    const failed = (error: unknown) => {
        console.error(`[link-actions] ${entry.registration.extensionName}: "${entry.action.id}" failed`, error)
        options.notify(linkActionFailedNotice(entry.action.label), 'error')
    }
    try {
        // Typed as answering nothing, but an extension may hand back the promise of an async function.
        const answer: unknown = entry.action.run(pressed.target, editor)
        if (typeof (answer as { then?: unknown } | undefined)?.then === 'function') Promise.resolve(answer).catch(failed)
    } catch (error) {
        failed(error)
        return false
    }
    return true
}

/** The buttons the link before `wrap` has now, asked again, or null when there are none there. */
function linkActionsAtWidget(view: EditorView, wrap: HTMLElement): PlacedLinkActions | null {
    const options = view.state.facet(linkActionsConfig)
    if (!options || !wrap.isConnected) return null
    let pos: number
    try {
        pos = view.posAtDOM(wrap)
    } catch {
        return null
    }
    return placedAt(view.state, options, pos)
}

/** Run the button of `placed`, the link the row `wrap` follows now, that its `index`th button drawn with `id` is for. */
function runPressed(view: EditorView, wrap: HTMLElement, placed: PlacedLinkActions, id: string, index: number): boolean {
    const options = view.state.facet(linkActionsConfig)
    // The row counts the buttons it drew: an action offered only in the menu is not among them.
    const entry = pressedAction(drawnOf(placed), id, index)
    if (!options || !entry) return false
    return runLinkAction(view, options, placed, entry, () => linkActionsAtWidget(view, wrap))
}

/**
 * A press on the `index`th button of the row `wrap`, drawn with the id `id`: run the button the
 * link has there now. What the cluster does on a press, for the tests to press without a page.
 */
export function pressLinkAction(view: EditorView, wrap: HTMLElement, id: string, index: number): boolean {
    const placed = linkActionsAtWidget(view, wrap)
    return placed !== null && runPressed(view, wrap, placed, id, index)
}

/**
 * The link whose menu was raised at `near`, naming `concept`: the one holding that place, or
 * ending just before it, as the caret at a link's end is still at the link (`wikilinkAtCaret`).
 * Answers where its buttons stand, or null.
 */
function linkEndNear(state: EditorState, near: number, concept: string): number | null {
    const segments = analysisFor(state).wikilinks
    const key = conceptKey(concept)
    const at = firstSegmentFrom(segments, near)
    const around = [segments[at + 1], segments[at]].filter((segment) => segment !== undefined && segment.start <= near && near <= segment.end)
    const named = around.find((segment) => conceptKey(segment.wikilink.concept) === key)
    return named ? named.wikilink.end + 1 : null
}

/**
 * The buttons of the link at `near` naming `concept`, as rows for the link's Context Menu: the way
 * to them from the keyboard, since Tab indents in the editor. Each row runs what its button runs.
 * A pressed row looks for the link where it stood when the menu opened, and does nothing but say
 * so when the line there is not the one the menu was opened on: the line was changed, or lines
 * above it came or went, while the menu was open. None in an editor that draws no buttons.
 */
export function linkMenuActions(view: EditorView, near: number, concept: string): WikilinkMenuAction[] {
    const options = view.state.facet(linkActionsConfig)
    const pos = options ? linkEndNear(view.state, near, concept) : null
    const opened = options && pos !== null ? placedAt(view.state, options, pos) : null
    if (!options || pos === null || !opened) return []
    return menuRows(view, options, opened)
}

/**
 * The buttons of every link on 1-based `line` whose registration is about the whole line
 * (`forLine`, Flashcards'), as rows of the line's own menu: what a right-click anywhere on the
 * line's words offers, as a task's rows are offered there. `except` is the end of a link whose own
 * menu the rows are added to, whose buttons are its rows already. A row runs as the link's own row
 * does. None in an editor that draws no buttons.
 */
export function lineMenuActions(view: EditorView, line: number, except?: number): WikilinkMenuAction[] {
    const options = view.state.facet(linkActionsConfig)
    const registry = options?.registry()
    if (!options || !registry || line < 1 || line > view.state.doc.lines) return []
    const forLine = listLinkActions(registry).filter((registration) => registration.forLine === true)
    if (forLine.length === 0) return []
    const { from, to } = view.state.doc.line(line)
    return placeLinkActions(view.state, forLine, options.pageOf, [{ from, to }])
        .filter((placed) => placed.pos !== except && placed.pos >= from && placed.pos <= to)
        .flatMap((placed) => menuRows(view, options, placed, (registration) => registration.forLine === true))
}

/**
 * The rows of a link's menu raised at `near`: its own buttons (`linkMenuActions`), then those of the
 * other links on its line that are about the whole line (`lineMenuActions`), so a right-click on
 * another link in a Flashcard's Question still offers the Flashcard's rows.
 */
export function wikilinkMenuRows(view: EditorView, near: number, concept: string): WikilinkMenuAction[] {
    const options = view.state.facet(linkActionsConfig)
    if (!options) return []
    const own = linkEndNear(view.state, near, concept)
    return [...linkMenuActions(view, near, concept), ...lineMenuActions(view, view.state.doc.lineAt(near).number, own ?? undefined)]
}

/**
 * The rows for the buttons of `opened`, a link as its menu opened. Each row looks for the link where it
 * stood then, and does nothing but say so when the line there is not the one the menu was opened on:
 * the line was changed, or lines above it came or went, while the menu was open. `only` keeps the
 * registrations whose buttons are asked for, again when the row is pressed.
 */
function menuRows(view: EditorView, options: LinkActionsOptions, opened: PlacedLinkActions, only?: (registration: ClientLinkActions) => boolean): WikilinkMenuAction[] {
    const pos = opened.pos
    const kept = (placed: PlacedLinkActions | null): PlacedLinkActions | null => (placed && only ? { ...placed, actions: placed.actions.filter((one) => only(one.registration)) } : placed)
    const shown = kept(opened)!
    return shown.actions.map(({ action }, index) => ({
        id: action.id,
        icon: action.icon,
        label: action.label,
        run: () => {
            // The editor the menu was opened in has gone: its tab was closed under the menu.
            if (!view.dom.isConnected) return
            const now = kept(placedAt(view.state, options, pos))
            const entry = now && onPressedLine(shown, now) ? pressedAction(now, action.id, index) : null
            if (!now || !entry) return options.notify(MENU_LINE_CHANGED_NOTICE, 'info')
            // As a press on the button does: the editor takes the keyboard before the button runs.
            view.focus()
            runLinkAction(view, options, now, entry, () => placedAt(view.state, options, pos))
        },
    }))
}

/**
 * The buttons after one link. Equal when they draw the same buttons, so a redraw keeps the DOM.
 * Buttons that are the same ones with new words (a Preview's label counts down) are named again
 * where they stand, so the button under the pointer keeps its tooltip and the keyboard.
 */
export class LinkActionsWidget extends WidgetType {
    readonly signature: string

    constructor(readonly actions: readonly ClientLinkAction[]) {
        super()
        this.signature = actions.map((action) => `${action.id}\u0000${action.icon}\u0000${action.label}`).join('\u0001')
    }

    private inline() {
        return this.actions.map((action) => ({ command: action.id, icon: action.icon, label: action.label }))
    }

    eq(other: LinkActionsWidget): boolean {
        return other.signature === this.signature
    }

    toDOM(view: EditorView): HTMLElement {
        const wrap: HTMLElement = buildActionCluster<PlacedLinkActions>(view, {
            className: 'cm-link-actions',
            buttonClass: 'cm-link-action',
            actionAttr: 'data-link-action',
            name: '',
            actions: this.inline(),
            size: 16,
            // The link the buttons follow now, its registrations asked again, so a press acts on what is there.
            resolveTarget: () => linkActionsAtWidget(view, wrap),
            run: async (id, placed, index) => runPressed(view, wrap, placed, id, index),
        })
        wrap.dataset.testid = 'link-actions'
        return wrap
    }

    updateDOM(dom: HTMLElement): boolean {
        return relabelActionCluster(dom, this.inline())
    }

    ignoreEvent(): boolean {
        return true // the cluster's own listeners handle everything; keep CodeMirror out of it
    }
}

/**
 * The widget of one link's buttons, after the caret at the link's end (`side: 1`), as an asset's
 * and a file link's buttons are (Style Guide, Inline action buttons): a caret placed at the end of
 * the link is drawn between the link and its buttons. The link's indicators stand before the caret
 * (`wikilink.ts`, `side: -1`), so the buttons still come after them. Text typed there is drawn
 * after the buttons once the line is drawn again, which happens in the same update.
 */
function widgetOf(placed: PlacedLinkActions): Range<Decoration> {
    return Decoration.widget({ widget: new LinkActionsWidget(drawnOf(placed).actions.map((one) => one.action)), side: 1 }).range(placed.pos)
}

/** A link's buttons as its row draws them: every action but those offered only in its menu (`menuOnly`). */
function drawnOf(placed: PlacedLinkActions): PlacedLinkActions {
    return placed.actions.some((one) => one.action.menuOnly) ? { ...placed, actions: placed.actions.filter((one) => !one.action.menuOnly) } : placed
}

/** Whether a link has a button to draw, rather than only rows of its menu. */
const drawsButtons = (placed: PlacedLinkActions) => placed.actions.some((one) => !one.action.menuOnly)

/** What a build drew: the decorations, and the links they follow. */
export interface DrawnLinkActions {
    decorations: DecorationSet
    placed: PlacedLinkActions[]
}

/** The buttons of every link in `ranges`, built from nothing. Exported for the tests, which read what is drawn without a view. */
export function buildLinkActionDecorations(state: EditorState, registrations: readonly ClientLinkActions[], pageOf: (concept: string) => string, ranges: readonly Span[]): DrawnLinkActions {
    const placed = placeLinkActions(state, registrations, pageOf, ranges)
    return { decorations: Decoration.set(placed.filter(drawsButtons).map(widgetOf), true), placed }
}

/**
 * The decorations after a change to the text. An edit the analysis kept to one line
 * (`analysis.incremental`) takes that line's buttons out, moves the rest with the text and asks
 * about the line's links again, where the line is on screen: such an edit moves no line, so every
 * other link's line and words are what its registration was told. Any other edit is a build from
 * nothing, and `lineLocal` says which it was. `edits` is how many transactions changed the text to
 * give `changes`: the analysis describes the last alone, so more than one is a build from nothing.
 */
export function nextLinkActionDecorations(
    current: DecorationSet,
    changes: ChangeDesc,
    state: EditorState,
    registrations: readonly ClientLinkActions[],
    pageOf: (concept: string) => string,
    ranges: readonly Span[],
    edits = 1,
): DrawnLinkActions & { lineLocal: boolean } {
    if (changes.empty) return { decorations: current, placed: [], lineLocal: true }
    const change = analysisFor(state).incremental
    if (!change || edits !== 1) return { ...buildLinkActionDecorations(state, registrations, pageOf, ranges), lineLocal: false }
    const others = current.update({ filterFrom: change.oldFrom, filterTo: change.oldTo, filter: () => false }).map(changes)
    const line = ranges.flatMap((range) => (range.from <= change.newTo && range.to >= change.newFrom ? [{ from: Math.max(range.from, change.newFrom), to: Math.min(range.to, change.newTo) }] : []))
    const placed = placeLinkActions(state, registrations, pageOf, line)
    const drawn = placed.filter(drawsButtons)
    return { decorations: drawn.length > 0 ? others.update({ add: drawn.map(widgetOf), sort: true }) : others, placed, lineLocal: true }
}

/**
 * What an update asks of the drawn buttons: `all` of them built again, the edited `line` alone
 * (`nextLinkActionDecorations`), or nothing. A typed character moves the visible ranges with the
 * text and no further, which is no reason to ask about every link again: only a viewport that
 * really moved is (`viewportMoved`).
 */
export function linkActionsRedraw(update: { docChanged: boolean; viewportMoved: boolean; refreshed: boolean; folded: boolean }): 'all' | 'line' | 'none' {
    if (update.refreshed || update.folded || update.viewportMoved) return 'all'
    return update.docChanged ? 'line' : 'none'
}

/** The page each registration's concept opens, by key. */
function registeredPages(registrations: readonly ClientLinkActions[], pageOf: (concept: string) => string): ReadonlySet<string> {
    return new Set(registrations.map((registration) => pageOf(registration.concept)))
}

/**
 * Whether an index update can change which links have buttons, so the registrations are asked
 * again. A full update can. So can one after which the registered concepts open other pages than
 * `was` (one became an alias, or stopped being one), and one that names a link the buttons are
 * `drawn` after (an alias taken away) or a name that now reaches a registered page: an alias added,
 * or the page itself. The index names the alias that changed and never its page, so the page is
 * looked up for each name.
 */
export function indexUpdateAsksAgain(
    update: Pick<IndexUpdate, 'full' | 'changedConceptKeys'>,
    was: ReadonlySet<string>,
    now: ReadonlySet<string>,
    drawn: ReadonlySet<string>,
    pageOf: (concept: string) => string,
): boolean {
    if (update.full) return true
    if (was.size !== now.size || [...now].some((page) => !was.has(page))) return true
    return [...update.changedConceptKeys].some((key) => drawn.has(key) || now.has(pageOf(key)))
}

/** The editor a follower works for. */
export interface LinkActionsHost {
    /** The key of each link the buttons are drawn after now, as the link is written. */
    drawn(): ReadonlySet<string>
    /** Ask every registration again, and draw what they answer. */
    redraw(): void
}

/**
 * Follow everything that can change the buttons, for one editor: the registrations coming and
 * going, each registration saying its answers changed, and the index. Calls `host.redraw` once
 * for every refresh asked for within one task. Returns the way to stop, which lets go of every
 * registration heard.
 *
 * The redraw is deferred: a registration can call back mid-update, and CodeMirror forbids a
 * dispatch inside one. A registration that cannot be heard, or stopped, is its extension's fault
 * alone (`hearLinkActions`): the others are followed as before.
 *
 * The registry is the one active as the editor mounts, as the interactive fences follow theirs.
 * None is set later: the workspace publishes its registry together with the document store
 * (`publishWorkspaceServices`), which an editor needs before it can show a document of the graph,
 * and an editor outside a graph carries no link actions at all (`editor-extensions.ts`).
 */
export function followLinkActions(options: LinkActionsOptions, host: LinkActionsHost): () => void {
    const stops: (() => void)[] = []
    /** Each registration heard, with the way to stop hearing it: one gone is let go. */
    const heard = new Map<ClientLinkActions, () => void>()
    /** The pages the registered concepts opened when the registrations were last read. */
    let pages: ReadonlySet<string> = new Set()
    let stopped = false
    let waiting = false

    const registrations = (): ClientLinkActions[] => {
        const registry = options.registry()
        return registry ? listLinkActions(registry) : []
    }

    /** Hear each registration's own changes, once each, and stop hearing those taken back. */
    const watch = (): void => {
        const now = registrations()
        for (const [registration, stop] of heard) {
            if (now.includes(registration)) continue
            stop()
            heard.delete(registration)
        }
        for (const registration of now) {
            if (!heard.has(registration)) heard.set(registration, hearLinkActions(registration, refresh))
        }
        pages = registeredPages(now, options.pageOf)
    }

    /** A redraw is under way, and its registrations are being asked. */
    let asking = false

    /**
     * Every refresh asked for before it runs is the same one. One asked for while the registrations
     * are being asked (an extension that says it changed each time it answers) waits for a task of
     * its own: a microtask queued from a microtask runs before the page can answer a key or draw,
     * and such an extension would hold the tab for good.
     */
    function refresh(): void {
        if (waiting || stopped) return
        waiting = true
        const run = (): void => {
            waiting = false
            if (stopped) return
            watch()
            asking = true
            try {
                host.redraw()
            } finally {
                asking = false
            }
        }
        if (asking) setTimeout(run, 0)
        else queueMicrotask(run)
    }

    const registry = options.registry()
    if (registry) stops.push(registry.subscribe(LINK_ACTIONS_KIND, refresh))
    if (options.onIndexUpdated) {
        stops.push(
            options.onIndexUpdated((update) => {
                if (indexUpdateAsksAgain(update, pages, registeredPages(registrations(), options.pageOf), host.drawn(), options.pageOf)) refresh()
            }),
        )
    }
    watch()

    return () => {
        stopped = true
        for (const stop of stops.splice(0)) stop()
        for (const stop of heard.values()) stop()
        heard.clear()
    }
}

/** The keys of the links a build drew buttons after, as each link is written. */
function linkKeys(placed: readonly PlacedLinkActions[]): string[] {
    return placed.map((one) => conceptKey(one.target.concept))
}

/**
 * On a touch screen a button is a finger's target: 44px across and down, by an area around the 22px
 * button that is not drawn, so the line is no taller for it (the Style Guide's "Inline action
 * buttons"). Two buttons stand far enough apart that their areas do not overlap, and the row keeps
 * its area clear of the words before it, where a tap follows the link, and inside the line's width.
 *
 * A line is shorter than 44px, so a button's area reaches over the lines above and below it, and
 * the area of a button on the next line reaches up over this one's. The area is drawn above the
 * lines' text (`z-index`), or the line below would take the taps on its lower part, and the icon
 * above every area, so a tap on a button a person can see is always that button's: only the undrawn
 * margin between two such buttons goes to the lower one. The row is
 * drawn at full strength, since a row at less would be a layer of its own and keep its icon under
 * the next line's area.
 */
const touchTheme = EditorView.baseTheme({
    '@media (pointer: coarse)': {
        // Under `.cm-content`, so these outrank the cluster's own rules whichever is mounted first.
        '.cm-content .cm-link-actions, .cm-content .cm-line:hover .cm-link-actions': { gap: '22px', marginLeft: '16px', marginRight: '11px', opacity: '1' },
        '.cm-content .cm-link-action': { position: 'relative' },
        '.cm-content .cm-link-action::before': { content: '""', position: 'absolute', inset: '-11px', zIndex: '1' },
        '.cm-content .cm-link-action svg': { position: 'relative', zIndex: '2' },
    },
})

export function linkActionsAugmentation(options: LinkActionsOptions): Extension {
    const registrations = (): ClientLinkActions[] => {
        const registry = options.registry()
        return registry ? listLinkActions(registry) : []
    }
    const plugin = ViewPlugin.fromClass(
        class {
            decorations: DecorationSet
            /** The key of each link with buttons, as written: what an index update is read against. */
            private drawn: Set<string>
            private readonly stop: () => void

            constructor(readonly view: EditorView) {
                const built = buildLinkActionDecorations(view.state, registrations(), options.pageOf, view.visibleRanges)
                this.decorations = built.decorations
                this.drawn = new Set(linkKeys(built.placed))
                this.stop = followLinkActions(options, { drawn: () => this.drawn, redraw: () => this.redraw() })
            }

            /**
             * Ask again, in a transaction of its own. Not where nothing is drawn and no link on
             * screen is one a registration draws for: an extension's every change would otherwise
             * be a transaction in every open editor.
             */
            private redraw(): void {
                const { state, visibleRanges } = this.view
                if (this.decorations.size === 0 && registeredLinks(state, registrations(), options.pageOf, visibleRanges).length === 0) return
                this.view.dispatch({ effects: refreshLinkActions.of(null) })
            }

            update(update: ViewUpdate) {
                const redraw = linkActionsRedraw({
                    docChanged: update.docChanged,
                    viewportMoved: update.viewportMoved,
                    refreshed: update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshLinkActions))),
                    // A fold made or opened hides or shows the links inside it, and the buttons with them.
                    folded: foldsChanged(update.startState, update.state, update.docChanged),
                })
                if (redraw === 'none') return
                const { visibleRanges } = update.view
                if (redraw === 'all') {
                    const built = buildLinkActionDecorations(update.state, registrations(), options.pageOf, visibleRanges)
                    this.decorations = built.decorations
                    this.drawn = new Set(linkKeys(built.placed))
                    return
                }
                const edits = update.transactions.filter((tr) => tr.docChanged).length
                const next = nextLinkActionDecorations(this.decorations, update.changes, update.state, registrations(), options.pageOf, visibleRanges, edits)
                this.decorations = next.decorations
                // A line's edit may add a link: its key joins the others, which a later build from nothing reads again.
                this.drawn = next.lineLocal ? new Set([...this.drawn, ...linkKeys(next.placed)]) : new Set(linkKeys(next.placed))
            }

            destroy() {
                this.stop()
            }
        },
        { decorations: (plugin) => plugin.decorations },
    )
    return [linkActionsConfig.of(options), plugin, actionClusterTheme('cm-link-actions', 'cm-link-action'), touchTheme]
}
