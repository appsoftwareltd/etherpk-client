/**
 * The document editor's feature stack, assembled in one place.
 *
 * `DocumentView.svelte` used to carry this list inline, between its lifecycle code and its draft
 * handling, and nothing checked it: the order matters (a transaction filter must precede what it
 * guards; the asset-link augmentation must run before the markdown-link one so asset targets are
 * skipped; the completions must sit after the decorations they anchor to), yet it lived only in
 * comments. Now the list is data with a name per feature, `editor-extensions.test.ts` pins the
 * order and presence, and the View passes in the services the features need and nothing else.
 *
 * The services are thunks (`() => …`) where the value can change during the editor's life (the
 * asset store, the graph index) and plain callbacks where the View owns the side effect.
 */

import { pathCompletion } from './augmentations/path-complete'
import { popoversOverPage } from './augmentations/popover-menu'
import type { LinkPlacement, PlainProfile } from '#lib/plain/plain-profile.js'
import type { Extension } from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'

import type { AssetStore } from '#lib/storage/fs/asset-store.js'

import type { ConceptCandidate } from '../index-db'
import type { RemoteGraphIndex } from '../index-worker/client'
import { assetDropAugmentation } from './augmentations/asset-drop'
import { uploadPlaces } from './upload-places'
import { assetLinkAugmentation } from './augmentations/asset-link'
import type { Backend } from '#lib/document/frontmatter/proposal.js'

import { type FrontmatterOptions, frontmatterAugmentation } from './augmentations/frontmatter'
import { frontmatterAssist } from './augmentations/frontmatter-assist'
import { frontmatterCompletion } from './augmentations/frontmatter-complete'
import { frontmatterKeys } from './frontmatter-keys'
import { frontmatterBoundaryGuard } from './frontmatter-boundary'
import { assetPasteAugmentation } from './augmentations/asset-paste'
import { type BookmarkOptions, bookmarksAugmentation, lineMenuAugmentation, openLineMenuFromGutter, toggleBookmarkAtLine } from './augmentations/bookmarks'
import { pasteCaretGuard } from './augmentations/paste-caret-guard'
import { pasteToFenceAugmentation } from './augmentations/paste-to-fence'
import { plainPasteAugmentation } from './augmentations/plain-paste'
import { richPasteAugmentation } from './augmentations/rich-paste'
import { bulletMarkerAugmentation } from './augmentations/bullet-marker'
import { blockDragAugmentation } from './augmentations/block-drag'
import { writtenIdAugmentation, writtenIdGuard } from './augmentations/written-id'
import { foldControlsAugmentation, type MenuLine } from './augmentations/fold-controls'
import { foldPersistence } from './augmentations/fold-persistence'
import { codeCopyAugmentation } from './augmentations/code-copy'
import { codeCaretPointer, codeCarets } from './code-carets'
import { codeScrollAugmentation } from './augmentations/code-scroll'
import { contentClampAugmentation } from './augmentations/content-clamp'
import { conceptPicker } from './augmentations/concept-picker'
import { dateCalendar } from './augmentations/date-calendar'
import { tableSizePicker } from './augmentations/table-size-picker'
import { fenceRenderAugmentation } from './augmentations/fence-render'
import { findHighlight } from './augmentations/find-highlight'
import { interactiveFenceAugmentation } from './augmentations/interactive-fence'
import { inlinePanelsAugmentation } from './augmentations/inline-panels'
import { protectedFenceAugmentation } from './augmentations/protected-fence'
import { imageEmbedAugmentation } from './augmentations/image-embed'
import { followKeyboard, revealPlacedCaretOnly } from './augmentations/reveal-policy'
import { mediaEmbedAugmentation } from './augmentations/media-embed'
import { lineNumberGutter } from './augmentations/line-numbers'
import { linkActionsAugmentation, wikilinkMenuRows } from './augmentations/link-actions'
import { linkCursorAugmentation } from './augmentations/link-cursor'
import { conceptPageKey } from '../concept-keys'
import { showNotice } from '#lib/activity/notices.js'
import { tryGetActiveContributionRegistry } from '#lib/surface/active-contributions.js'
import type { WikilinkMenuAction } from '#lib/surface/context-menu.js'
import { inlineHtmlAugmentation } from './augmentations/inline-html'
import { markdownFormatAugmentation } from './augmentations/markdown-format'
import { markdownLinkAugmentation } from './augmentations/markdown-link'
import { type GridMenuAbout, markdownTableAugmentation, type MarkdownTableOptions } from './augmentations/markdown-table'
import { mathInlineAugmentation } from './augmentations/math-inline'
import { outlineGuidesAugmentation } from './augmentations/outline-guides'
import { type PlaceholderSource, placeholderAugmentation } from './augmentations/placeholder'
import { selectionLayerAugmentation } from './augmentations/selection-layer'
import { slashCompletion } from './augmentations/slash-complete'
import { spellCheckAugmentation } from './augmentations/spell-check'
import { taskCheckboxAugmentation } from './augmentations/task-checkbox'
import { taskTagCompletion } from './augmentations/task-tag-complete'
import { templateVariablesAugmentation } from './augmentations/template-variables'
import { wikilinkAugmentation } from './augmentations/wikilink'
import type { WikilinkIndicators } from './augmentations/wikilink-indicators'
import type { WikilinkEdit } from './augmentations/wikilink-episode'
import { wikilinkCompletion } from './augmentations/wikilink-complete'
import { wikilinkWholeAugmentation } from './augmentations/wikilink-whole'
import { blockSelection } from './block-select'
import { caretClamp } from './caret-clamp'
import { selectionOrder } from './selection-order'
import { fenceDeleteGuard, fencePad } from './fence-guard'
import { type EditRefusal, editRefusalReporter } from './edit-refused'
import { type EditorDocumentInfo, editorDocument } from './editor-document'
import { endOfDocument } from './end-of-document'
import { columnShift } from './column-shift'
import { keepCaretVisible } from './keep-caret-visible'
import { lineAnchor } from './line-anchor'
import { inDialog } from './in-dialog'
import { oneBlock } from './one-block'
import { shownRange, type ShownRangeOf, showsPart } from './shown-range'
import { textArriving } from './text-arriving'
import { editorOnScreen } from './editor-on-screen'
import { wrapSelectionInput } from './wrap-selection'

/**
 * A link's menu, opened with the buttons extensions draw after the link as its rows, and those of the
 * line's other links that are about the whole line (`link-actions.ts`), read from the editor as the
 * menu opens. Absent where the host raises no menu.
 */
function withLinkActions(open: EditorExtensionServices['wikilinkContextMenu']): ((concept: string, x: number, y: number, view: EditorView, near: number) => void) | undefined {
    return open && ((concept, x, y, view, near) => open(concept, x, y, wikilinkMenuRows(view, near, concept)))
}

export interface EditorExtensionServices {
    /** The active asset store, or `null` when no graph is open (upload, drop, paste, image and link resolution). */
    assetStore: () => AssetStore | null
    /** The graph's derived index, or `null` while none is ready (wikilink styling and completion). */
    graphIndex: () => RemoteGraphIndex | null
    /** Whether a wikilinked concept has no page yet (styles the link as missing). */
    conceptIsMissing: (concept: string) => boolean
    /**
     * What the page a wikilink opens is, a [[Favourite]] or a [[Protected Document]]: the icons
     * after the link (wikilink-indicators.ts). Absent, as in a harness with no graph, no link has any.
     */
    conceptIndicators?: (concept: string) => WikilinkIndicators
    /** Subscribe to a favourite being added or removed, which changes a link's indicators; returns an unsubscribe. */
    onConceptIndicatorsChanged?: (listener: () => void) => () => void
    /** Open a wikilinked concept (a click on the link). */
    openConcept: (concept: string) => void
    /** Open a wikilinked concept in the Pane to the right (Mod+Alt+Enter, ADR 0155). */
    openConceptToTheRight?: (concept: string) => void
    /** Open a wikilinked concept in the Pane below (Mod+Alt+Shift+Enter, ADR 0155). */
    openConceptBelow?: (concept: string) => void
    /**
     * An editing episode in a wikilink ended having changed concepts (ADR 0065, amended
     * 2026-10-03): each a concept a link named before and names now, outermost first. The
     * workspace decides which are renames to propose.
     */
    wikilinksEdited?: (edits: readonly WikilinkEdit[]) => void
    /**
     * A right-click or long-press on a wikilink, or the menu key at one: raise the Context Menu for
     * its concept, with the buttons extensions draw after the link as rows (`link-actions.ts`).
     */
    wikilinkContextMenu?: (concept: string, x: number, y: number, actions: readonly WikilinkMenuAction[]) => void
    /**
     * A guard refused the user's edit (`edit-refused.ts`): the View says why, since a keystroke
     * that does nothing reads as a broken editor. Optional for hosts with no dialog to show.
     */
    editRefused?: (reason: EditRefusal) => void
    /** The editor gained focus: the View makes its document and view the active ones. */
    onFocus: (view: EditorView) => void
    /** Every update: the View keeps the Command Bar context, reading position and reveals in step. */
    onUpdate: (update: ViewUpdate) => void
    /**
     * [[Frontmatter]] as a proposal (ADR 0061): what this document's block proposes against the
     * registry, the name the document answers to, and where to report an editing episode's end
     * and the mismatch mark's Restore. Absent outside a graph, where the block is only presented.
     */
    frontmatter?: FrontmatterOptions
    /**
     * Whether this document is a [[Protected Document]]. Per editor, not global: more than one
     * document pane can be open. Unlocked, the projected text carries no fence, so only the
     * document can say.
     */
    isProtectedDocument?: () => boolean
    /** Which backend the open graph stores documents on; null outside a graph. */
    backend?: () => Backend | null
    /**
     * The line an empty editor shows until the first keystroke: the View knows a journal day from
     * a [[Draft]], and when the content has arrived (placeholder.ts). Absent, no hint is shown.
     */
    placeholder?: PlaceholderSource
    /** Which document the editor shows and the panel it sits in (editor-document.ts). Absent outside a workspace. */
    document?: EditorDocumentInfo
    /**
     * Open the block menu for the bullet on `line` (a right-click or long press on its dot,
     * fold-controls.ts). Absent, the dot only folds. `touch` says a long press opened it.
     */
    blockMenu?: (line: MenuLine, x: number, y: number, touch: boolean) => void
    /**
     * [[Bookmark]]s (bookmarks.ts): the line Context Menu and whether the editor shows a Draft.
     * Needs `document` too. Absent, the editor draws and tracks no bookmarks.
     */
    bookmarks?: BookmarkOptions
    /**
     * Whether the View holding the editor is on screen as the editor is made (editor-on-screen.ts),
     * which it then keeps up to date with `setEditorOnScreen`. Absent, the editor is on screen.
     */
    onScreen?: () => boolean
    /**
     * Show only the lines this finds, and keep the person's edits inside them (`shown-range.ts`): the
     * [[Task Editor]]'s description and comments (ADR 0170). Absent, the editor shows everything.
     */
    shownRange?: ShownRangeOf
    /**
     * The document's text has not arrived yet: the editor takes no edits until the View ends the
     * wait (`text-arriving.ts`). Absent or false, it never waits.
     */
    textArriving?: boolean
    /**
     * The editor shows one part of a document without a `shownRange`: a new task's description, held
     * in memory until the task is written (ADR 0170). The Command Menu then offers only the rows that
     * act on the text, as in an editor with a `shownRange`.
     */
    partOfDocument?: boolean
    /**
     * The editor is in a dialog (the Flashcard Editor, the Task Editor). It draws no buttons after
     * links: what one opens would be behind the dialog, and the dialog is where the Block is edited.
     */
    inDialog?: boolean
    /**
     * The editor holds one Block (`one-block.ts`, ADR 0224): Enter calls this, the host's move to its
     * next field, rather than starting a second Block. Absent, Enter is the outliner's.
     */
    oneBlock?: () => void
    /** With `oneBlock`: Shift+Enter adds a Continuation Line, where a field of one Block otherwise moves on as Enter does. */
    oneBlockBreaks?: boolean
    /**
     * The editor is a [[Mind Map]]'s, typing in a Node: a written id (ADR 0238) is hidden and kept out
     * of the caret's reach (`written-id.ts`), where a document's editor draws it as a pill.
     */
    guardWrittenIds?: boolean
    /**
     * The editor's popovers (the Command Menu, the completions, the Date Picker) are held by the page
     * and bounded by the window, not by the editor's own box (`popoversOverPage`): a Mind Map's Node
     * editor, whose box is a Node's.
     */
    popoversOverPage?: boolean
    /**
     * The file is one of a [[Plain Folder]] (ADR 0194): the graph's features are left out, and
     * links and picture lines are resolved by path through this. Needs `document`, whose `concept`
     * is then the file's path.
     */
    plain?: PlainProfile
    /**
     * Raise the menu of a row or a column of a Table Grid, from its handle on the grid's border
     * (markdown-table.ts, ADR 0205). Absent, the handles raise nothing.
     */
    tableMenu?: (kind: 'row' | 'column', about: GridMenuAbout, x: number, y: number) => void
    /**
     * The editor is the one of a table's cell (`augmentations/table-cell-editor.ts`): it keeps the
     * features of {@link CELL_FEATURES} and draws no grid of its own. Set by {@link cellEditorExtensions} alone.
     */
    tableCell?: boolean
}

/** One named feature of the stack: the name is what the order test asserts on. */
export interface EditorFeature {
    name: string
    extension: Extension
}

/**
 * The features in load order. Each entry's comment says why it sits where it does when the position
 * is load-bearing; the rest are grouped by concern.
 */
export function editorFeatures(services: EditorExtensionServices): EditorFeature[] {
    const store = services.assetStore
    const plain = services.plain
    /** The path of the file being edited, for what the plain profile resolves from it. */
    const path = () => services.document?.concept ?? ''
    /**
     * A feature a Plain Folder leaves out: it reads the graph (its index, its concepts, its
     * frontmatter identity) or writes syntax only a graph reads. The name stays in the list, so
     * the order the test pins is one list for both profiles.
     */
    const graphOnly = (extension: Extension): Extension => (plain ? [] : extension)
    /**
     * A text file that is not markdown keeps only what any text needs: the selection, find, the
     * caret kept in view, and the hooks the View hangs on. Everything that reads markdown is left out.
     */
    const profile = profileOptions(services, path)
    /** A picture or recording line's file: an [[Asset]] in a graph, a path from the file in a Plain Folder. */
    const resolveAsset = (ref: string) => (plain ? plain.resolveMedia(path(), ref) : (store()?.resolve(ref) ?? Promise.resolve(null)))
    /** Why a file a reference names is not there: deleted and restorable, or not in the graph (ADR 0227). A Plain Folder's are missing. */
    const missingReason = (ref: string): Promise<'deleted' | 'missing'> => (plain ? Promise.resolve('missing') : (store()?.missingReason?.(ref) ?? Promise.resolve('missing')))

    /**
     * The concept keys something actually resolves to, for the date calendar's bold days.
     *
     * Memoised on the snapshot's identity: the calendar asks once per cell, forty-two times a
     * repaint, and the index hands back the same frozen array until it rebuilds.
     */
    let resolvedFrom: readonly ConceptCandidate[] | null = null
    let resolved = new Set<string>()
    function resolvedConcepts(): ReadonlySet<string> {
        const candidates = services.graphIndex()?.allConcepts() ?? []
        if (candidates !== resolvedFrom) {
            resolvedFrom = candidates
            resolved = new Set(
                candidates.filter((c) => c.kind !== 'pageless').map((c) => c.key),
            )
        }
        return resolved
    }

    /** The one notice a link's button speaks through: a later one replaces an earlier. */
    const LINK_ACTIONS_NOTICE = 'link-actions'

    /** The buttons after links, in an editor holding a whole document of a graph, outside a dialog. */
    function linkActionsFeature(): Extension {
        if (services.partOfDocument || services.inDialog) return []
        return graphOnly(
            linkActionsAugmentation({
                registry: tryGetActiveContributionRegistry,
                // One row of the index for each link on screen, never a walk of its concepts.
                pageOf: (concept) => conceptPageKey(concept, services.graphIndex()?.candidate(concept)),
                onIndexUpdated: (listener) => services.graphIndex()?.onUpdated(listener) ?? (() => {}),
                notify: (text, tone) => showNotice({ id: LINK_ACTIONS_NOTICE, tone, text }),
            }),
        )
    }

    const features: EditorFeature[] = [
        // An editor showing part of its document (the Task Editor, ADR 0170) first of all: its filter
        // and its hidden lines are `Prec.highest`, and first in that bucket its filter runs after every
        // other (the Extension Fence's caret among them) and its hidden lines draw over any widget.
        { name: 'shown-range', extension: shownPart(services) },
        // An editor whose document's text is still arriving takes no edits (`text-arriving.ts`).
        // After `shown-range`, so its filter runs before that one's and drops an edit made in the wait
        // before a part with no lines yet would refuse it.
        { name: 'text-arriving', extension: textArriving(services.textArriving ?? false) },
        // Whether the editor has the keyboard, kept in its state: an image line shows its markdown only
        // while it does, so a click outside the document or Escape draws the picture again
        // (reveal-policy.ts → drawnWithoutKeyboard). A part editor's gate follows it as well; one field.
        { name: 'follow-keyboard', extension: followKeyboard() },
        // The caret a document opens with reveals nothing until a caret is placed (reveal-policy.ts →
        // revealPlacedCaretOnly): a page's first line opens drawn. Not in a table cell's editor, whose
        // caret the press on the cell placed.
        { name: 'reveal-placed-caret', extension: services.tableCell ? [] : revealPlacedCaretOnly() },
        // Transaction filters first: a multi-line selection in a bullet region snaps to whole blocks,
        // and an empty-selection caret can never rest left of a line's content column (ADR 0021).
        { name: 'block-selection', extension: blockSelection() },
        { name: 'caret-clamp', extension: caretClamp() },
        // Several carets, in the code of one Fenced Code Block and nowhere else (code-carets.ts).
        // Between the clamp and the pad, so its filter runs after the pad and before the clamp: it
        // reads a block whose short lines are padded already, and a selection it brings back to one
        // caret is then clamped as any caret is.
        { name: 'code-carets', extension: [codeCarets(), codeCaretPointer()] },
        // Registered after the caret clamp so it runs before it (filters run in reverse): a code line
        // an edit leaves short of its fence column is padded first, and the clamp judges it as code.
        { name: 'fence-pad', extension: fencePad() },
        // A delete never moves a fence line on its own or joins text onto one (fence-guard.ts): the
        // word and line deletes and a selection reach past the keymap's fence-edge keys. Registered
        // after the pad so it runs before it, and judges the delete as typed; before the frontmatter
        // boundary so that one runs first, and a delete at the closing delimiter still says why.
        { name: 'fence-deletes', extension: fenceDeleteGuard() },
        // The Frontmatter block's edges: body text never joins onto its closer, neither delimiter joins
        // the line beside it inside the block, the closing line is never taken out whole, and the block
        // never grows past what was typed into it (ADR 0061).
        { name: 'frontmatter-boundary', extension: graphOnly(frontmatterBoundaryGuard()) },
        // A wrap key over a selection encloses it (ADR 0077): an input handler, so it sees typed text
        // before it becomes a change. It places no ordering constraint on anything and is kept here
        // with the other non-decorating features.
        { name: 'wrap-selection', extension: wrapSelectionInput() },
        // Spell Check's underlines (ADR 0095), prose only. First of the decorating features:
        // CodeMirror nests a later extension's mark OUTSIDE an earlier one's and splits the inner
        // one at the outer's edges, and an underline can be split freely, where the clamp's
        // absolute prefix, a highlight's padded wash and a code line's scroll container cannot.
        { name: 'spell-check', extension: spellCheckAugmentation() },
        // Find and Replace's match washes (ADR 0153), split as freely as an underline, so next.
        { name: 'find-matches', extension: findHighlight() },
        // Inline formatting marks, then the outliner chrome drawn over the same lines.
        { name: 'markdown-format', extension: markdownFormatAugmentation() },
        // Inline HTML (inline-html.ts): its tags hidden like the marks above, its text drawn as the element.
        { name: 'inline-html', extension: inlineHtmlAugmentation() },
        // A Mind Map's written id (` ^k3j9a`, ADR 0238), drawn as a pill on a page that is a Mind Map.
        // Its press opens a page of the graph, so a Plain Folder's file has none.
        { name: 'written-id', extension: graphOnly(writtenIdAugmentation()) },
        // A Template's variables, marked as they are written (ADR 0144). A mark inside a code line,
        // so before the code line's scroll container, which must stay one box around it.
        { name: 'template-variables', extension: graphOnly(templateVariablesAugmentation()) },
        { name: 'bullet-marker', extension: bulletMarkerAugmentation() },
        { name: 'task-checkbox', extension: taskCheckboxAugmentation() },
        { name: 'outline-guides', extension: outlineGuidesAugmentation() },
        // The dot and the chevron as fold controls, and the block menu they open (a right-click on
        // the dot; a long press on it, or on a task's checkbox, on a touch screen). Its handlers sit
        // above the bookmarks' and the checkbox's, which would take the same events.
        {
            name: 'fold-controls',
            extension: foldControlsAugmentation({ blockMenu: services.blockMenu, lineMenu: services.bookmarks?.lineMenu }),
        },
        // Dragging a Block by its dot, which the fold controls' press starts: the drop line and the move.
        { name: 'block-drag', extension: blockDragAugmentation() },
        // Content-column clamp (ADR 0020), then the selection highlight drawn from the laid-out lines.
        { name: 'content-clamp', extension: contentClampAugmentation() },
        // A code line's scroll container (ADR 0094) fills the geometry the clamp gives the line, and
        // CodeMirror nests a later extension's mark OUTSIDE an earlier one's, so registered after
        // everything that marks inside a code line: the container stays one box.
        { name: 'code-scroll', extension: codeScrollAugmentation() },
        // The copy buttons of a code block, in a layer over the text: they read the rows the clamp and
        // the code scroll have laid out.
        { name: 'code-copy', extension: codeCopyAugmentation() },
        { name: 'selection-layer', extension: selectionLayerAugmentation() },
        { name: 'markdown-table', extension: markdownTableAugmentation(tableGridOptions(services)) },
        // Frontmatter wears the fenced-code panel over its own parse node — kept beside the
        // fence so the two block-panel constructs stay together.
        // In a Plain Folder a frontmatter block is the file's own text: no panel, no identity, and
        // no tidy into EtherPK's style, which would rewrite another tool's YAML.
        {
            name: 'frontmatter',
            extension: graphOnly(
                frontmatterAugmentation(
                    services.frontmatter ?? {
                        proposal: () => [],
                        documentName: () => null,
                        onEpisodeEnd: () => {},
                        onRestore: () => {},
                    },
                ),
            ),
        },
        // Help while editing the block: the tidy and the problem marks when an episode ends.
        { name: 'frontmatter-assist', extension: graphOnly(frontmatterAssist({ documentName: () => services.frontmatter?.documentName() ?? null })) },
        // Protected fences come BEFORE fence-render: an `etherpk-cipher` fence dispatches to no
        // renderer, and its widget must be the only thing that ever draws over that range.
        {
            name: 'protected-fence',
            extension: graphOnly(protectedFenceAugmentation({ isProtected: services.isProtectedDocument, backend: services.backend })),
        },
        // Rendered fences and inline maths dispatch to the registered renderers (ADR 0022).
        { name: 'fence-render', extension: fenceRenderAugmentation() },
        // Interactive fences: a widget that lives over its fence and changes its text, the Map
        // Block first (ADR 0118), drawn while no selection touches the fence, as a rendered fence is.
        { name: 'interactive-fence', extension: interactiveFenceAugmentation() },
        // Inline panels: a block an extension draws beneath a line that is not the document's text,
        // an Agent Chat opened with /Agent among them (ADR 0147).
        { name: 'inline-panels', extension: graphOnly(inlinePanelsAugmentation()) },
        // The line the end-of-document buttons start (ADR 0149), taken back out if the caret leaves it
        // untouched, unless an inline panel has come to hold it.
        { name: 'end-of-document', extension: endOfDocument() },
        { name: 'math-inline', extension: mathInlineAugmentation() },
        // Assets: images resolve through the store; asset links open a PDF and download the rest. Asset-link MUST precede
        // markdown-link, which skips any target the asset augmentation owns.
        {
            name: 'image-embed',
            extension: imageEmbedAugmentation({ resolveAsset, missingReason, remote: profile.remote }),
        },
        // A Plain Folder has no Assets: a link into an `assets` folder is a link to a file.
        { name: 'asset-link', extension: graphOnly(assetLinkAugmentation({ store })) },
        // A player under an audio or video line. The line itself stays the asset link above.
        {
            name: 'media-embed',
            extension: mediaEmbedAugmentation({ resolveAsset, missingReason }),
        },
        // A link between two files of a Plain Folder opens the file in a tab.
        {
            name: 'markdown-link',
            extension: markdownLinkAugmentation(profile.link),
        },
        { name: 'asset-drop', extension: assetDropAugmentation({ store }) },
        // Where each upload's reference will land, mapped through what is typed while the bytes are
        // in flight, with a placeholder at the end of its line (upload-places.ts).
        { name: 'upload-places', extension: uploadPlaces() },
        // A Plain Paste (the browser's paste-as-plain-text shortcut) is the text as it is: before every
        // other paste route, so no extension's fence or file upload reshapes it.
        { name: 'plain-paste', extension: plainPasteAugmentation() },
        { name: 'asset-paste', extension: assetPasteAugmentation({ store }) },
        // Text pasted alone on an empty line, which an extension's fence claims (`fromPaste`),
        // becomes that fence. Before rich-paste: a copied link often carries HTML beside its text.
        { name: 'paste-to-fence', extension: pasteToFenceAugmentation() },
        // After asset-paste: clipboard files with no plain text are that route's; HTML is this one's.
        { name: 'rich-paste', extension: richPasteAugmentation({ store }) },
        // Whichever route took a paste, the caret stays where it left it until the person moves it:
        // Chrome on Android moves the page's selection by itself straight after its own Paste.
        { name: 'paste-caret-guard', extension: pasteCaretGuard() },
        // `[[x]]` is plain text in a Plain Folder: its links are standard markdown links.
        {
            name: 'wikilink',
            extension: graphOnly(wikilinkAugmentation({
                isMissing: services.conceptIsMissing,
                indicators: services.conceptIndicators,
                onIndicatorsChanged: services.onConceptIndicatorsChanged,
                onOpen: services.openConcept,
                onOpenToTheRight: services.openConceptToTheRight,
                onOpenBelow: services.openConceptBelow,
                onLinksEdited: services.wikilinksEdited,
                // The link's buttons go into its menu as rows: the way to them from the keyboard.
                onContextMenu: withLinkActions(services.wikilinkContextMenu),
                // Restyle when the index catches up: an editor opened during the initial build
                // otherwise shows every link as missing until edited.
                onIndexUpdated: (listener) => services.graphIndex()?.onUpdated(listener) ?? (() => {}),
            })),
        },
        // Each link kept whole on a row: a box around it that moves to the next row whole and is
        // never split by another mark, so it is the outermost mark over a link (Prec.lowest inside).
        { name: 'wikilink-whole', extension: graphOnly(wikilinkWholeAugmentation()) },
        // Extensions' buttons after links to a concept (Flashcards' after `[[Flashcard]]`), as an
        // asset link's are drawn. Not in an editor holding part of a document: its lines are not the
        // document's, and the buttons name a line of it.
        { name: 'link-actions', extension: linkActionsFeature() },
        // The pointer cursor over every link kind above (and the caret cursor while the mod key is held).
        { name: 'link-cursor', extension: linkCursorAugmentation() },
        // Completions and the popovers they open, after the decorations they anchor to.
        {
            name: 'wikilink-completion',
            extension: graphOnly(wikilinkCompletion({
                concepts: () => services.graphIndex()?.allConcepts() ?? [],
                loading: () => services.graphIndex()?.isBuilding() ?? false,
            })),
        },
        // A Plain Folder's stand-in for it: the folder's files, offered while a link's destination is typed.
        { name: 'path-completion', extension: profile.pathCompletion },
        // Task tags are a graph's: `#P1` is text in a plain file.
        { name: 'task-tag-completion', extension: graphOnly(taskTagCompletion({ freeTags: () => services.graphIndex() })) },
        { name: 'slash-completion', extension: slashCompletion() },
        // Keys and values in the frontmatter, from EtherPK's list and the graph's index.
        { name: 'frontmatter-completion', extension: graphOnly(frontmatterCompletion({ properties: () => services.graphIndex() })) },
        {
            name: 'date-calendar',
            extension: graphOnly(dateCalendar({
                // The candidate snapshot already carries every concept the graph resolves,
                // so marking written days costs a filter over data the editor holds (ADR 0056).
                hasEntry: (iso) => resolvedConcepts().has(iso),
            })),
        },
        // The Table Size Picker: the insert-table Command's popover, a sibling of the calendar.
        { name: 'table-size-picker', extension: tableSizePicker() },
        // The concept picker: a Command's choice of concept at the caret (`/kanban`'s, ADR 0113).
        { name: 'concept-picker', extension: graphOnly(conceptPicker()) },
        // The YAML typing keys. After every popover that binds Enter or Tab while open (the
        // completions, the calendar, the size picker, the concept picker): all of them sit at the highest precedence,
        // where the earlier-registered keymap wins, so an open popover's keys come first.
        // A markdown file from elsewhere has frontmatter as often as a graph's (a site's posts). Its keys are YAML's, not a graph's.
        { name: 'frontmatter-keys', extension: frontmatterKeys() },
        // A line of guidance over an empty journal day or Draft, until the first keystroke.
        { name: 'placeholder', extension: placeholderAugmentation(services.placeholder) },
        // A refused edit reaches the user: after every filter that can refuse one.
        { name: 'edit-refusal', extension: editRefusalReporter(services.editRefused ?? (() => {})) },
        // Which document this editor shows and where, for a Command holding only the view
        // (`/kanban`), and the line a Task Detail was asked to show, followed through edits.
        { name: 'editor-document', extension: services.document ? editorDocument.of(services.document) : [] },
        // An editor inside a dialog: popups bounded by the window, no fold column, and a Question's
        // words at its box's edge; and the facet that tells a file link to leave out Open and Delete
        // (`in-dialog.ts`). A facet and themes, so its place in the list is free.
        { name: 'in-dialog', extension: inDialogFeature(services) },
        // An editor in a box too small to hold a popover, drawn under a transform: its popovers are
        // the page's. A facet and a configuration, so its place in the list is free.
        { name: 'popovers-over-page', extension: services.popoversOverPage ? popoversOverPage() : [] },
        // Read by the interactive fences, so a widget behind another tab lets go of what it holds.
        { name: 'on-screen', extension: editorOnScreen.init(() => services.onScreen?.() ?? true) },
        { name: 'line-anchor', extension: lineAnchor() },
        // The folds kept on the device for this document, put back when it opens (ADR 0191).
        // Not in an editor that shows part of a document (the Task Editor): a fold kept from the whole
        // document can start on a line the part hides, where it could not be opened.
        // Kept folds are keyed by a concept, which folds case. A Plain Folder's are keyed by the
        // file's path as it is spelled.
        { name: 'fold-persistence', extension: keepsFolds(services) ? foldPersistence(profile.foldKey) : [] },
        // After `wikilink`, `asset-link` and `spell-check`: their right-click menus claim the event on
        // their own targets, and the line menu takes the rest of the line. An editor inside a dialog
        // keeps the menu, whose rows there are about the words (`surface/context-menu.ts`).
        { name: 'line-menu', extension: services.bookmarks ? lineMenuAugmentation({ ...services.bookmarks, gutter: profile.textOnly }) : [] },
        { name: 'bookmarks', extension: bookmarksFeature(services, profile.textOnly) },
        // The Text Editor's line numbers, after the bookmarks, whose column stands before them.
        { name: 'line-numbers', extension: profile.lineNumbers },
        // A shown caret stays shown when the editor shrinks: a phone's soft keyboard opening. It
        // decorates nothing and filters nothing, so its place in the list is free.
        { name: 'keep-caret-visible', extension: keepCaretVisible() },
        // The layers follow the text when a pane's width moves a centred column sideways. Like the
        // keeper above it decorates nothing and filters nothing, so its place in the list is free.
        { name: 'column-shift', extension: columnShift() },
        // The last filter, so it runs first (filters run in reverse): every other filter reads the
        // selection an edit leaves, and none of them expects a range CodeMirror mapped backwards.
        { name: 'selection-order', extension: selectionOrder() },
        // The View's own hooks last: focus makes this editor the active one; updates keep the
        // Command Bar context, reading position and pending reveals in step.
        {
            name: 'view-hooks',
            extension: [
                EditorView.domEventHandlers({
                    focus(_event, view) {
                        services.onFocus(view)
                        return false
                    },
                }),
                EditorView.updateListener.of(services.onUpdate),
            ],
        },
    ]
    return wordsOnly(services, profile.kept(features))
}

/**
 * The features of the Question field, an editor of one Block's words (`oneBlock`, the Flashcard
 * Editor's Question and Create a Flashcard's): the words and what writes them, drawn, and nothing that
 * acts on a line or a Block (Editor Content Rules → The Question field, 2026-12-08). An allow-list, so
 * a feature added to the stack later stays out of the Question until it is named here, with why.
 */
export const QUESTION_FEATURES: ReadonlySet<string> = new Set([
    // The Block's own lines, its bullet and a hidden link kept and not drawn, and Enter moving on.
    'shown-range',
    // No edit before the document's text has arrived.
    'text-arriving',
    // A picture's line shows its markdown only while the field has the keyboard.
    'follow-keyboard',
    // The caret never rests in the columns of the hidden bullet.
    'caret-clamp',
    // A wrap key over selected words encloses them: `**`, `==`, `[[`.
    'wrap-selection',
    // The words' spelling, with its menu.
    'spell-check',
    // Bold, italic, highlights and code in the words.
    'markdown-format',
    // Lays the words out from the field's edge, a Continuation Line hung under the first line.
    'content-clamp',
    // The selection drawn over the words.
    'selection-layer',
    // Maths written in the words.
    'math-inline',
    // A picture, with its resize and rotate controls (no Open or Delete in a dialog).
    'image-embed',
    // A link to a file in the words, with Copy and Download.
    'asset-link',
    // A recording's player, a picture's kin.
    'media-embed',
    // A markdown link in the words.
    'markdown-link',
    // A file dropped or pasted is a link at the caret, as in the words of a line.
    'asset-drop',
    'asset-paste',
    // Pasted words, plain or from a page, and the caret left where the paste put it.
    'plain-paste',
    'rich-paste',
    'paste-caret-guard',
    // Wikilinks: drawn, opened, and completed as they are typed.
    'wikilink',
    'link-cursor',
    'wikilink-completion',
    'path-completion',
    // Tags in the words, completed after `#`.
    'task-tag-completion',
    // The `/` menu, offering only the rows that write words (`surface/command-menu.ts`).
    'slash-completion',
    // The Date Picker, which writes a date.
    'date-calendar',
    // A refused edit is said.
    'edit-refusal',
    // Which document the field shows, for the Commands and the menus.
    'editor-document',
    // Popups at full size, and the words at the box's edge.
    'in-dialog',
    // Popups held by the page, where the field is a Mind Map's Node: its box is too small for one.
    'popovers-over-page',
    // Whether the field is on screen, read by what lets go of resources behind another tab.
    'on-screen',
    // The Block followed through lines added above it.
    'line-anchor',
    // The menu of a right-click on the words: Paste, and spelling.
    'line-menu',
    // A caret kept in sight as the field shrinks.
    'keep-caret-visible',
    'column-shift',
    // A backwards range made forwards before the other filters read it.
    'selection-order',
    // The View's focus and update hooks.
    'view-hooks',
])

/** In the Question field, every feature not in {@link QUESTION_FEATURES} contributes nothing, under its own name. */
function wordsOnly(services: EditorExtensionServices, features: EditorFeature[]): EditorFeature[] {
    if (!services.oneBlock) return features
    return features.map((feature) => (QUESTION_FEATURES.has(feature.name) ? feature : { name: feature.name, extension: [] }))
}

/**
 * What a Plain Folder's profile gives the features that take an option from it, worked out once.
 * In a graph each is the feature's own default.
 */
function profileOptions({ plain, bookmarks, document }: EditorExtensionServices, path: () => string) {
    const all = (features: EditorFeature[]) => features
    if (!plain) return { kept: all, textOnly: false, lineNumbers: [] as Extension, remote: undefined, link: {}, pathCompletion: [] as Extension, foldKey: undefined }
    const textOnly = plain.textOnly(path())
    return {
        /** The file opens in the Text Editor (text-file.ts). */
        textOnly,
        /** Its line numbers, whose presses are a bookmark's where the editor has bookmarks. */
        lineNumbers: textOnly ? lineNumberGutter(bookmarks && document ? linePresses : {}) : [],
        /** A file in the Text Editor keeps only {@link TEXT_FILE_FEATURES}, the rest contributing nothing under their names. */
        kept: textOnly ? (features: EditorFeature[]) => features.map((feature) => (TEXT_FILE_FEATURES.has(feature.name) ? feature : { name: feature.name, extension: [] })) : all,
        remote: plain.remoteImages,
        link: { openRelative: (href: string, placement: LinkPlacement) => plain.openLink(path(), href, placement) },
        pathCompletion: pathCompletion({ suggest: (query) => plain.suggestPaths(path(), query) }),
        /** Kept folds are keyed by a concept, which folds case. A Plain Folder's are keyed by the file's path as it is spelled. */
        foldKey: (name: string) => `path:${name}`,
    }
}

/** What a press on a line number does in an editor with bookmarks: a finger's tap bookmarks the line, a right-click opens its menu. */
const linePresses = { press: { line: (view: EditorView, line: number) => void toggleBookmarkAtLine(view, line) }, menu: openLineMenuFromGutter }

/**
 * What a file in the Text Editor keeps (text-file.ts): the features that are about text in
 * an editor, not about markdown. The rest contribute nothing there, under the same names.
 */
const TEXT_FILE_FEATURES = new Set([
    'find-matches',
    'selection-layer',
    'placeholder',
    'edit-refusal',
    'editor-document',
    'on-screen',
    'line-anchor',
    'line-menu',
    'bookmarks',
    'line-numbers',
    'keep-caret-visible',
    'column-shift',
    'selection-order',
    'view-hooks',
])

/**
 * What the editor of a table's cell keeps (ADR 0205): the features of a line that make sense in
 * one cell. Links, marks and maths are drawn, a wikilink completes and opens, the Command Menu and
 * the Date Picker open at the caret, and spelling is checked. Everything about blocks, the outline,
 * the frontmatter, pictures, pasted files and the document as a whole is the document editor's.
 */
export const CELL_FEATURES: ReadonlySet<string> = new Set([
    'shown-range',
    'wrap-selection',
    'spell-check',
    'markdown-format',
    'math-inline',
    'asset-link',
    'markdown-link',
    'wikilink',
    'link-cursor',
    'wikilink-completion',
    'path-completion',
    'slash-completion',
    'date-calendar',
    'concept-picker',
    'editor-document',
    // A cell tapped low on a phone stays above the soft keyboard as it opens, as a line does.
    'keep-caret-visible',
])

/**
 * The features of the editor of a table's cell, from the same list and the same services as the
 * document editor's, so a link in a cell is drawn, completed and opened by the code that does it
 * on a line. It shows part of a document, so the Command Menu offers the rows that act on the text.
 */
export function cellEditorExtensions(services: EditorExtensionServices): Extension[] {
    const cell: EditorExtensionServices = {
        ...services,
        tableCell: true,
        partOfDocument: true,
        shownRange: undefined,
        placeholder: undefined,
        bookmarks: undefined,
        // An edited link is the document's: its editor sees the change and proposes the rename (wikilink.ts).
        wikilinksEdited: undefined,
        onFocus: () => {},
        onUpdate: () => {},
    }
    return editorFeatures(cell)
        .filter((feature) => CELL_FEATURES.has(feature.name))
        .map((feature) => feature.extension)
}

/**
 * What the Table Grid is given: how a cell's link is drawn, the editor of the cell being edited (a
 * line's features, and the View's focus hook on the document's editor), and the menus its handles raise.
 */
function tableGridOptions(services: EditorExtensionServices): MarkdownTableOptions {
    const options: MarkdownTableOptions = { isMissing: services.conceptIsMissing, indicators: services.conceptIndicators, menu: services.tableMenu }
    if (!services.tableCell) options.cell = { extensions: () => cellEditorExtensions(services), onFocus: services.onFocus }
    return options
}

/** What an editor inside a dialog draws differently (`in-dialog.ts`); nothing elsewhere. */
function inDialogFeature(services: EditorExtensionServices): Extension {
    return services.inDialog ? inDialog(services.oneBlock !== undefined) : []
}

/**
 * The bookmarks, in an editor of a document's lines. None in a dialog: a bookmark names a line of the
 * document, which the dialog's editor shows only part of, and the Sidebar it opens is behind the dialog
 * (2026-12-08).
 */
function bookmarksFeature(services: EditorExtensionServices, gutter: boolean): Extension {
    if (!services.bookmarks || !services.document || services.inDialog) return []
    return bookmarksAugmentation({ ...services.bookmarks, gutter })
}

/** Whether an editor keeps its folds on the device: one showing a whole document, not a part of one. */
function keepsFolds(services: EditorExtensionServices): boolean {
    return services.document !== undefined && !services.shownRange && !services.partOfDocument
}

/**
 * What part of a document the editor shows: a run (`shownRange`), a part held until it is written
 * (`partOfDocument`), or the whole; with a field of one Block (ADR 0224), whose Enter moves on, and
 * in a Mind Map's Node editor the guard that keeps the caret out of a written id (ADR 0238).
 */
export function shownPart(services: EditorExtensionServices): Extension {
    const part = services.shownRange ? [shownRange(services.shownRange)] : services.partOfDocument ? [showsPart()] : []
    // The id's guard first. Filters run from the last registered back, so its caret filter, `Prec.highest`
    // as the shown run's own is, then runs after the run's: the run puts a caret that left it at its
    // end, which is past the id. Its other filters run after the field's one-line filter, on the text
    // that filter leaves.
    const guard = services.guardWrittenIds ? [writtenIdGuard()] : []
    return services.oneBlock ? [...guard, ...part, oneBlock(services.oneBlock, { breaks: services.oneBlockBreaks })] : [...guard, ...part]
}

/** The flat extension list `createDocumentEditor` loads. */
export function editorExtensions(services: EditorExtensionServices): Extension[] {
    return editorFeatures(services).map((feature) => feature.extension)
}
