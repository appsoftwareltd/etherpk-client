/**
 * Open a concept — the shared navigate behaviour used by both the editor's wikilink click
 * and the Backlinks View's clickable references. Reads the active index / layout through
 * their module accessors (callers are mounted via the dockview adapter's mount(), so cannot
 * use Svelte context). A no-op outside a graph workspace (e.g. the /dev/editor harness),
 * where there is no layout controller.
 *
 * Opening writes NOTHING. A concept with no page opens as a [[Draft]] (ADR 0050), which
 * creates its page only once something is typed into it — so a stray click on a missing link
 * costs nothing, and there is no confirmation to answer. This replaced a create-prompt dialog
 * that asked the wrong question: someone clicking `[[Kanban]]` wants to SEE Kanban, and being
 * asked whether to create it was a consequence of an implementation detail (that seeing
 * required a document) rather than of anything they intended.
 */

import { getActiveLayoutController, type LayoutController, type PaneSide, type ViewRef } from '#lib/layout/index.js'

import { getActiveGraphIndex } from './backlinks'
import { conceptKey } from './backlinks/backlink-index'
import { isFavourite, subscribeFavourites } from './favourites'
import type { WikilinkIndicators } from './wikilink/indicators'
import { revealDocumentLine, revealLine, revealTop } from './reveal'
import { MIND_MAP_KIND } from './mind-map/mind-map-kind'
import { isMindMapPage } from './mind-map/mind-map-pages'

/** True when the index knows of no document for this concept (→ missing styling). */
export function conceptIsMissing(concept: string): boolean {
    const index = getActiveGraphIndex()
    return index ? !index.conceptExists(concept) : false
}

/**
 * What the page a link to `concept` opens is, for the indicators after the link (the editor's
 * `wikilink-indicators.ts`): a [[Favourite]], a [[Protected Document]].
 *
 * Both are asked of the page the link opens, so a link written as an alias wears the indicators of the
 * page it names. Protection is the [[Derived Index]]'s flag, which an alias row carries too: the
 * same answer the Favourites padlock gives, and one ingest behind a page protected a moment ago.
 * A concept with no page can be a favourite and is never protected.
 */
export function conceptIndicators(concept: string): WikilinkIndicators {
    const candidate = getActiveGraphIndex()?.candidate(concept)
    const page = candidate?.kind === 'alias' && candidate.canonical ? candidate.canonical : concept
    return { favourite: isFavourite(page), protected: candidate?.protected === true }
}

/**
 * Hear a favourite being added, removed or renamed, which changes what {@link conceptIndicators}
 * answers with no word from the index. Returns an unsubscribe. The list as it stands when
 * subscribing is no change, so the listener is not called for it.
 */
export function onConceptIndicatorsChanged(listener: () => void): () => void {
    let subscribed = false
    const unsubscribe = subscribeFavourites(() => {
        if (subscribed) listener()
    })
    subscribed = true
    return unsubscribe
}

/**
 * The name a concept should be opened — and titled — under.
 *
 * A [[Pageless Concept]] opens under the MAJORITY casing among its wikilink instances, which
 * the index already derives (ADR 0050). A Draft reached through `[[kanban]]` while eleven
 * other documents say `[[Kanban]]` opens — and promotes — as `Kanban`, so the page's title
 * does not end up disagreeing with its own backlinks.
 *
 * An alias opens the document it names, not a document called by the alias (same rule
 * [[Search]] applies in `rankNames`) — otherwise a wikilink or Backlinks
 * click written as the alias would open the right content under the wrong tab title, since
 * the `document` view kind has no title of its own beyond its target.
 */
export function canonicalConceptName(concept: string): string {
    const key = conceptKey(concept)
    const candidate = getActiveGraphIndex()
        ?.allConcepts()
        .find((c) => c.key === key)
    if (candidate?.kind === 'pageless') return candidate.display
    if (candidate?.kind === 'alias') return candidate.canonical ?? concept
    return concept
}

/** The Pane holding `panelId`, from the controller's serialized model, or undefined if not open. */
function paneIdFor(controller: LayoutController, panelId: string): string | undefined {
    const regions = controller.serialize().model.regions
    for (const region of Object.values(regions)) {
        const pane = region.panes.find((p) => p.views.some((v) => v.panelId === panelId))
        if (pane) return pane.id
    }
    return undefined
}

/**
 * Open a concept. `sourcePanelId` — the panel the click happened in — keeps the target in the
 * SAME pane as the document containing the link, rather than wherever the region's active pane
 * happens to be: a link clicked in a non-focused split pane should navigate that pane, not
 * whichever one the user last worked in.
 */
export function openConcept(concept: string, sourcePanelId?: string): void {
    tryOpen(canonicalConceptName(concept), sourcePanelId)
}

/**
 * Open a concept AT A LINE: a [[Tasks View]] row or a [[Backlink]] landing on the block it was
 * indexed from, rather than at the top of the document or its remembered [[Reading Position]].
 * `line` is 0-based and body-relative, as the [[Derived Index]] records it; the editor adds any
 * frontmatter above the body when it lands (`reveal.ts`).
 *
 * The reveal is addressed to the name the View opens AS. An alias opens the canonical page, so
 * a reveal addressed to the alias would wait for a View that never mounts. And it is asked for
 * only once the View has actually been opened: where nothing can open (the /dev harnesses) a
 * pending reveal would otherwise lie in wait for the next unrelated opening of that concept.
 */
export function openConceptAtLine(concept: string, line: number, sourcePanelId?: string): void {
    const target = canonicalConceptName(concept)
    if (!tryOpen(target, sourcePanelId)) return
    revealLine(target, line)
}

/**
 * Open a concept with its editor showing the 0-based `line` counted from the very start of the
 * file, frontmatter included: a [[Bookmark]]'s line. Held over the Reading Position the activation
 * would restore, as `openConceptAtLine` is.
 */
export function openConceptAtDocumentLine(concept: string, line: number, sourcePanelId?: string): void {
    const target = canonicalConceptName(concept)
    if (!tryOpen(target, sourcePanelId)) return
    revealDocumentLine(target, line)
}

/**
 * Open a concept in the Pane to the right of the one holding `sourcePanelId`, or below it (ADR
 * 0155): a link's "Open in pane to the right" and "Open in pane below", and Mod+Alt+Enter. The
 * Layout splits a Pane off when there is none, and moves the concept's tab there when it is open
 * elsewhere; where no Pane can be beside the source (the phone, a Sidebar), it opens as a click on
 * the link would. Returns the panel it opened under, or null where there is no layout to open into
 * (the /dev harnesses).
 *
 * The page opens in the background: the document being read keeps the keyboard and stays the
 * active one, so Backlinks keeps following it. With a `line` (0-based, body-relative, as
 * `openConceptAtLine` takes it: a [[Backlink]]'s reference) it lands on that line, the keyboard
 * still left where it is. Without one, a page already in front there shows its top, by the same
 * request Today makes of a journal day (ADR 0154): the reader asked for the page, and a request
 * that changed nothing on screen would look ignored. Its selection goes to the start of its body,
 * as Today's does, but the keyboard stays where it is. Anywhere else it lands where it was.
 */
export function openConceptBeside(concept: string, sourcePanelId: string, side: PaneSide, line?: number): string | null {
    let controller: LayoutController
    try {
        controller = getActiveLayoutController()
    } catch {
        return null
    }
    const target = canonicalConceptName(concept)
    const view = conceptView(target)
    const opened = side === 'right' ? controller.openViewToTheRight(view, sourcePanelId) : controller.openViewBelow(view, sourcePanelId)
    if (line !== undefined) revealLine(target, line, { background: true })
    else if (opened.alreadyInFront) revealTop(target)
    return opened.panelId
}

/**
 * Follow a wikilink in a line drawn read-only (`InlineMarkdown`): in the Pane of `sourcePanelId`, the
 * panel the line is shown in, as `openConcept` does. With `opensBeside`, in the Pane to that panel's
 * right instead, so what holds the link stays in view: an extension's quote in a tab of its own, such
 * as a Flashcard under review (`context.quotes`, `opensBeside`). Where no Pane can be beside it (the
 * phone), `openConceptBeside` opens it as the click would without `opensBeside`.
 */
export function followWikilink(concept: string, sourcePanelId: string | undefined, opensBeside = false): void {
    if (opensBeside && sourcePanelId !== undefined) openConceptBeside(concept, sourcePanelId, 'right')
    else openConcept(concept, sourcePanelId)
}

/**
 * The panel a list's "Open in pane to the right" and "Open in pane below" open beside: the one it
 * is shown in (the section beneath a document passes the document's), or for a list in a Sidebar
 * (the Backlinks panel), the front View of the main Pane a click in the list opens into. Undefined
 * when there is none, or no layout, so the rows are not offered.
 */
export function panelToOpenBeside(sourcePanelId: string | undefined): string | undefined {
    if (sourcePanelId !== undefined) return sourcePanelId
    try {
        return getActiveLayoutController().frontPanelOf('main') ?? undefined
    } catch {
        return undefined
    }
}

/** Open `target` (already canonical) in the source panel's pane; false when there is no layout. */
function tryOpen(target: string, sourcePanelId?: string): boolean {
    return openViewInPaneOf(conceptView(target), sourcePanelId)
}

/**
 * The View a link to `target` (already canonical) opens: a [[Mind Map]] as its map (ADR 0238), every
 * other page as its document. A link that names a line opens the same View, which lands on the line:
 * a map selects the Node the line is of.
 */
export function conceptView(target: string): ViewRef {
    return { kind: isMindMapPage(target) ? MIND_MAP_KIND : 'document', target }
}

/**
 * Open `view` in the Pane holding `sourcePanelId`, the panel a menu or click came from, so it
 * lands beside what the user was looking at rather than in whichever Pane was last active.
 * Without a source, or once that panel has closed, the Layout places it. False when there is no
 * layout to open into (the /dev harnesses).
 */
export function openViewInPaneOf(view: ViewRef, sourcePanelId?: string): boolean {
    try {
        const controller = getActiveLayoutController()
        const paneId = sourcePanelId ? paneIdFor(controller, sourcePanelId) : undefined
        controller.openView(view, paneId ? { paneId } : {})
        return true
    } catch {
        /* no active layout controller (dev harness): nothing to navigate */
        return false
    }
}
