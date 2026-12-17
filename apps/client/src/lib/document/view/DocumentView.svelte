<script module lang="ts">
    // Process-wide mount ordinal — the remount oracle. Mirrors DevView's
    // mount-counter: the lifecycle test asserts it does NOT increment when the
    // View goes inactive and back, which a text assertion alone cannot prove
    // (the in-memory store retains flushed edits, so a remount would re-seed them).
    let mountCount = 0
    /** Gives each tab's Match List an id the find box's list switch can name. */
    let matchLists = 0
</script>

<script lang="ts">
    /**
     * The `document` View: a CodeMirror editor over the active store's document
     * for this ViewRef's target. Mounted by the Layout (and the /dev/editor
     * harness). CodeMirror is bound to the backend, which owns the text.
     */
    import { Transaction } from '@codemirror/state'
    import { EditorView } from '@codemirror/view'
    import { mount, onDestroy, onMount, unmount, untrack } from 'svelte'

    import { dev } from '$app/env'
    import LoadingSweep from '#lib/components/LoadingSweep.svelte'
    import { viewKey, type ViewRef, type ViewVisibility } from '#lib/layout/index.js'
    import { NOTICE_AUTO_DISMISS_MS } from '#lib/notice-dismissal.js'
    import { registerPositionAdapter, tryGetActiveReadingPositions } from '#lib/navigation/index.js'
    import { type EditorLine, openContextMenu, tryGetActiveCommandRegistry, tryGetActiveEventBus } from '#lib/surface/index.js'
    import { DOCUMENT_OPEN_BELOW, DOCUMENT_OPEN_TO_THE_RIGHT } from '../commands/document-commands'
    import { iconSvg } from '#lib/surface/icons.js'

    import { setActiveDocument } from '../active-document'
    import {
        canCreateDocuments,
        createDraftDocument,
        promoteDraft,
        type DraftDocument,
    } from '../draft'
    import { tryGetActiveAssetStore } from '../active-asset-store'
    import { clearActiveEditorView, getActiveEditorView, setActiveEditorView } from '../active-editor'
    import { markEditorTornDown, recordEditorSuccessor } from './editor-succession'
    import { refreshEditorContext } from '../editor-context.svelte'
    import { initEditorFont } from '../editor-font'
    import { getActiveDocumentStore } from '../active-store'
    import { getActiveGraphIndex } from '../backlinks'
    import { draftConceptNowExists } from '../draft-presence'
    import { holdOpenDraft, isOpenDraft } from '../open-drafts'
    import { partUnopenable } from '../part-unopenable'
    import { getActiveGraphSettings } from '../active-graph-settings'
    import { journalTemplateFor } from '../templates/journal-template'
    import { templateBodyOf, type TemplateSnapshot } from '../templates/template-page'
    import { msUntilNextLocalMidnight, todayISO } from '../calendar/month-grid-core'
    import { isJournalConcept } from '../journal-concept'
    import { placeholderText } from '../placeholder-text'
    import { conceptIsMissing, conceptIndicators, onConceptIndicatorsChanged, openConcept } from '../open-concept'
    import { documentBody } from '../protection/cipher-fence'
    import { frontmatterLineOffset, type RevealRequest, subscribeReveal, takeReveal } from '../reveal'
    import { DocumentNotFoundError, type DocumentStore, type EditorDocument } from '../types'
    import { currentWorkspaceServices, type ProtectionControls } from '#lib/workspace/workspace-services.js'
    import { createDocumentEditor, type DocumentEditor, type DocumentEditorOptions } from './cm-document'
    import { carryFrom, carryInto, type EditorCarry } from './editor-carry'
    import { cellEditorOf } from './augmentations/table-cell-editor'
    import { documentTextOf, documentViewOf, editorHasKeyboard } from './table-cell'
    import type { ShownRangeOf } from './shown-range'
    import { STUCK_LOAD_MESSAGE, stuckLoadLimit } from './stuck-load'
    import { editorWaits, endTextWait as textWaitOver, waitingForText as editorWaitsForText } from './text-arriving'
    import { caretBesideFence } from './augmentations/interactive-fence'
    import { lineMenuActions } from './augmentations/link-actions'
    import { guardsWrittenIds } from './augmentations/written-id'
    import { commandBeingTyped, commandMenuOpen, resumeCommand } from './augmentations/slash-complete'
    import { frontmatterIdentityTick } from './augmentations/frontmatter'
    import { carrySpellCheck, spellCheckChanged } from './augmentations/spell-check'
    import { analysisFor } from './analysis/editor-analysis'
    import { anchoredLine, anchorLine } from './line-anchor'
    import { type EditorExtensionServices, editorExtensions } from './editor-extensions'
    import { type EditRefusal, refusalNotice } from './edit-refused'
    import { applyEditorPosition, editorPosition, placeSelection, type RevealAlign, revealEditorPosition } from './view-position'
    import { templateAsNewText } from './template-insert'
    import { createHeldReveal } from './held-reveal'
    import { topOfBody } from './top-of-body'
    import { setEditorOnScreen } from './editor-on-screen'
    import DocumentBacklinks from './DocumentBacklinks.svelte'
    import FindBox from './FindBox.svelte'
    import MatchList from './MatchList.svelte'
    import { FindController } from '../find/find-controller'
    import { FIND_REQUEST, FIND_TARGET_GONE, FIND_TEXT_CHANGED, type FindRequestDetail } from '../find/find-events'
    import { findSession } from '../find/find-session'
    import { fenceInText, isProtectedDocumentFacet } from './augmentations/protected-fence'
    import { protectedViews } from '#lib/document/protection/protected-in-view.js'
    import { editorDocument } from './editor-document'
    import { prefersMobileLayout } from '#lib/layout/breakpoint.js'
    import { isApplePlatform } from '#lib/surface/index.js'
    import EndOfDocument from './EndOfDocument.svelte'
    import { type EndKind, roomBelowCaret, startAfterCaret, startAtEnd } from './end-of-document'
    import { bodyWritable } from './body-writable'
    import DocumentViewSelf from './DocumentView.svelte'
    import JournalRoll from './JournalRoll.svelte'
    import JournalPanels from './JournalPanels.svelte'
    import { JOURNAL_ROLL_ATTRIBUTE } from './journal-roll-dom'
    import { followReadingPoint } from './reading-point'
    import { readOnlyFile } from './read-only-file'
    import { handleEventsBelowText } from './below-text-events'
    import { DOCUMENT_BACKLINKS_ATTRIBUTE } from './document-backlinks'
    import type * as Y from 'yjs'

    // `ytext` opts the editor into the collaborative buffer (Server engine / ADR 0010
    // gate): the Y.Text becomes the source of truth via y-codemirror.next.
    let {
        view: viewProp,
        ytext,
        panelId,
        embedded: embeddedProp = false,
        rolled: rolledProp = false,
        revealAt,
        visibility: visibilityProp,
        shownRange: shownRangeProp,
        findable: findableProp = false,
        onopenintab,
        oncaret,
        source: sourceProp,
        oneBlock: oneBlockProp,
        oneBlockBreaks: oneBlockBreaksProp = false,
        guardWrittenIds: guardWrittenIdsProp = false,
        popoversOverPage: popoversOverPageProp = false,
        inDialog: inDialogProp = false,
    }: {
        view: ViewRef
        ytext?: Y.Text
        panelId?: string
        /**
         * Shown inside another View rather than as a Pane's own tab: a [[Kanban Board]]'s
         * [[Task Detail]] (ADR 0113), beside which the document's own tab may be open. It keeps
         * none of a tab's bookkeeping: no [[Reading Position]], no position adapter, no share of
         * the reveals addressed to its document, and it becomes the active editor only on focus.
         */
        embedded?: boolean
        /**
         * An older day loaded in a [[Journal Roll]] beneath a journal tab's entry (ADR 0136): an
         * editor at its natural height, scrolled by the tab's scroller, with its own backlinks. Like
         * an embedded editor it keeps none of a tab's bookkeeping (no Reading Position, no reveals,
         * no Draft, no Lock button) and becomes the active editor only on focus.
         */
        rolled?: boolean
        /** Embedded only: the body line (0-based) put at the top when it opens. */
        revealAt?: number
        /**
         * Embedded only: the editor is in a dialog (the Flashcard Editor, the Task Editor), so it
         * draws no buttons after links, whose views would open behind the dialog.
         */
        inDialog?: boolean
        /**
         * Embedded only: show just the lines this finds, and keep the person's edits inside them
         * (`shown-range.ts`): the [[Task Editor]]'s description and comments (ADR 0170). It may read
         * the line `revealAt` names, which the editor anchors and follows through edits instead of
         * revealing it.
         */
        shownRange?: ShownRangeOf
        /**
         * Embedded only: the host is a Pane's own tab, a [[Block View]] (ADR 0209), so this View hosts
         * a find box as a tab's document does. Find reads only the lines `shownRange` shows.
         */
        findable?: boolean
        /**
         * With `shownRange`: open the whole document in a tab, where an edit this editor refuses can
         * be made. A refused edit's notice offers it as **Open in tab** (`edit-refused.ts`). The host
         * does the opening, since it may have to close first (the Task Editor is a dialog).
         */
        onopenintab?: () => void
        /** Called with the caret's line, 0-based from the top of the file, as it moves and as the text changes. */
        oncaret?: (line: number) => void
        /**
         * Embedded only: the document to edit, in place of the one the store opens for the View's
         * target. The Task Editor writes a new task's description in one held in memory until the
         * task is created (ADR 0170). It has no content to wait for, and is never a Draft.
         */
        source?: EditorDocument
        /**
         * Embedded only: the editor holds one Block (`one-block.ts`, ADR 0224), such as the Question
         * of a Flashcard. Enter calls this, the host's move to its next field, and writes nothing,
         * and so does Shift+Enter, unless `oneBlockBreaks`.
         */
        oneBlock?: () => void
        /** With `oneBlock`: Shift+Enter adds a Continuation Line. A Mind Map's Node editor. */
        oneBlockBreaks?: boolean
        /** Embedded only: hide a Mind Map's written ids and keep the caret out of them (`written-id.ts`): a Node's editor. */
        guardWrittenIds?: boolean
        /**
         * Embedded only: the editor's popovers are held by the page and bounded by the window
         * (`popoversOverPage`, `popover-menu.ts`), for an editor in a box too small to hold one and
         * drawn under a transform: a Mind Map's Node editor.
         */
        popoversOverPage?: boolean
        /**
         * Whether this View is on screen (view-visibility.ts), which every presenter passes, and a
         * Kanban Board passes on to its Task Detail. The editor is told (editor-on-screen.ts), so a
         * map in it lets its WebGL context go while the tab is behind another. Absent, the editor
         * is always on screen.
         */
        visibility?: ViewVisibility
    } = $props()

    /** Fixed for the View's life, as its ref is. */
    const embedded = untrack(() => embeddedProp)
    /** Fixed for the View's life, as its ref is. */
    const rolled = untrack(() => rolledProp)
    /**
     * A Pane's own tab, neither embedded nor rolled: it keeps a [[Reading Position]], takes the
     * reveals addressed to its document, may be a [[Draft]], and on a journal day carries a roll.
     */
    const ownsTab = !embedded && !rolled
    /** Hosts a find box: a tab's own document, or an embedded editor its host says is a tab's (a Block View). */
    const hostsFind = ownsTab || (embedded && untrack(() => findableProp))
    /** Fixed for the View's life: a presenter hands a View one visibility object. */
    const visibility = untrack(() => visibilityProp)
    /** Fixed for the View's life: the part shown, and the document held in place of the store's. */
    const shownRangeOf = untrack(() => (embeddedProp ? shownRangeProp : undefined))
    const source = untrack(() => (embeddedProp ? sourceProp : undefined))
    /** Fixed for the View's life: a field holds one Block or it does not. Called through, so the host's latest is used. */
    const oneBlockField = untrack(() => (embeddedProp && oneBlockProp ? () => oneBlockProp?.() : undefined))
    /** Fixed for the View's life: the editor is in a dialog or it is not. */
    const inDialog = untrack(() => embeddedProp && inDialogProp)
    /** Embedded: the line last shown, which a remount (protection changing) shows again. */
    let embeddedLine = untrack(() => revealAt)

    /**
     * This View's ViewRef, **captured at construction**.
     *
     * A Svelte prop is a live getter back into the parent's expression, and this component
     * reads its ref outside the render pass: at mount, from store and index callbacks, and —
     * the one that bites — from `onDestroy`, where the Reading Position is written under
     * `viewKey(view)`. By then the parent has already moved on. The mobile presenter renders
     * `view={activeMain.view}` straight off the layout model, so closing the LAST tab left
     * `activeMain` undefined and the teardown read threw out of Svelte's destroy pass,
     * wedging the presenter — nothing mounted into it again until a reload (live, mobile,
     * 2026-09-09). Closing a tab with others still open was quieter but no better: the
     * departing editor wrote its Reading Position under the INCOMING tab's key.
     *
     * Capturing is not a workaround but the contract both presenters already keep — the
     * dockview adapter mounts each panel with a fixed ViewRef and never updates it, and the
     * mobile presenter re-keys on `panelId` precisely because a View reads its target once.
     */
    const view = untrack(() => viewProp)
    /**
     * The editor's plain profile, when this View is in a [[Plain Folder]]'s workspace (ADR 0194).
     * `view.target` is then a file's path. Read once: a workspace serves one folder or one graph for
     * its whole life.
     */
    const plainProfile = currentWorkspaceServices()?.plain
    /**
     * Where this View's pasted and dropped files go: the graph's Asset Store, or in a Plain Folder
     * a store of this file's own, which keeps them near it.
     */
    /**
     * The file is in the Text Editor: no outliner, no markdown, and no button that would start a
     * bullet. Read again when the person switches the file's editor (`reopen`).
     */
    let textFile = $state(plainProfile?.textOnly(view.target) ?? false)
    /** The file's name, which says which language's colours it gets there (text-file.ts). */
    const fileName = view.target.slice(view.target.lastIndexOf('/') + 1)
    /** What the editor being replaced hands to the next one, while a switch of editors mounts it. */
    let carried: EditorCarry | undefined
    const assetStoreHere = () => (plainProfile ? plainProfile.assets(view.target) : tryGetActiveAssetStore())

    let host = $state<HTMLDivElement>()
    /**
     * Whether the mounted document's content has arrived. Until it has, an empty editor is not an
     * empty document, and no hint is shown: "Type to start" over a day that has text would be a lie.
     * Nor are the buttons after the text, which would write into a document still loading. Set by the
     * seed that belongs to the current mount only (`seedToken`).
     */
    let contentReady = $state(false)
    /** Whether the editor's body takes edits (`bodyWritable`), refreshed as its text and the lock change. */
    let endWritable = $state(false)
    /**
     * The [[Backlink]]s beneath the text (ADR 0135), in the editor's scroller after its content, so
     * they scroll with the text without being part of it. Mounted once for the View's life into a
     * holder of their own, and the holder is put into each editor's scroller as it is built (a
     * [[Draft]] promotion and a protection change build a new one): the references the first
     * keystroke of a Draft promotes under do not blink out and back while the new editor asks the
     * index again. The holder is `display: contents`, so the section is the scroller's flex item.
     * None when embedded: a [[Task Detail]] shows one task, not a document's references.
     */
    let backlinksHolder: HTMLDivElement | undefined
    let backlinksSection: ReturnType<typeof mount> | undefined
    /** Whether the section is drawn: it has backlinks, or failed to load them. */
    let backlinksDrawn = $state(false)
    /**
     * The [[Journal Panel]]s beneath a journal tab's entry and above its backlinks (ADR 0120,
     * amended 2026-10-12),
     * mounted and moved from editor to editor as the backlinks are. Only on a tab of a journal day,
     * never on a day of its roll.
     */
    let panelsHolder: HTMLDivElement | undefined
    let panelsSection: ReturnType<typeof mount> | undefined
    /** Whether any panel draws something. */
    let panelsDrawn = $state(false)
    /**
     * The [[Journal Roll]] beneath a journal tab's entry and its backlinks (ADR 0136), mounted and
     * moved from editor to editor the same way. Only on a tab of a journal day.
     */
    let rollHolder: HTMLDivElement | undefined
    let rollSection: ReturnType<typeof mount> | undefined
    /** Whether the roll draws anything: a bar, or loaded days. */
    let rollDrawn = $state(false)
    /**
     * Whether the two new line buttons show in their row at the tab's foot (ADR 0149, ADR 0168): on
     * a tab's own document while its body takes edits and its content is in. Not in an embedded
     * editor, where a [[Task Detail]] shows one task, and not on a Journal Roll's older days, whose
     * presses come through the tab's pair.
     */
    const endShown = $derived(ownsTab && endWritable && contentReady && !textFile)
    /** The row's measured height, which the Lock button and a refused edit's reason sit above. */
    let endButtonsHeight = $state(0)
    /** Something is drawn beneath the text, so the text gives up its full pane height. */
    const belowTextDrawn = $derived(panelsDrawn || backlinksDrawn || rollDrawn)
    /** Set once the View is gone, so a remount still on its way (a Draft promotion) builds nothing. */
    let destroyed = false

    /**
     * What this View's mode adds to the feature stack, which is the same for every mode. An older
     * day in a Journal Roll carries the reader's position through its edits (reading-point.ts). A
     * caret moved into view stays a few lines clear of the pane's foot (ADR 0168), in a tab's own
     * editor and an older day's alike, which the tab's scroller scrolls.
     */
    const modeExtensions = [
        ...(rolled ? [followReadingPoint] : []),
        ...(embedded ? [] : [roomBelowCaret]),
        // A file that cannot be edited safely is shown, and takes no edit (ADR 0196).
        ...(plainProfile?.readOnly(view.target) ? [readOnlyFile()] : []),
    ]

    /**
     * A new line button was pressed. With the caret in an editor of this tab (its own document or an
     * older day in its Journal Roll), the new line goes after the caret's block there: the buttons
     * keep the editor's focus through the press. With none, it goes at the end of the tab's own
     * document. Either way the editor then has the keyboard.
     */
    function startNewLine(kind: EndKind): void {
        const focused = editorAt(document.activeElement)
        if (focused && editorHasKeyboard(focused) && host?.contains(focused.dom) && bodyWritable(focused.state)) {
            startAfterCaret(focused, kind)
            focused.focus()
            return
        }
        const cm = editor?.view
        if (!cm || !bodyWritable(cm.state)) return
        startAtEnd(cm, kind)
        cm.focus()
    }

    /** Put the panels after `scroller`'s content, mounting them the first time. */
    function placeJournalPanels(scroller: HTMLElement): void {
        if (!ownsTab || plainProfile || !isJournalConcept(view.target)) return
        if (!panelsHolder) {
            panelsHolder = document.createElement('div')
            panelsHolder.style.display = 'contents'
            panelsSection = mount(JournalPanels, {
                target: panelsHolder,
                props: {
                    day: view.target,
                    panelId,
                    visibility,
                    ondrawnchange: (drawn: boolean) => (panelsDrawn = drawn),
                },
            })
        }
        scroller.appendChild(panelsHolder)
    }

    function unmountJournalPanels(): void {
        if (panelsSection) void unmount(panelsSection)
        panelsSection = undefined
        panelsHolder?.remove()
        panelsHolder = undefined
        panelsDrawn = false
    }

    /** Put the section after `scroller`'s content, mounting it the first time. */
    function placeBacklinks(scroller: HTMLElement): void {
        if (embedded || plainProfile) return
        if (!backlinksHolder) {
            backlinksHolder = document.createElement('div')
            backlinksHolder.style.display = 'contents'
            backlinksSection = mount(DocumentBacklinks, {
                target: backlinksHolder,
                props: {
                    concept: view.target,
                    visibility,
                    sourcePanelId: panelId,
                    ondrawnchange: (drawn: boolean) => (backlinksDrawn = drawn),
                },
            })
        }
        scroller.appendChild(backlinksHolder)
    }

    function unmountBacklinks(): void {
        if (backlinksSection) void unmount(backlinksSection)
        backlinksSection = undefined
        backlinksHolder?.remove()
        backlinksHolder = undefined
        backlinksDrawn = false
    }

    /** Put the roll after the backlinks in `scroller`, mounting it the first time, and hand it the scroller. */
    function placeRoll(scroller: HTMLElement): void {
        if (!ownsTab || plainProfile || !isJournalConcept(view.target)) return
        if (!rollHolder) {
            rollHolder = document.createElement('div')
            rollHolder.style.display = 'contents'
            rollSection = mount(JournalRoll, {
                target: rollHolder,
                props: {
                    anchor: view.target,
                    day: DocumentViewSelf,
                    panelId,
                    visibility,
                    ondrawnchange: (drawn: boolean) => (rollDrawn = drawn),
                },
            })
        }
        scroller.appendChild(rollHolder)
        ;(rollSection as { attach?: (scroller: HTMLElement) => void } | undefined)?.attach?.(scroller)
    }

    /**
     * The tab's position to keep, no deeper than the top of its roll. The roll is not remembered
     * (ADR 0136), so a position among its days would come back past the end of what the tab holds.
     */
    function tabPosition(cm: EditorView): ReturnType<typeof editorPosition> {
        const position = editorPosition(cm)
        const roll = rollHolder?.querySelector<HTMLElement>(`[${JOURNAL_ROLL_ATTRIBUTE}]`)
        if (roll?.isConnected) position.scrollTop = Math.min(position.scrollTop, roll.offsetTop)
        return position
    }

    function unmountRoll(): void {
        if (rollSection) void unmount(rollSection)
        rollSection = undefined
        rollHolder?.remove()
        rollHolder = undefined
        rollDrawn = false
    }
    let mountIndex = $state(0)
    // True while the document's backing content is still loading (a Server Backend cache
    // seed queued behind the background materialisation walk) — the editor would otherwise
    // sit silently empty, which reads as "my notes are gone" (live, 2026-07-28).
    let seeding = $state(false)
    /**
     * True from mounting until the store's `whenReady` settles, whether the content arrived or
     * failed to: a change heard meanwhile is that content arriving, not an edit (held-reveal.ts).
     */
    let contentArriving = false
    let seedToken: object | undefined
    /** Pushes the hint's words into the mounted editor (placeholder.ts). */
    let showPlaceholder: ((text: string | null) => void) | undefined
    let seedShowTimer: ReturnType<typeof setTimeout> | undefined
    /**
     * The editor has waited `STUCK_LOAD_MS` for its text (`stuck-load.ts`): the loading state says so,
     * with Try again where the store can read the file once more (`canReadAgain`).
     */
    let stuck = $state(false)
    let canReadAgain = $state(false)
    let stuckTimer: ReturnType<typeof setTimeout> | undefined
    // True while a cache seed is outstanding, and set when the workspace asked for the caret
    // before it landed — see focusIfEmpty.
    let seedPending = false
    let focusWhenSeeded = false
    let editor: DocumentEditor | undefined
    let doc: EditorDocument | undefined

    /** The editor line under a point, for a menu raised on something within the line. */
    function editorLineAt(x: number, y: number): EditorLine | undefined {
        const cm = editor?.view
        const pos = cm?.posAtCoords({ x, y })
        // A Mind Map's Node editor gives a menu no line, and so none of the line's rows: its line is a Node.
        if (!cm || pos === null || pos === undefined || guardsWrittenIds(cm.state)) return undefined
        const line = cm.state.doc.lineAt(pos)
        return { concept: view.target, panelId, line: line.number, text: line.text }
    }

    /**
     * The graph's lock control, for the pane's own Lock button. Raw and re-read on every lock
     * event, for the sidebar's reasons: `status` is a rune getter underneath, and the record is
     * read off the graph-open critical path so this View can mount before it has landed.
     */
    let protection = $state.raw<ProtectionControls | undefined>(currentWorkspaceServices()?.protection)
    /**
     * This View's say in whether a Protected Document is on screen (ADR 0246): a graph whose key
     * is held stays shown while one is, whichever Pane the caret is in, and is masked once none
     * is. Asked whenever the answer may have changed, since the store's text decides whether the
     * document is protected and no rune follows it: the tab comes to the front or goes behind,
     * the document mounts or its text arrives, a lock transition, the View unmounts.
     */
    // On screen first: reading whether the document is protected parses its text, and only the
    // few tabs in front need ask.
    const onScreenWatch = protectedViews.watch(() => !destroyed && (visibility?.onScreen ?? true) && isProtectedNow())
    /**
     * The pane floats a Lock button while the key is held, on EVERY document View - a Protected
     * Document, an ordinary page, a Draft over nothing. The key is graph-wide (ADR 0058), so
     * "am I unlocked?" is a question about the graph, not the page in front of you, and the
     * nudge to lock before walking away is most useful on the page you wandered off to after
     * reading the protected one. It first showed only over protected documents, which hid the
     * unlocked state exactly where the user had stopped looking at it. Masked counts as held -
     * the sidebar control reads "Unlocked · Lock now" in the same state, and this does the same.
     */
    const showLock = $derived(!rolled && (protection?.status === 'unlocked' || protection?.status === 'masked'))

    /**
     * [[Find and Replace]] (ADR 0153), on a tab's own View only: the box over its top right and the
     * [[Match List]] at its foot. A Journal Roll's older days are editors inside this View, so the
     * box finds in whichever of them the caret is in. A request from any of them bubbles up to this
     * View's root, the find host (`find-events.ts`), so neither the keys nor the editors need to
     * know which View that is.
     */
    const findController = hostsFind
        ? new FindController({
              session: findSession(),
              layout: () => (prefersMobileLayout() ? 'phone' : 'desktop'),
              replaceRenames: () => {
                  const service = currentWorkspaceServices()?.findReplace
                  return service ? (request) => service.replace(request) : null
              },
              writable: (state) => bodyWritable(state),
              bodyLocked: (state) => fenceInText(state.doc),
              protectedDocument: (state) => state.facet(isProtectedDocumentFacet)(),
              // An older day hidden from the roll takes its editor's DOM with it.
              alive: (target) => (target as EditorView).dom.isConnected,
              fallback: () => editor?.view ?? null,
              documentOf: (target) => (target as EditorView).state.facet(editorDocument)?.concept ?? null,
              undoKey: isApplePlatform() ? '⌘Z' : 'Ctrl+Z',
              // A version of the document before a replace-all rewrites it (ADR 0184). Only a synced
              // graph has Version History.
              beforeReplaceAll: (target) => {
                  const concept = (target as EditorView).state.facet(editorDocument)?.concept
                  if (concept) currentWorkspaceServices()?.versions?.recordBefore(concept, 'before_replace_all')
              },
          })
        : null
    let find = $state.raw(findController?.snapshot ?? null)
    const detachFind = findController?.subscribe(() => (find = findController.snapshot))
    const findListId = `document-matches-${++matchLists}`
    /** The Match List's height while it shows, which lifts the Lock button and the refusal above it. */
    let matchListHeight = $state(0)
    const matchListShown = $derived(!!find?.open && find.listShown)

    /** The document editor an element is in, or null. In a table's cell that is the editor whose table holds the cell. */
    function editorAt(element: EventTarget | null): EditorView | null {
        const dom = element instanceof Element ? element.closest('.cm-editor') : null
        const found = dom instanceof HTMLElement ? EditorView.findFromDOM(dom) : null
        return found ? documentViewOf(found) : null
    }

    /**
     * Make this View's root the find host: it answers the requests the keys and the editors in it
     * send, works the matches out again as the text changes (never inside the editor's own update),
     * lets an editor that goes away go, and follows the caret into another of its editors.
     */
    function findHost(root: HTMLElement): () => void {
        const controller = findController
        if (!controller) return () => {}
        let refresh: ReturnType<typeof setTimeout> | undefined
        const onRequest = (event: Event) => {
            const detail = (event as CustomEvent<FindRequestDetail>).detail
            event.preventDefault()
            event.stopPropagation()
            // The editor the request came from, when it came from one. From the box or the list,
            // find stays where it is.
            const from = detail.view ?? editorAt(event.target)
            const own = editor?.view ?? null
            if (detail.action === 'close') return controller.close({ focusEditor: true })
            const where = from ?? controller.target ?? own
            if (!where) return
            if (detail.action === 'open' || detail.action === 'open-replace') {
                return controller.open(where, { replace: detail.action === 'open-replace' })
            }
            // F3 and F4 with the box closed open it, on the match nearest the caret.
            if (!controller.snapshot.open) return controller.open(where, { replace: false })
            if (from) controller.retarget(from)
            if (detail.action === 'next') controller.next()
            else if (detail.action === 'previous') controller.previous()
            else if (detail.action === 'next-line') controller.nextLine()
            else controller.previousLine()
        }
        // At most every 150 ms while the text changes, rather than 150 ms after it stops: another
        // member typing steadily would otherwise keep the matches from ever being worked out again.
        // The marks and the positions the box acts on follow every change meanwhile (find-highlight.ts).
        const onTextChanged = () => {
            refresh ??= setTimeout(() => {
                refresh = undefined
                controller.textChanged()
            }, 150)
        }
        const onTargetGone = (event: Event) => controller.targetGone((event as CustomEvent<{ view: EditorView }>).detail.view)
        const onFocusIn = (event: FocusEvent) => {
            if (!controller.snapshot.open) return
            const cm = editorAt(event.target)
            if (cm) controller.retarget(cm)
        }
        root.addEventListener(FIND_REQUEST, onRequest)
        root.addEventListener(FIND_TEXT_CHANGED, onTextChanged)
        root.addEventListener(FIND_TARGET_GONE, onTargetGone)
        root.addEventListener('focusin', onFocusIn)
        return () => {
            clearTimeout(refresh)
            root.removeEventListener(FIND_REQUEST, onRequest)
            root.removeEventListener(FIND_TEXT_CHANGED, onTextChanged)
            root.removeEventListener(FIND_TARGET_GONE, onTargetGone)
            root.removeEventListener('focusin', onFocusIn)
        }
    }

    /** Live answer from the mounted document: protection is added and removed while it is open. */
    function isProtectedNow(): boolean {
        return (doc as { isProtected?: boolean } | undefined)?.isProtected ?? false
    }
    /**
     * Width of the editor's vertical scrollbar, in px, when one is showing. The Lock button's
     * right inset adds it, so the button keeps its margin from the text rather than sitting flush
     * against (or under) a classic scrollbar on a long document. Zero for overlay scrollbars
     * and short documents. Measured, because CSS cannot ask whether a scrollbar is painted.
     */
    let scrollbarInset = $state(0)
    let scrollbarObserver: ResizeObserver | undefined

    /**
     * Watch the scroller's content box: it narrows by exactly the scrollbar's width when one
     * appears, which is the one moment the inset changes. A ResizeObserver reports the content
     * box, so it fires for that even though the scroller's outer size is unchanged.
     */
    function observeScrollbar(scroller: HTMLElement): void {
        scrollbarObserver?.disconnect()
        const measure = () => {
            const inset = scroller.offsetWidth - scroller.clientWidth
            if (inset !== scrollbarInset) scrollbarInset = inset
        }
        if (typeof ResizeObserver === 'undefined') {
            measure()
            return
        }
        scrollbarObserver = new ResizeObserver(measure)
        scrollbarObserver.observe(scroller)
    }
    /** Whether the live editor is bound to a `Y.Text` — decided once, at mount. */
    let collabBound = false
    /**
     * The id of the document this editor is bound to, when the store can say (a Server Backend,
     * and a Folder graph's open document).
     * Watched so the tab follows its name when that document leaves it (`followMovedName`).
     */
    let boundDocId: string | undefined
    let unsubscribe: (() => void) | undefined
    let detachEditorListeners: (() => void) | undefined
    let detachBelowText: (() => void) | undefined
    let detachPositionAdapter: (() => void) | undefined
    let detachScrollReport: (() => void) | undefined
    let reportTimer: ReturnType<typeof setTimeout> | undefined
    // The debounced Reading-Position reporter; the CM updateListener extension is
    // built before it exists, hence the indirection.
    let reportPosition: (() => void) | undefined
    let detachRetry: (() => void) | undefined
    let releaseDocument: (() => void) | undefined
    let mountError = $state<string | null>(null)
    /**
     * The reason a guard refused the last edit, while its notice is showing. A keystroke that
     * does nothing reads as a broken editor, so the refusal is said in a strip at the foot of
     * the pane - never a dialog, since the commonest trigger is a habitual Backspace and focus
     * must stay in the editor. It clears on the next edit the editor accepts (the user has moved
     * on), on Dismiss, or after the shared notice delay; a repeat refusal restarts the delay.
     */
    let editRefusal = $state.raw<EditRefusal | null>(null)
    /** What the notice says for the refusal showing. */
    const refusal = $derived(editRefusal ? refusalNotice(editRefusal) : null)
    let refusalTimer: ReturnType<typeof setTimeout> | undefined

    function showRefusal(reason: EditRefusal): void {
        editRefusal = reason
        if (refusalTimer) clearTimeout(refusalTimer)
        refusalTimer = setTimeout(clearRefusal, NOTICE_AUTO_DISMISS_MS)
    }

    function clearRefusal(): void {
        if (refusalTimer) clearTimeout(refusalTimer)
        refusalTimer = undefined
        editRefusal = null
    }

    /** The notice's Open in tab: the refused edit can be made in the whole document. */
    function openRefusedInTab(): void {
        clearRefusal()
        onopenintab?.()
    }
    // [[Draft]] state (ADR 0050). `draft` is set only while this View is showing a
    // Pageless Concept that has no page yet; promoting clears it and remounts.
    let draft: DraftDocument | undefined
    /** Lets go of this View's note that its concept is open as a Draft (`open-drafts.ts`). */
    let releaseOpenDraft: (() => void) | undefined
    /**
     * Note this View's concept as a Draft an editor shows, or stop: a dialog or a tab that cannot open
     * a part of the document then says it is a Draft not created yet (`open-drafts.ts`).
     */
    function markOpenDraft(shown: boolean): void {
        releaseOpenDraft?.()
        releaseOpenDraft = shown ? holdOpenDraft(view.target) : undefined
    }
    let promoting = false
    let detachDraftWatch: (() => void) | undefined
    // Set when the concept gained a page underneath a Draft that already has typed text.
    // An EMPTY Draft swaps silently instead — there is nothing to lose, and leaving a stale
    // empty page in front of someone while the real content exists is simply wrong.
    let supersededNotice = $state(false)
    /** Carried across a promotion remount so the caret survives the frontmatter prefix. */
    let pendingCaret: { head: number; typingCommand: boolean } | undefined
    let detachReveal: (() => void) | undefined
    /**
     * The line a [[Search]] result, a card or a reference asked this editor to show, held for a
     * moment so the activation that follows does not restore the Reading Position over it, and
     * placed again as late content arrives (held-reveal.ts).
     */
    const heldReveal = createHeldReveal({
        reveal: (line, align) => (line === 'top' ? showTop() : revealLine(line, align)),
        focus: focusEditor,
        focusIsFree,
    })

    onMount(() => {
        mountIndex = ++mountCount
        // Apply the persisted editor font size (no-op after the first editor/bar mount).
        initEditorFont()
        // Mounting does not make this the active document: on a reload every restored tab mounts,
        // the ones behind the front tab included, and the last to mount won, so the Backlinks View
        // followed a tab nobody could see. The workspace names the active document when a tab
        // becomes the front one (noteMainViewActivated), and focusing this editor does (onFocus).
        // A Draft has to notice its concept gaining a page underneath it. Both signals are
        // needed: the store knows about a local create, the index about one that arrived by
        // [[Sync]].
        const store = getActiveDocumentStore() as {
            onDocumentsChanged?: (l: () => void) => () => void
        }
        const detachStoreWatch = store.onDocumentsChanged?.(() => {
            onGraphDocumentsChanged()
            followMovedName()
        })
        const detachIndexWatch = getActiveGraphIndex()?.onUpdated(onGraphDocumentsChanged)
        // Protection changing is a REMOUNT, not a repaint. Whether this editor is collab-bound is
        // decided once, at mount, from whether the store hands over a `Y.Text` — and a Protected
        // Document is deliberately withheld one so it binds to the decrypted projection instead.
        // A document protected while its tab was open would otherwise stay bound to the CRDT, and
        // unlocking it later would update a buffer nothing is listening to.
        const detachProtectionWatch = tryGetActiveEventBus()?.on(
            'document:protection-changed',
            ({ documentId }) => {
                if (documentId === view.target) remount()
            },
        )
        // A collaborative editor cannot show a projection: it is bound to the CRDT, and the
        // plaintext lives in a document wrapper it never subscribed to. That only happens when the
        // text had not seeded when this editor mounted and turned out to hold protected content;
        // the store normally catches it at `whenReady`, and this is the net under that — on the
        // next lock transition, remount onto the non-collaborative path.
        let lastLocked = currentWorkspaceServices()?.protection?.status === 'locked'
        const detachLockWatch = tryGetActiveEventBus()?.on('protection:changed', () => {
            protection = currentWorkspaceServices()?.protection
            if (editor) endWritable = bodyWritable(editor.view.state)
            const protectedDoc = isProtectedNow()
            onScreenWatch.changed()
            if (collabBound && protectedDoc) remount()
            // The key came or went (masking is neither): the plaintext edits' undo steps must
            // not outlive it, and the fence's must not be replayed into a fresh projection.
            const locked = currentWorkspaceServices()?.protection?.status === 'locked'
            if (locked !== lastLocked) {
                lastLocked = locked
                if (protectedDoc) editor?.clearHistory()
            }
        })
        detachDraftWatch = () => {
            detachStoreWatch?.()
            detachIndexWatch?.()
            detachProtectionWatch?.()
            detachLockWatch?.()
        }
        // Already open: a reveal for this document moves the live caret rather than waiting
        // for a mount that will never happen.
        // Not while embedded or rolled: a reveal names a document, and it is the document's own
        // tab's to take. The Board tells a Task Detail where to look itself (`showLine`).
        if (ownsTab) {
            detachReveal = subscribeReveal((request) => {
                if (request.target !== view.target || !editor) return
                takeReveal(view.target)
                holdReveal(request)
            })
        }
        if (tryMountDocument() || embeddedDocumentGone()) return
        // The concept isn't in the registry YET — a deep link that landed before the
        // graph's registry hydrated (cold cache, catchup still streaming). This pane sat
        // BLANK forever (live, 2026-07-28); show the loading state and retry as
        // documents arrive.
        seeding = true
        const withDocs = getActiveDocumentStore() as { onDocumentsChanged?: (l: () => void) => () => void }
        const retry = () => {
            if (editor) return
            if (!tryMountDocument() && !embeddedDocumentGone()) return
            seeding = false
            detachRetry?.()
            detachRetry = undefined
        }
        const detachStore = withDocs.onDocumentsChanged?.(retry)
        // Also retry when the index finishes building. A concept that has no page at all never
        // produces a documents:changed, so waiting only on the store left this pane on
        // "Loading document…" forever instead of offering the Draft it should.
        const detachIndex = getActiveGraphIndex()?.onUpdated(retry)
        if (detachStore || detachIndex) {
            detachRetry = () => {
                detachStore?.()
                detachIndex?.()
            }
        }
        // A store that cannot signal arrivals cannot retry — don't spin forever over it.
        if (!detachRetry) seeding = false
    })

    /**
     * Embedded: whether the document is gone, saying so when it is. A Task Detail shows a task the
     * index read in a document, so a document the built index no longer has was renamed or
     * deleted, and waiting for it would show "Loading document…" for ever. While the index is
     * still building, "gone" and "not indexed yet" look alike, so this waits.
     */
    function embeddedDocumentGone(): boolean {
        if (ownsTab || source) return false
        const index = getActiveGraphIndex()
        if (!index || index.isBuilding() || index.conceptExists(view.target)) return false
        // A Draft shown in a tab is not in the index until its first edit creates it, so a dialog
        // opened from one of its lines says so, and how to create it (`part-unopenable.ts`).
        mountError = rolled ? 'This entry is no longer in the graph.' : partUnopenable(view.target, 'it', isOpenDraft(view.target))
        return true
    }

    /**
     * Whether a missing concept should open as a [[Draft]] rather than wait for the registry.
     *
     * The index is the authority on what exists, and it is the same signal the editor's
     * missing-link styling reads. Without one - or while it is still building - "no page" and
     * "not indexed yet" are indistinguishable, so we wait instead of offering to invent a page
     * that may be seconds from arriving.
     */
    function draftAllowed(): boolean {
        // A Task Detail shows a task that is written somewhere, and a roll shows days that were
        // written: with the document gone there is nothing to show, and a Draft would offer to write
        // a document nobody asked for.
        if (!ownsTab) return false
        if (!canCreateDocuments(getActiveDocumentStore())) return false
        const index = getActiveGraphIndex()
        if (!index || index.isBuilding()) return false
        return !index.conceptExists(view.target)
    }

    /** Put the person back where they were typing, in the editor a promotion has just rebuilt. */
    function carryOnTyping(view: EditorView, { head, typingCommand }: NonNullable<typeof pendingCaret>): void {
        // A promotion rebuilt this editor, so the element the user was mid-keystroke in no
        // longer exists. Without this they lose focus after the character that created the
        // page and have to click back in — a Draft must feel like any other document. Only
        // while the focus went with the old editor: someone who moved on before the page was
        // written (opened Search with the next key, say) keeps the focus where they put it.
        if (focusIsFree()) focusEditor()
        // Same reason as a reveal: the caret is where the user was typing, so it is
        // scrolled INTO view rather than the document being yanked to the top.
        revealEditorPosition(view, head)
        if (typingCommand) view.dispatch(resumeCommand())
    }

    /**
     * First keystroke in a Draft: create the page, seeded with the buffer, then rebind this
     * View to the real document. CodeMirror keeps accepting input throughout - its own state
     * IS the buffer, so nothing is racing the user's typing (ADR 0050).
     */
    async function promote(): Promise<void> {
        const store = getActiveDocumentStore()
        if (promoting || !draft || !canCreateDocuments(store)) return
        promoting = true
        const promotingDraft = draft
        try {
            const promoted = await promoteDraft(store, promotingDraft)
            // Created as the View was going away (a held command released on teardown): the page
            // has its text, and there is no editor left to rebind.
            if (destroyed) return
            // Read the caret AFTER the await, with the Draft's editor still mounted, so
            // characters typed during the create are already accounted for.
            const caret = editor
                ? editor.view.state.selection.main.head
                : promotingDraft.getText().length
            // Read from the state, not the text: a menu closed with Escape stays closed.
            pendingCaret = { head: promoted.bodyOffset + caret, typingCommand: !!editor && commandBeingTyped(editor.view.state) }
            remount(promoted.bodyOffset)
        } catch (error) {
            mountError =
                error instanceof Error ? error.message : 'This page could not be created.'
            currentWorkspaceServices()?.health.report({
                code: 'draft-promotion-failed',
                document: view.target,
                message: mountError,
            })
        } finally {
            promoting = false
        }
    }

    /**
     * A link's open beside this editor, from its key: the Command its menu row runs. Without a
     * workspace (a harness) or a panel to start from, it opens as a click does.
     */
    function openLinkBeside(command: string, concept: string): void {
        const commands = tryGetActiveCommandRegistry()
        if (panelId && commands?.has(command)) void commands.execute(command, { kind: 'wikilink', concept, panelId })
        else void openConcept(concept, panelId)
    }

    /**
     * Hold a reveal addressed to this tab. A line takes the focus with it: "show me this" means the
     * caret should be usable. Not for a page opened beside the one being read (ADR 0155), whose
     * caret keeps the keyboard. The top of a journal day reached by its date (ADR 0154) leaves the
     * focus to the workspace's activation policy, which a phone applies only to an empty entry.
     */
    function holdReveal(request: RevealRequest): void {
        if (request.line === 'top') heldReveal.hold('top', { align: 'start', focus: false })
        else heldReveal.hold(request.line, { focus: request.background !== true })
    }

    /**
     * Show the top of the document: scrolled to its very top, above any [[Frontmatter]], with the
     * caret at the start of the body's first line (`topOfBody`, ADR 0154). `applyEditorPosition`
     * asserts the scroll offset over the frames a just-activated panel takes to lay out.
     *
     * The focus goes to this tab's own entry, not to an older day in its [[Journal Roll]]: the next
     * key typed there would scroll the tab back down to that day.
     */
    function showTop(): void {
        const cm = editor?.view
        if (!cm) return
        rollFocus = null
        // A phone gives no focus to an entry with text, so a keyboard left up in an older day would
        // stay there. It is already up, so moving it to the entry raises nothing new. Before the
        // scroll below, for the reason given there.
        const active = document.activeElement
        if (active && active !== cm.contentDOM && cm.dom.contains(active) && active.closest(`[${JOURNAL_ROLL_ATTRIBUTE}]`)) {
            focusEditor()
        }
        // Now, as well as in the assert loop: CodeMirror's focus handler puts a scroller it finds at
        // 0 back to the offset of its last scroll event, and the focus policy's frame can run before
        // the event for this scroll has been dispatched.
        cm.scrollDOM.scrollTop = 0
        const head = topOfBody(cm.state)
        applyEditorPosition(cm, { scrollTop: 0, anchor: head, head })
    }

    /**
     * Land the caret on a source line — a [[Search]] result opening at the block that matched.
     * The line is converted here because only the editor knows where a line starts, and it is
     * clamped because the document may have changed since the index recorded it.
     */
    function revealLine(line: number | { documentLine: number }, align: RevealAlign = 'center'): void {
        const cm = editor?.view
        if (!cm) return
        // The line's START; `caretClamp` (a transaction filter, so programmatic moves go
        // through it too) then nudges it right to the content column, past a bullet marker.
        // Scrolled into view rather than to a remembered offset — see revealEditorPosition.
        // A line counted from the file's start (a Bookmark's) needs no frontmatter offset.
        const number =
            typeof line === 'number'
                ? documentLine(cm, line)
                : Math.min(Math.max(line.documentLine + 1, 1), cm.state.doc.lines)
        const from = cm.state.doc.line(number).from
        // On a map's lines the caret goes beside the map and the line still comes into view, so
        // Show in document finds the map drawn with its place chosen, never the map's text.
        revealEditorPosition(cm, caretBesideFence(cm.state, from), align, from)
    }

    /**
     * The editor's 1-based line for a body line as the index counts it. The index derives from
     * the BODY, so its line numbers sit below any frontmatter the editor is also showing. Clamped
     * as well: the document may have changed since.
     */
    function documentLine(cm: NonNullable<DocumentEditor['view']>, line: number): number {
        const offset = frontmatterLineOffset(cm.state.doc.toString())
        return Math.min(Math.max(line + offset + 1, 1), cm.state.doc.lines)
    }

    /**
     * Embedded: put `line` (0-based, as the index counts body lines) at the top, the caret at
     * its start, and leave the focus where it is. Held like any reveal, so content still on its
     * way is revealed when it lands. The line is followed through every edit from then on
     * (`shownLine`).
     */
    export function showLine(line: number): void {
        embeddedLine = line
        anchorShownLine()
        // An editor showing part of the document follows the line without showing it: the line is
        // what the part is read from, and it is hidden.
        if (!shownRangeOf) heldReveal.hold(line, { align: 'start', focus: false })
    }

    /** Hosts waiting to write into the editor until its document's text is there (`whenTextArrived`). */
    let textWaiters: (() => void)[] = []

    /** Let every host waiting on the text go on: the text is there, or the editor is gone. */
    function releaseTextWaiters(): void {
        const waiting = textWaiters
        textWaiters = []
        for (const go of waiting) go()
    }

    /** The editor takes edits from now on: its document's text has arrived, or could not. */
    function endTextWait(): void {
        const cm = editor?.view
        if (!cm || !editorWaitsForText(cm.state)) return releaseTextWaiters()
        cm.dispatch(textWaitOver())
        // Read-only no longer, with no edit to say so: what reads whether the body can be written
        // (the New line row, the Command Bar's editing buttons) reads it again now.
        endWritable = bodyWritable(cm.state)
        if (cm.hasFocus || getActiveEditorView() === cm) refreshEditorContext(cm)
        releaseTextWaiters()
    }

    /**
     * Settles once the editor takes edits: at once, unless it is waiting for its document's text.
     * A host's own write into the editor (a form's words, a file's Block) waits here rather than be
     * dropped by the wait. It settles too when the editor goes, so the host then finds none.
     */
    export function whenTextArrived(): Promise<void> {
        if (!waitingForText()) return Promise.resolve()
        return new Promise((resolve) => textWaiters.push(resolve))
    }

    /** Whether the editor is mounted and still waiting for its document's text, taking no edits. */
    export function waitingForText(): boolean {
        const cm = editor?.view
        return cm !== undefined && editorWaitsForText(cm.state)
    }

    /** Whether the document could not be opened here, or opened without its text: the View says why itself. */
    export function couldNotOpen(): boolean {
        return mountError !== null
    }

    /** The CodeMirror editor, while one is mounted: what a host places a caret in, or uploads into. */
    export function editorView(): EditorView | null {
        return editor?.view ?? null
    }

    /**
     * Embedded: follow the shown line through edits from here (line-anchor.ts). Anchored again on
     * each change while the content is still arriving, since until then the line it names is not
     * there to anchor.
     */
    function anchorShownLine(): void {
        const cm = editor?.view
        if (!embedded || !cm || embeddedLine === undefined) return
        cm.dispatch({ effects: anchorLine.of(cm.state.doc.line(documentLine(cm, embeddedLine)).from) })
    }

    /**
     * Embedded: the line `showLine` asked for, followed through every edit since (line-anchor.ts):
     * where it is now, 0-based as the index counts body lines, and what it says. The board reads
     * it to keep a task whose words or place have changed since the index last read them. Null
     * before a line is shown.
     */
    export function shownLine(): { line: number; text: string } | null {
        const cm = editor?.view
        const number = cm ? anchoredLine(cm.state) : null
        if (!cm || number === null) return null
        const line = number - 1 - frontmatterLineOffset(cm.state.doc.toString())
        return line < 0 ? null : { line, text: cm.state.doc.line(number).text }
    }

    /** Whether the document shown is a [[Protected Document]], asked live: protection comes and goes. */
    export function isProtected(): boolean {
        return isProtectedNow()
    }

    /**
     * Embedded: the caret at the end of the shown line, where it is now, and the focus in the
     * editor, to write there. The line's start goes to the top, so a task that wraps shows from
     * its first row.
     */
    export function editShownLine(): void {
        const cm = editor?.view
        if (!cm) return
        heldReveal.release()
        const number = anchoredLine(cm.state) ?? (embeddedLine === undefined ? null : documentLine(cm, embeddedLine))
        if (number === null) return
        const at = cm.state.doc.line(number)
        revealEditorPosition(cm, at.to, 'start', at.from)
        focusEditor()
    }

    /** Whether the focus is in the text of an editor other than `view`. */
    function anotherEditorFocused(view: EditorView): boolean {
        const text = documentTextOf(document.activeElement)
        return text != null && text !== view.contentDOM
    }

    /**
     * Whether the focus is free for this editor to take: on nothing, on the page itself, or already
     * here. The backlinks beneath the text are inside the editor's DOM but are not the text: focus
     * on one of their buttons is the user's, and a held reveal must not take it back.
     */
    function focusIsFree(): boolean {
        const active = document.activeElement
        return !active || active === document.body || inEditorText(active)
    }

    /**
     * Whether `element` is in this editor and not beneath its text. The nearest editor decides: an
     * older day in this tab's [[Journal Roll]] is an editor of its own (ADR 0136). Inside this one,
     * its backlinks and its roll are not its text; anything else of its own (a panel, a tooltip) is.
     */
    function inEditorText(element: Element): boolean {
        const own = editor?.view
        const nearest = editorAt(element)
        if (!own || nearest !== own) return false
        // A cell of one of its tables is its text: the cell's editor is drawn inside the grid.
        if (element.closest('.cm-editor') !== own.dom) return true
        const region = element.closest(`.cm-content, [${DOCUMENT_BACKLINKS_ATTRIBUTE}], [${JOURNAL_ROLL_ATTRIBUTE}]`)
        return !region || !own.dom.contains(region) || region === own.contentDOM
    }

    /**
     * Put DOM focus in the editor, retried over a few frames.
     *
     * Retried because focus into a hidden subtree silently no-ops, and the editor may still be
     * inside a dockview panel that is mid-activation - or one that has just been rebuilt by a
     * [[Draft]] promotion, where the element the user was typing into no longer exists.
     */
    function focusEditor(target?: EditorView): void {
        const view = target ?? editor?.view
        if (!view) return
        let attempts = 10
        // What had focus when this was asked for: the retries may take focus from it, and from
        // nothing, but not from whatever the user or a dialog has moved to since.
        const from = document.activeElement
        const tryFocus = () => {
            if (!view.dom.isConnected) return
            const now = document.activeElement
            if (now && now !== from && now !== document.body && !inEditorText(now)) return
            view.focus()
            // With a table's cell being edited the keyboard goes on to the cell's editor (table-cell-editor.ts).
            if (!view.hasFocus && !cellEditorOf(view)?.hasFocus && --attempts > 0) requestAnimationFrame(tryFocus)
        }
        tryFocus()
    }

    /**
     * The text of an older day in this tab's [[Journal Roll]] that last had the focus, while the
     * focus has not been in this tab's own text since. Coming back to the tab gives the focus back
     * there: the reader was writing in that day, not in the entry above it.
     */
    let rollFocus: HTMLElement | null = null

    function noteFocus(event: FocusEvent): void {
        const text = event.target instanceof Element ? documentTextOf(event.target) : null
        if (!text || !editor) return
        if (text === editor.view.contentDOM) rollFocus = null
        else if (text instanceof HTMLElement && text.closest(`[${JOURNAL_ROLL_ATTRIBUTE}]`)) rollFocus = text
    }

    /** The tab coming to the front: the focus goes where the reader last wrote in it. */
    function focusActivated(): void {
        const older = rollFocus?.isConnected ? EditorView.findFromDOM(rollFocus) : null
        focusEditor(older ?? undefined)
    }

    /** The hint for this View's document now, or none while its content is still on the way. */
    function pushPlaceholder(): void {
        showPlaceholder?.(
            contentReady
                ? placeholderText({
                      target: view.target,
                      today: todayISO(),
                      draft: draft !== undefined,
                  })
                : null,
        )
    }

    /**
     * Take the caret, but only if this document has nothing in it to read — the workspace's
     * `focusIfEmpty` half of the activation policy (`PositionAdapter.focusIfEmpty`).
     *
     * An empty document has nothing to read, so the one useful thing to do in it is type; a
     * blank pane you must aim at first is a worse answer than putting the cursor where it was
     * always going to go. This is what a page just created, a [[Draft]] over a [[Pageless
     * Concept]], and a day nobody has written yet all have in common.
     *
     * Empty means the BODY, not the file: a page on a [[Filesystem Backend]] carries
     * [[Frontmatter]] from the moment it exists, and a locked [[Protected Document]] is a
     * fence, which is content. Neither is a blank page waiting to be written, and only this
     * View can tell the difference — which is exactly why the workspace asks rather than
     * deciding for itself.
     *
     * Content that has not ARRIVED is not content there is none of, so an outstanding
     * [[Server Backend]] cache seed defers the answer rather than reading the empty buffer it
     * is about to fill.
     */
    function focusIfEmpty(): void {
        if (!editor) return
        if (seedPending) {
            focusWhenSeeded = true
            return
        }
        if (documentBody(editor.view.state.doc.toString()).trim() !== '') return
        focusEditor()
    }

    /**
     * Tear the editor down and build it again over whatever the store now holds.
     *
     * The document is held across the swap. On a Server Backend the projection wrapper lives
     * exactly as long as something retains the document (protected-store.ts), and letting the
     * old mount's retain go before the new one took its own evicted the wrapper: a document
     * protected while open remounted onto a FRESH wrapper and showed the fence card until it
     * had decrypted, all over again, the body that was on screen a moment before.
     */
    /**
     * `shift` is how far the text moved between the two editors - a promotion's body offset.
     * Every other remount shows different text, so it passes nothing and a carried position is
     * clamped into the new body instead (editor-succession.ts).
     */
    function remount(shift = 0): void {
        // A promotion finishing after its tab closed: there is no View to build an editor into.
        if (destroyed) return
        const bridge = (
            getActiveDocumentStore() as { retainDocument?: (target: string) => () => void }
        ).retainDocument?.(view.target)
        // Whoever captured the outgoing view and is still waiting on something - an asset upload
        // is the known case - must be able to find the incoming one: a dispatch into a destroyed
        // view is dropped silently. The teardown marks the outgoing view a dead end; recording the
        // successor afterwards is what turns that into a hop.
        const outgoing = editor?.view
        // Still the same tab: if the user had edited, spelling stays checked (ADR 0095).
        const carrySpelling = outgoing && carrySpellCheck(outgoing)
        try {
            teardownEditor({ capturePosition: false })
            draft = undefined
            markOpenDraft(false)
            supersededNotice = false
            mountIndex = ++mountCount
            tryMountDocument()
        } finally {
            bridge?.()
        }
        if (outgoing && editor) {
            const incoming = editor.view
            recordEditorSuccessor(outgoing, incoming, {
                shift,
                // Asked when a position is mapped, because a Filesystem document mounts over an
                // empty buffer and only shows its frontmatter once the read lands.
                bodyStart: () => {
                    const { frontmatterEnd } = analysisFor(incoming.state)
                    return frontmatterEnd >= 0 ? frontmatterEnd + 1 : 0
                },
            })
            carrySpelling?.(incoming)
        }
    }

    /**
     * A Draft whose concept gained a page underneath it (a [[Player]], a second tab, an
     * [[Import]]). An empty Draft has nothing to lose and swaps silently; one with typed text
     * keeps what the user wrote and offers the swap, because replacing it would destroy work
     * with no undo path across the remount.
     */
    /** The store's id for the document a name opens: a plain read, where the store has one. */
    function documentIdOf(target: string): string | undefined {
        const store = storeForView() as { documentIdOf?: (t: string) => string | undefined }
        return store.documentIdOf?.(target)
    }

    /**
     * The registry changed: if this tab's name now opens another document, the one it was bound
     * to has left the name (merged into the other and deleted, here or on another device, ADR
     * 0157), and the tab follows the name. A name never moves while its document still answers to
     * it (the store keeps it), so a duplicate arriving leaves the tab where it is. Checked in a
     * microtask: this can fire inside the editor's own update (typing into a deleted document
     * brings its entry back), where a remount would dispatch mid-update.
     */
    function followMovedName(): void {
        const bound = boundDocId
        if (!bound) return
        const current = editor
        queueMicrotask(() => {
            if (destroyed || editor !== current || boundDocId !== bound) return
            const now = documentIdOf(view.target)
            if (now === undefined || now === bound) return
            boundDocId = undefined
            remount()
        })
    }

    /**
     * The person switched the file's editor (ADR 0204): build the other one over the same text, with
     * the same undo history, selection and place. False when it is in that editor already.
     */
    export function reopen(): boolean {
        const now = plainProfile?.textOnly(view.target) ?? false
        if (!editor || now === textFile) return false
        textFile = now
        carried = carryFrom(editor.view, getActiveEditorView() === editor.view)
        remount()
        if (editor) carryInto(editor.view, carried)
        carried = undefined
        noteCaret()
        return true
    }

    /**
     * Whether a tab's editor, as it is made, becomes the active one: not while the focus is in
     * another, and one replacing another over a file whose editor was switched only where that one
     * was active. A change of the default switches every open file at once, the hidden ones too.
     */
    function takesActive(cm: EditorView): boolean {
        if (!ownsTab || anotherEditorFocused(cm)) return false
        return carried?.active ?? true
    }

    /** Tell the View around this one which line the caret is on, counted from the top of the file. */
    function noteCaret(): void {
        const cm = editor?.view
        if (cm) oncaret?.(cm.state.doc.lineAt(cm.state.selection.main.head).number - 1)
    }

    function onGraphDocumentsChanged(): void {
        // The registry moved - a rename arrived, aliases changed - so the frontmatter's mismatch
        // mark is recomputed against it (ADR 0061). Nothing in the text changed to trigger that.
        // Deferred: this listener can fire INSIDE this editor's own update (typing into a deleted
        // document resurrects its registry entry from the change handler), and CodeMirror refuses
        // a dispatch while an update is in progress - the plugin crashed and the resurrection
        // with it.
        // Only a document with a block has a mark to recompute; an effect-only transaction
        // into every other open editor would rebuild their decorations for nothing.
        const current = editor
        if (current && analysisFor(current.view.state).frontmatterEnd >= 0) {
            queueMicrotask(() => {
                if (editor === current) current.view.dispatch({ effects: frontmatterIdentityTick.of() })
            })
        }
        if (!draft || promoting) return
        // The store first, then the index: a local create (today's entry written by a Quick Notes
        // move, say) is in the registry now and in the index later, and a Draft left waiting on
        // the index sat blank until a reload (draft-presence.ts).
        if (!draftConceptNowExists(getActiveDocumentStore(), getActiveGraphIndex(), view.target)) return
        if (draft.hasContent()) supersededNotice = true
        else remount()
    }

    function tryMountDocument(): boolean {
        try {
            mountDocument()
            return true
        } catch (error) {
            if (error instanceof DocumentNotFoundError) return false
            const message =
                error instanceof Error ? error.message : 'The document could not be opened.'
            currentWorkspaceServices()?.health.report({
                code: 'document-open-failed',
                document: view.target,
                message,
            })
            mountError = message
            return true
        }
    }

    /**
     * A Draft for a day from today onward opens holding the graph's [[Journal Template]] (ADR
     * 0145). The Template is read from the store's snapshot, which opens no editor for it, and
     * reaches this editor as content does, so nothing is written until the first edit. A Draft
     * typed in, promoted or replaced while the Template was read keeps what it has.
     */
    async function seedJournalTemplate(target: DraftDocument): Promise<void> {
        const store = getActiveDocumentStore() as { snapshotDocument?: (concept: string) => Promise<TemplateSnapshot | null> }
        const rendered = await journalTemplateFor(target.concept, {
            name: () => getActiveGraphSettings().journalTemplate ?? null,
            read: async (concept) => templateBodyOf(await store.snapshotDocument?.(concept)),
        })
        if (!rendered) return
        // Placed by the rules `/Template` lands by, so the indentation is on the grid and no bullet is
        // left without a parent, whoever wrote the Template.
        const placed = templateAsNewText(rendered)
        if (draft !== target || !target.seed(placed.text)) return
        // `{{cursor}}` places the caret, as it does when a Template is inserted. Set by the app, so
        // out of the history: tidy on leave never trims a line the person did not walk away from.
        if (placed.cursor !== null && editor) editor.view.dispatch(placeSelection(placed.cursor))
    }

    /** Open the document and build the editor over it. Throws if the concept is unknown. */
    /**
     * The store this View's document comes from: the graph's, or, with a held `source`, a store of that
     * one document, which has no content to wait for, no shared buffer and no id to follow.
     */
    function storeForView(): DocumentStore {
        return source ? { open: () => source } : getActiveDocumentStore()
    }

    /**
     * The services that name this View's document by its target: which document the editor shows,
     * its [[Bookmark]]s, and the link renames its edits propose. None for a held `source`, which is
     * not the target's document.
     */
    function targetServices(): Pick<EditorExtensionServices, 'document' | 'bookmarks' | 'wikilinksEdited' | 'blockMenu'> {
        const nodeEditor = untrack(() => embeddedProp && guardWrittenIdsProp)
        // A held draft has the line menu alone, with its rows about the words: Paste and spelling.
        // In a dialog they act on the editor the person is in (`bookmarkEditorFor`), not on the target's document.
        if (source) return inDialog ? { bookmarks: { lineMenu: (line, x, y, rows, above) => openContextMenu({ kind: 'line', concept: view.target, panelId, line: line.number, text: line.text, ...(rows ? { rows } : {}) }, x, y, { above }) } } : {}
        return {
            // An edited link is a rename proposal (ADR 0065); the workspace owns the question.
            wikilinksEdited: (edits) => currentWorkspaceServices()?.wikilinkRename?.edited(view.target, edits),
            // Which document this editor shows, and where, for a Command holding only the view.
            document: { concept: view.target, panelId },
            // The block menu, on a bullet's dot (fold-controls.ts, block-commands.ts).
            blockMenu: (line, x, y, touch) =>
                openContextMenu({ kind: 'block', concept: view.target, panelId, line: line.number, text: line.text, touch }, x, y),
            bookmarks: {
                // A Mind Map's Node editor has no line menu: a Bookmark marks a place in a document, and
                // the map has none. A right-click in the Node's words is the browser's, with its Copy and Paste.
                lineMenu: nodeEditor ? undefined : (line, x, y, rows, above) => {
                    // The buttons after the line's links that are about the whole line (Flashcards'),
                    // offered anywhere on it, as a task's rows are (`link-actions.ts`).
                    const actions = !rows && editor ? lineMenuActions(editor.view, line.number) : []
                    openContextMenu({ kind: 'line', concept: view.target, panelId, line: line.number, text: line.text, ...(rows ? { rows } : {}), ...(actions.length > 0 ? { actions } : {}) }, x, y, { above })
                },
                draft: draft !== undefined,
                kept: carried?.bookmarks,
                // A bookmark's line is held as a Search result's is, so the tab's activation or
                // the text arriving does not put back the line the open first asked for.
                reveal: (to) =>
                    to === 'top'
                        ? heldReveal.hold('top', { align: 'start' })
                        : heldReveal.hold({ documentLine: to.line - 1 }),
            },
        }
    }

    /** What says the editor is the Text Editor, and the history it carries on from when it replaces another. */
    function textEditorOptions(): Pick<DocumentEditorOptions, 'textFile' | 'history'> {
        return { textFile: textFile ? fileName : undefined, history: carried?.history }
    }

    /** Where a file dropped beside the text goes. Into a text file nothing does: it would be inserted as markdown. */
    const dropStore = () => (textFile ? null : assetStoreHere())

    /**
     * Wait on the store's read of the document: the text arriving ends the editor's wait, and a read
     * that fails ends it too, with the error said. Delayed a beat, the loading state shows; after
     * `STUCK_LOAD_MS` with the editor still waiting, it says the load is stuck. Try again watches a
     * new read the same way, and the read it replaced, should it settle later, changes nothing here.
     */
    function watchSeed(seed: Promise<void>): void {
        seedPending = true
        const token = (seedToken = {})
        const mine = () => seedToken === token
        // Only a seed that ARRIVED lifts the hint's hold: one that failed leaves the pane
        // showing its error, not an invitation to start typing. Either way nothing more is
        // on its way, so from here a change is an edit, not the content a reveal waits for.
        void seed.then(
            () => {
                if (!mine()) return
                contentReady = true
                contentArriving = false
                endTextWait()
                pushPlaceholder()
            },
            () => {
                if (!mine()) return
                contentArriving = false
                endTextWait()
            },
        )
        if (seedShowTimer) clearTimeout(seedShowTimer)
        seedShowTimer = setTimeout(() => (seeding = true), 150)
        clearTimeout(stuckTimer)
        const limit = stuckLoadLimit((globalThis as { __etherpkStuckLoadMs?: unknown }).__etherpkStuckLoadMs, dev)
        stuckTimer = setTimeout(() => {
            if (!mine() || !waitingForText()) return
            canReadAgain = storeForView().readAgain !== undefined
            stuck = true
        }, limit)
        void seed.catch((error) => mine() && seedFailed(error)).finally(() => mine() && seedSettled())
    }

    /** The store could not give the document its text: said in the pane and to the health report. */
    function seedFailed(error: unknown): void {
        const message = error instanceof Error ? error.message : 'The document cache could not be read.'
        currentWorkspaceServices()?.health.report({ code: 'document-seed-failed', document: view.target, message })
        mountError = `This document opened without its cached content: ${message}`
    }

    /** The read is over, arrived or failed: the loading state goes. */
    function seedSettled(): void {
        if (seedShowTimer) clearTimeout(seedShowTimer)
        clearTimeout(stuckTimer)
        seeding = false
        stuck = false
        seedPending = false
        // The text is real now, which on a synced graph is the first moment the document is
        // known to be protected.
        onScreenWatch.changed()
        // The content is in (or failed), so an empty buffer now means an empty
        // document — which is the one case that wanted the caret.
        if (focusWhenSeeded) {
            focusWhenSeeded = false
            focusIfEmpty()
        }
    }

    /** Try again: the store reads the file once more, and the View waits on that read instead. */
    function readAgain(): void {
        const store = storeForView()
        if (!store.readAgain || !store.whenReady) return
        stuck = false
        const target = view.target
        watchSeed(store.readAgain(target).then(() => store.whenReady!(target)))
    }

    function mountDocument(): void {
        const activeStore = storeForView()
        const retained = (
            activeStore as { retainDocument?: (target: string) => () => void }
        ).retainDocument?.(view.target)
        try {
            doc = activeStore.open(view.target)
            releaseDocument = retained
        } catch (error) {
            retained?.()
            if (!(error instanceof DocumentNotFoundError) || !draftAllowed()) throw error
            // A [[Pageless Concept]]: mount a Draft over an in-memory buffer and carry on
            // through the SAME editor construction below, so a Draft gets every augmentation,
            // wikilink completion and outliner behaviour a real document has (ADR 0050).
            // Nothing is written until the first keystroke promotes it.
            draft = createDraftDocument(view.target, () => void promote())
            markOpenDraft(true)
            doc = draft
            void seedJournalTemplate(draft)
        }
        // Loading state until the content is real. Delayed a beat so an already-seeded
        // document (the common case) never flashes a spinner. In collab mode yCollab
        // reflects the seed into the editor when it lands; this overlay only says so.
        // A Draft has no backing content to wait for; asking would resolve instantly anyway,
        // but saying so keeps the loading overlay off a surface that is already complete.
        const pendingSeed = draft ? undefined : activeStore.whenReady?.(view.target)
        contentReady = !pendingSeed
        contentArriving = Boolean(pendingSeed)
        seedToken = undefined
        if (pendingSeed) watchSeed(pendingSeed)
        // Collab (Server Backend): the ytext prop (/dev/editor) OR the active store's
        // getYText capability (ServerDocumentStore). When collab, the Y.Text IS the store's
        // text — so onChange is suppressed (would double-apply) and the setExternalText
        // subscription is skipped below (yCollab owns remote reflection; a whole-buffer
        // rewrite would echo-storm the sync engine).

        const collabYText =
            ytext ?? (activeStore as { getYText?: (t: string) => Y.Text | undefined }).getYText?.(view.target)
        const isCollab = collabYText !== undefined
        collabBound = isCollab
        boundDocId = ytext ? undefined : documentIdOf(view.target)
        // Presence (remote cursors) — the store's per-doc awareness, when available.
        const waitsForText = editorWaits({ loading: pendingSeed !== undefined, empty: doc.getText() === '', shared: isCollab, part: shownRangeOf !== undefined })
        const awareness = isCollab
            ? (activeStore as { getAwareness?: (t: string) => import('y-protocols/awareness').Awareness | undefined }).getAwareness?.(view.target)
            : undefined
        /**
         * This editor's ear on the document: external and remote changes, and the edits of another
         * editor on the same document (a Kanban Board's Task Detail beside its tab, ADR 0113). The
         * editor names it on its own edits, so the store tells every other editor and not this one.
         */
        // A fence arriving or leaving by [[Sync]] or an external write changes the answer without
        // a remount; the Lock button must follow it. Content arriving for a held reveal is seen
        // in `onUpdate`, which covers this path and the collaborative one.
        const hear = (text: string) => editor!.setExternalText(text)
        editor = createDocumentEditor({
            parent: host!,
            doc: doc.getText(),
            // A Draft is written by an edit alone (ADR 0050, ADR 0145). A change that only rode on a
            // caret move, tidy on leave trimming the Journal Template's line the caret left, is taken
            // into its buffer and writes nothing. A change made while the Command Menu is open is
            // held until the menu closes, since the command may take its text back out, as /Agent
            // does (ADR 0145, amended 2026-10-16; released in `onUpdate` and on teardown).
            onChange: isCollab
                ? () => {}
                : (change, edited, after) => {
                      if (draft && doc === draft && !edited) draft.absorb(change)
                      else if (draft && doc === draft && commandMenuOpen(after)) draft.hold(change)
                      else doc!.applyChange(change, 'editor', hear)
                  },
            currentText: () => doc!.getText(),
            ...(collabYText ? { collab: { ytext: collabYText, awareness } } : {}),
            plain: plainProfile !== undefined,
            ...textEditorOptions(),
            // The feature stack lives in editor-extensions.ts (order-tested); the View supplies
            // only the services the features need, its own focus / update hooks, and what its mode
            // adds (`modeExtensions`).
            extensions: [...modeExtensions, ...editorExtensions({
                assetStore: assetStoreHere,
                graphIndex: () => getActiveGraphIndex(),
                // [[Frontmatter]] is a proposal against the registry (ADR 0061); the workspace
                // owns the registry, the dialogs and the write-back, so everything goes there.
                frontmatter: {
                    proposal: (blockText) =>
                        currentWorkspaceServices()?.frontmatter?.proposalFor(view.target, blockText) ?? [],
                    documentName: () => currentWorkspaceServices()?.frontmatter?.identityOf(view.target)?.concept ?? null,
                    onEpisodeEnd: (end) => currentWorkspaceServices()?.frontmatter?.episodeEnded(view.target, end),
                    onRestore: () => currentWorkspaceServices()?.frontmatter?.restore(view.target),
                },
                // Each editor asks its OWN document, and asks live: protection is added and
                // removed while a document is open.
                isProtectedDocument: isProtectedNow,
                backend: () => currentWorkspaceServices()?.backend ?? null,
                placeholder: (show) => {
                    showPlaceholder = show
                    pushPlaceholder()
                    // A journal day's words depend on the date: today's entry is yesterday's after
                    // midnight, and a tab is left open for days.
                    let midnight: ReturnType<typeof setTimeout> | undefined
                    const armMidnight = () => {
                        midnight = setTimeout(() => {
                            pushPlaceholder()
                            armMidnight()
                        }, msUntilNextLocalMidnight())
                    }
                    if (isJournalConcept(view.target)) armMidnight()
                    return () => {
                        clearTimeout(midnight)
                        if (showPlaceholder === show) showPlaceholder = undefined
                    }
                },
                editRefused: showRefusal,
                conceptIsMissing,
                // The star and the padlock after a link to a favourite or a Protected Document.
                conceptIndicators,
                onConceptIndicatorsChanged,
                openConcept: (concept) => void openConcept(concept, panelId),
                // Mod+Alt+Enter and Mod+Alt+Shift+Enter run the Commands the link menu's rows run,
                // so each key and its row are one behaviour (ADR 0155): the page opens beside this
                // one and the caret stays here.
                openConceptToTheRight: (concept) => openLinkBeside(DOCUMENT_OPEN_TO_THE_RIGHT, concept),
                openConceptBelow: (concept) => openLinkBeside(DOCUMENT_OPEN_BELOW, concept),
                // A right-click or long-press on a link raises its Context Menu.
                // The link's menu carries the line it is on, so its rows include the line's
                // [[Bookmark]] rows (ADR 0159), and the buttons an extension draws after the link,
                // which the keyboard reaches no other way (link-action-commands.ts).
                wikilinkContextMenu: (concept, x, y, actions) =>
                    openContextMenu({ kind: 'wikilink', concept, panelId, document: view.target, line: editorLineAt(x, y), ...(actions.length > 0 ? { actions } : {}) }, x, y),
                // A handle on a Table Grid's border raises the menu of its row or its column (ADR 0205).
                tableMenu: (kind, about, x, y) =>
                    openContextMenu({ kind: kind === 'row' ? 'table-row' : 'table-column', concept: view.target, panelId, ...about }, x, y),
                onFocus(cmView) {
                    // Focusing this editor makes its document and view the active ones.
                    setActiveDocument(view.target)
                    setActiveEditorView(cmView)
                    refreshEditorContext(cmView)
                },
                onUpdate(update) {
                    // The Command Menu closed without a change (Escape, a click elsewhere): a Draft
                    // holding a command's text is created now if that text is still there. A change
                    // that closes the menu reaches the Draft through `onChange` instead.
                    if (!update.docChanged && draft?.isHolding() && !commandMenuOpen(update.state)) draft.release()
                    // A keystroke, a click or a caret move here means the user has taken over
                    // from a held reveal, which must not put the caret back under them.
                    if (update.transactions.some((tr) => tr.annotation(Transaction.userEvent) !== undefined)) heldReveal.release()
                    // An accepted edit means the user has moved past the refused one.
                    if (update.docChanged && editRefusal) clearRefusal()
                    // A lock or an unlock swaps the fence and the plaintext, which the buttons after the text follow.
                    if (update.docChanged) endWritable = bodyWritable(update.state)
                    // Keep the Command Bar's outliner-block context in step with the caret.
                    if (update.selectionSet || update.docChanged) {
                        noteCaret()
                        // The Command Bar describes the editor in use: the focused one, or the active
                        // one when none is. An unfocused editor's update - a remote edit, an older day
                        // in a Journal Roll - is not its business.
                        if (update.view.hasFocus || getActiveEditorView() === update.view) refreshEditorContext(update.view)
                        reportPosition?.()
                    }
                    // Underlines are redrawn when the spell service answers, not only on a
                    // caret move, and the bar's Fix spelling group follows them (ADR 0095).
                    else if (update.view.hasFocus && update.transactions.some((tr) => tr.effects.some((e) => e.is(spellCheckChanged)))) {
                        refreshEditorContext(update.view)
                    }
                    // Content arriving is what a held reveal is waiting for: the store's text
                    // through `hear`, and on the COLLAB path yCollab reflecting the Y.Text, where
                    // `subscribe` is deliberately never wired up. Embedded, the shown line is
                    // anchored again on it too, whether or not the reveal is still held: anchored
                    // on the empty buffer it mounted over, it would follow the text to its end.
                    if (update.docChanged) {
                        heldReveal.contentChanged({ arriving: contentArriving })
                        if (contentArriving) anchorShownLine()
                    }
                },
                ...targetServices(),
                plain: plainProfile,
                // A tab restored behind another starts out of sight, so a map in it never draws.
                onScreen: () => visibility?.onScreen ?? true,
                shownRange: shownRangeOf,
                // A new task's description in the Task Editor: part of a task, not yet in a document.
                partOfDocument: source !== undefined,
                textArriving: waitsForText,
                inDialog,
                oneBlock: oneBlockField,
                oneBlockBreaks: untrack(() => oneBlockBreaksProp),
                guardWrittenIds: untrack(() => embeddedProp && guardWrittenIdsProp),
                popoversOverPage: untrack(() => embeddedProp && popoversOverPageProp),
            })],
        })
        // Command Menu handlers reach this editor through the active-view accessor. An embedded
        // editor opens beside the one being worked in, and takes over only when focused (onFocus).
        // Nor does a tab rebuilding behind the one being written in (a Draft replaced by sync, a
        // protection change) take it from the editor that has the focus.
        if (takesActive(editor.view)) {
            setActiveEditorView(editor.view)
            refreshEditorContext(editor.view)
        }
        // Find open across a rebuild finds in the new editor. Its text may still be arriving, and
        // the matches follow it as it does (`find-highlight.ts` tells the host each change).
        if (findController?.snapshot.open && !findController.target) findController.retarget(editor.view)
        // The font size zooms with Alt+= and Alt+- (keyboard-shortcuts.ts) and the Command Bar.
        // Ctrl+wheel over the editor is the browser's own, and over a map in it the map's.
        const dom = editor.view.dom
        // A key or a press in this editor is the user taking over from a held reveal. The
        // transactions say so too (`onUpdate`), but not all of them: on a synced graph Mod-z
        // reaches the editor with no user event, and the reveal put the caret back after it.
        const letGoOfReveal = () => heldReveal.release()
        const takeover = ['keydown', 'pointerdown', 'touchstart'] as const
        for (const type of takeover) dom.addEventListener(type, letGoOfReveal, { capture: true, passive: true })
        dom.addEventListener('focusin', noteFocus)
        detachEditorListeners = () => {
            for (const type of takeover) dom.removeEventListener(type, letGoOfReveal, { capture: true })
            dom.removeEventListener('focusin', noteFocus)
        }
        observeScrollbar(editor.view.scrollDOM)
        // The Journal Panels, the backlinks and the roll beneath the text, after the content in the
        // scroller (ADR 0120 amended 2026-10-12, ADR 0135, ADR 0136), and the presses and drops on the
        // scroller outside the text, which CodeMirror does not hear. Whether the new line buttons
        // show (ADR 0168) follows the body's writability.
        endWritable = bodyWritable(editor.view.state)
        placeJournalPanels(editor.view.scrollDOM)
        placeBacklinks(editor.view.scrollDOM)
        placeRoll(editor.view.scrollDOM)
        if (ownsTab) {
            detachBelowText = handleEventsBelowText(editor.view, {
                store: dropStore,
                // A press on the tab's blank space gives the keys back as coming back to the tab
                // does. A phone's tap gives none: the keyboard would rise over what is being read.
                focusText: () => {
                    if (!prefersMobileLayout()) focusActivated()
                },
            })
        }
        // Reflect external/remote changes into the editor — but NOT in collab mode, where
        // yCollab already reflects remote Y.Text updates; a setExternalText whole-buffer
        // rewrite would be seen as a local edit and echo-storm the sync engine.
        if (!isCollab) unsubscribe = doc.subscribe(hear)
        // The document this View shows is mounted: it may be a protected one, now on screen.
        onScreenWatch.changed()

        // Navigation History (ADR 0023): expose capture/restore for Visits, apply
        // this View's Reading Position, and keep it fresh (debounced) as the user
        // scrolls or moves the caret. All of it no-ops outside a graph workspace.
        // An embedded editor has no position of its own to keep or restore: the document's tab
        // owns its Reading Position, and the Board says what to show (ADR 0113).
        if (!ownsTab) {
            if (embedded && embeddedLine !== undefined) showLine(embeddedLine)
            return
        }
        const positionKey = viewKey(view)
        const readingPositions = tryGetActiveReadingPositions()
        // Reading Position FIRST, adapter registration SECOND: registering
        // delivers any pending per-Visit restore (Back reopening this View),
        // which must win over the mount-time Reading Position.
        // A promotion remount carries the caret across the frontmatter prefix a
        // [[Filesystem Backend]] writes ahead of the body; it outranks any remembered
        // Reading Position, which describes the Draft that no longer exists.
        const reveal = takeReveal(view.target)
        if (reveal) {
            holdReveal(reveal)
        } else if (pendingCaret !== undefined) {
            const promotedCaret = pendingCaret
            pendingCaret = undefined
            carryOnTyping(editor.view, promotedCaret)
        } else {
            const remembered = readingPositions?.get(positionKey)
            if (remembered) applyEditorPosition(editor.view, remembered)
        }
        detachPositionAdapter = registerPositionAdapter(positionKey, {
            capture: () => (editor ? tabPosition(editor.view) : null),
            // A pending reveal outranks a remembered position: the user asked for a specific
            // block, and this callback is exactly what would otherwise undo that.
            restore: (position) => {
                if (heldReveal.restore()) return
                if (editor) applyEditorPosition(editor.view, position)
            },
            // Called when this View becomes the active document (tab click, open,
            // history traversal) so the caret is visible without a click. CM keeps
            // its selection across a plain DOM focus — position is untouched.
            // Retried over a few frames: a just-activated dockview panel can still
            // be hidden when this fires, and DOM focus inside a hidden subtree
            // silently no-ops.
            focus: focusActivated,
            // The weaker request, for a presenter that must not raise a soft keyboard over a
            // document someone opened to read.
            focusIfEmpty,
        })
        reportPosition = () => {
            if (reportTimer) clearTimeout(reportTimer)
            reportTimer = setTimeout(() => {
                if (editor) readingPositions?.set(positionKey, tabPosition(editor.view))
            }, 200)
        }
        const scroller = editor.view.scrollDOM
        scroller.addEventListener('scroll', reportPosition, { passive: true })
        detachScrollReport = () => scroller.removeEventListener('scroll', reportPosition!)
    }

    /**
     * Release everything `mountDocument` acquired. Shared by unmount and by a promotion
     * remount, which differs in one respect: a Draft's position describes a document that is
     * about to stop existing, so it is not written to the Reading Position store.
     */
    function teardownEditor({ capturePosition }: { capturePosition: boolean }): void {
        releaseTextWaiters()
        unsubscribe?.()
        unsubscribe = undefined
        detachEditorListeners?.()
        detachEditorListeners = undefined
        scrollbarObserver?.disconnect()
        scrollbarObserver = undefined
        scrollbarInset = 0
        // The next mount answers for itself; a remount that fails to open must not keep the
        // previous document's Lock button floating over its loading state.
        if (seedShowTimer) clearTimeout(seedShowTimer)
        seedShowTimer = undefined
        clearTimeout(stuckTimer)
        stuck = false
        // A remount asks its own seed question; the previous mount's answer, still in flight,
        // is not an answer about the document this View is about to open.
        seedPending = false
        contentArriving = false
        focusWhenSeeded = false
        if (reportTimer) clearTimeout(reportTimer)
        reportTimer = undefined
        // A reveal was for the editor going away. Kept, it would outlive its window: nothing else
        // lets go of it on a remount that takes no user action.
        heldReveal.release()
        // Final capture: the debounce would otherwise drop the last ≤200ms of
        // scroll/caret movement from the Reading Position on unmount.
        if (editor && capturePosition) {
            tryGetActiveReadingPositions()?.set(viewKey(view), tabPosition(editor.view))
        }
        detachScrollReport?.()
        detachScrollReport = undefined
        detachPositionAdapter?.()
        detachPositionAdapter = undefined
        // Embedded, a remount shows the line followed until now, not the one first asked for.
        if (embedded) embeddedLine = shownLine()?.line ?? embeddedLine
        if (editor) {
            // The Command Bar's context describes the active editor, so it is cleared only when
            // that was this one: a Task Detail closing beside a tab must not blank the tab's.
            const wasActive = getActiveEditorView() === editor.view
            // Find lets go of the editor before it goes, and stays open: a remount builds a new one,
            // which it finds in as soon as it exists.
            findController?.release(editor.view)
            clearActiveEditorView(editor.view)
            // A dead end for anything still holding this view - an upload in flight - unless a
            // remount records its successor over this mark next (editor-succession.ts).
            markEditorTornDown(editor.view)
            if (wasActive) refreshEditorContext(null)
        }
        detachBelowText?.()
        detachBelowText = undefined
        // Kept for the next editor; out of this one's scroller before it goes.
        panelsHolder?.remove()
        backlinksHolder?.remove()
        rollHolder?.remove()
        editor?.destroy()
        editor = undefined
        releaseDocument?.()
        releaseDocument = undefined
    }

    // Tell the mounted editor each time this View comes on screen or goes out of sight, whichever
    // editor a remount has made by then; the next one starts from `onScreen` (editorExtensions).
    $effect(() =>
        visibility?.subscribe((onScreen) => {
            editor?.view.dispatch({ effects: setEditorOnScreen.of(onScreen) })
            onScreenWatch.changed()
        }),
    )

    onDestroy(() => {
        findController?.close({ focusEditor: false })
        detachFind?.()
        // A command's text held in a Draft is the person's typing: create the document with it
        // rather than let it go with the View.
        if (draft?.isHolding()) draft.release()
        markOpenDraft(false)
        // Closing the document keeps the edits still waiting for an idle version (ADR 0184), so
        // the last of a session's edits are in a version before the next session changes them.
        currentWorkspaceServices()?.versions?.settle(view.target)
        destroyed = true
        onScreenWatch.gone()
        clearRefusal()
        detachRetry?.()
        detachDraftWatch?.()
        detachReveal?.()
        teardownEditor({ capturePosition: ownsTab })
        unmountJournalPanels()
        unmountBacklinks()
        unmountRoll()
    })
</script>

<div
    class={[
        'document-view',
        ownsTab && 'document-view--tab',
        showLock && 'document-view--lock',
        showLock && 'document-view--floating',
        (showLock || endShown) && 'document-view--foot-room',
        belowTextDrawn && 'document-view--below-text',
        rolled && 'document-view--rolled',
    ]}
    data-testid="document-view"
    data-doc-target={view.target}
    data-embedded={embedded || undefined}
    data-rolled={rolled || undefined}
    data-find-host={hostsFind || undefined}
    style:--gk-scrollbar-inset="{scrollbarInset}px"
    style:--gk-match-list-height="{matchListShown ? matchListHeight : 0}px"
    style:--gk-end-buttons-height="{endShown ? endButtonsHeight : 0}px"
    {@attach findHost}
>
    <div class="document-view__mounts" data-testid="document-mounts">{mountIndex}</div>
    <div class="document-view__editor" data-testid="document-editor" bind:this={host}></div>
    {#if endShown}
        <EndOfDocument onstart={startNewLine} bind:height={endButtonsHeight} />
    {/if}
    {#if find?.open && findController}
        <FindBox {find} controller={findController} entry={find.target && find.target !== view.target ? find.target : null} listId={findListId} />
        {#if find.listShown}
            <div class="document-view__matches" bind:clientHeight={matchListHeight}>
                <MatchList {find} controller={findController} id={findListId} onescape={() => findController.focusBox()} />
            </div>
        {/if}
    {/if}
    {#if showLock}
        <button
            type="button"
            class="document-view__lock gk-icon-button gk-button--raised"
            data-testid="document-lock"
            aria-label="Lock protected documents"
            data-tooltip="Lock protected documents"
            onclick={() => protection?.lockNow()}
        >
            <!-- In-repo constant markup from the icon table, never document content - the same
                 justification the sidebar's padlock carries. -->
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html iconSvg('lock', { size: 20 })}
        </button>
    {/if}
    {#if mountError}
        <div class="document-view__error" data-testid="document-error" role="alert">
            {mountError}
        </div>
    {/if}
    {#if supersededNotice}
        <div class="document-view__notice" data-testid="draft-superseded" role="status">
            <span>This page now exists. Opening it keeps what you have typed here.</span>
            <button type="button" class="gk-button gk-button--small shrink-0" data-testid="draft-superseded-open" onclick={() => remount()}>Open it</button>
        </div>
    {/if}
    {#if refusal}
        <!-- Floats over the foot of the pane rather than sitting in the flow, so the block the
             message is about does not jump under the caret. `role="status"`: announced, not
             focus-stealing, so the next keystroke still lands in the editor. -->
        <div class="document-view__refusal" data-testid="edit-refused" role="status">
            <p><strong>{refusal.title}.</strong> {refusal.message}</p>
            <div class="document-view__refusal-actions">
                {#if refusal.opensDocument && onopenintab}
                    <button type="button" class="gk-button gk-button--small shrink-0" data-testid="edit-refused-open-in-tab" onclick={openRefusedInTab}>Open in tab</button>
                {/if}
                <button type="button" class="gk-button gk-button--small shrink-0" data-testid="edit-refused-dismiss" onclick={clearRefusal}>Dismiss</button>
            </div>
        </div>
    {/if}
    {#if seeding}
        <!-- One live region for the wait: it says it is loading, and once, if the load is stuck, says
             so (`stuck-load.ts`). Both states fill the same box, so nothing moves between them. -->
        <div class="document-view__loading" data-testid="document-loading" role="status" data-stuck={stuck || undefined}>
            <div class="document-view__loading-box">
                {#if stuck}
                    <p class="document-view__stuck">{STUCK_LOAD_MESSAGE}</p>
                    {#if canReadAgain}
                        <button type="button" class="gk-button document-view__load-again" onclick={readAgain} data-testid="document-load-again">Try again</button>
                    {/if}
                {:else}
                    <LoadingSweep label="Loading document" />
                    <span>Loading document…</span>
                {/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .document-view {
        /* What takes the foot of the View in the flow, below the box the text scrolls in: the new
           line buttons' row (ADR 0168) and the Match List (ADR 0153). What floats over the text,
           the Lock button and a refused edit's reason, is placed above both. */
        --gk-foot-height: calc(var(--gk-match-list-height, 0px) + var(--gk-end-buttons-height, 0px));
        position: relative; /* anchors the loading overlay (and the clipped mount counter) */
        height: 100%;
        display: flex;
        flex-direction: column;
        background: var(--gk-surface-0);
        color: var(--gk-text-default);
    }
    .document-view__editor {
        flex: 1;
        min-height: 0;
        overflow: auto;
    }
    /* Content-loading overlay: sits over the (empty) editor, never steals its clicks. */
    .document-view__loading {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        pointer-events: none;
        font-size: 0.875rem;
        color: var(--gk-text-muted, var(--gk-text-default));
    }
    /* The same box for loading and for a stuck load: room for the message and its button from the start. */
    .document-view__loading-box {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
        min-height: 5rem;
        max-width: 22rem;
        padding: 0 1rem;
        text-align: center;
    }
    .document-view__stuck {
        margin: 0;
        color: var(--gk-text-default);
    }
    /* The overlay lets the pointer through to the editor; its button takes it back. */
    .document-view__load-again {
        pointer-events: auto;
    }
    .document-view__loading :global(.loading-sweep) {
        max-width: 8rem;
    }
    /* A Draft whose concept gained a page underneath it — offered, never forced. */
    .document-view__notice {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        border-bottom: 1px solid var(--gk-border-soft);
        background: var(--gk-surface-2);
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
    }
    /* A refused edit's reason: a strip at the foot of the pane, the same margin each side (the
       right one grown by the scrollbar, like the Lock button), above the editor rather than in
       its flow (rule 9: nothing moves under the caret). */
    .document-view__refusal {
        position: absolute;
        left: 1rem;
        right: calc(1rem + var(--gk-scrollbar-inset, 0px));
        bottom: calc(1rem + var(--gk-foot-height));
        z-index: 2;
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: 0.5rem 0.75rem;
        border: 1px solid var(--gk-border-strong);
        border-radius: 0.5rem;
        background: var(--gk-surface-1);
        box-shadow: var(--gk-control-shadow);
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
        line-height: 1.4;
    }
    /* The text takes the row beside the buttons while it has 16rem; narrower (a phone, a Task
       Editor part), the buttons go under it rather than squeezing it into a column. */
    .document-view__refusal p {
        flex: 1 1 16rem;
        margin: 0;
    }
    .document-view__refusal-actions {
        display: flex;
        gap: 0.5rem;
        margin-left: auto;
    }
    /* The Lock button owns the bottom right corner, so the strip sits above it (button height
       plus the gap) rather than giving up its margins. */
    .document-view--floating .document-view__refusal {
        bottom: calc(1rem + 2.75rem + 0.75rem + var(--gk-foot-height));
    }
    /* The Match List (ADR 0153) takes the foot of the View in the flow, so the editor above it
       gives up exactly its height and nothing covers the text. */
    .document-view__matches {
        flex: none;
    }
    .document-view__error {
        border-bottom: 1px solid var(--gk-danger-border, #fecaca);
        background: var(--gk-danger-surface, #fef2f2);
        color: var(--gk-text-danger);
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
    }
    /* Let CodeMirror fill the pane. */
    .document-view__editor :global(.cm-editor) {
        height: 100%;
    }
    /*
     * Graph Settings → Document width (content-width.ts): in a pane wider than the setting, a tab's
     * text and everything drawn beneath it in the scroller (the panels, the backlinks, the roll) keep
     * to a centred column of that width. The scroller takes the room as side padding rather than the
     * text taking a max-width, so the scrollbar stays at the pane's edge, a wheel in the margin still
     * scrolls, and the layers CodeMirror and the selection draw from the scroller's edge line up.
     * `100%` here is the pane's width; the property follows the editor's zoom. A press in the
     * margin is handled in below-text-events.ts. Only a tab's own scroller: an embedded or rolled
     * editor already sits in a column. The new line buttons' row, below the scroller, takes the
     * same margins, so its names stay lined up with the text's left edge.
     */
    .document-view--tab {
        --gk-content-margin: max(0px, (100% - var(--gk-content-max-width, 100%)) / 2);
    }
    .document-view--tab > .document-view__editor > :global(.cm-editor) > :global(.cm-scroller) {
        padding-inline: var(--gk-content-margin);
    }
    .document-view--tab > :global(.end-buttons) {
        padding-inline: calc(0.5rem + var(--gk-content-margin));
    }
    /* The Lock button over an unlocked Protected Document: bottom right, the same distance from
       each edge. Anchored to the pane rather than the viewport, so on a phone it sits just above
       the Command Bar (the pane ends where the bar begins) and on desktop inside its own split.
       The right inset grows by the scrollbar's measured width (see `observeScrollbar`), so a
       long document's classic scrollbar does not eat the margin. */
    .document-view__lock {
        position: absolute;
        right: calc(1rem + var(--gk-scrollbar-inset, 0px));
        bottom: calc(1rem + var(--gk-foot-height));
        z-index: 2;
        /* A raised icon button (`gk-icon-button gk-button--raised` draws the border, surface and
           lift), round and a thumb's width whatever the pointer, in the accent. */
        width: 2.75rem;
        height: 2.75rem;
        border-radius: 9999px;
        color: var(--gk-accent);
        touch-action: manipulation;
        transition:
            background-color 120ms ease,
            transform 120ms ease;
    }
    /* Room below the last line, while the Lock button or the new line buttons show (ADR 0168). It
       lets the last line scroll clear of the Lock button, which floats over the text at the bottom
       right, and lets a caret on the last line keep its room above the pane's foot
       (`roomBelowCaret`), where a menu at the caret opens. The new line buttons cover nothing
       themselves: their row is below the text's box. */
    .document-view--foot-room .document-view__editor :global(.cm-content) {
        padding-bottom: 4.5rem;
    }
    /*
     * A journal tab's Journal Panels (ADR 0120, amended
     * 2026-10-12), the backlinks beneath the text (ADR 0135) and a journal tab's roll (ADR 0136),
     * mounted into the editor's scroller after its content. CodeMirror lays the scroller out as a
     * flex row, so while any of them is drawn the row wraps, each takes a row of its own
     * (JournalPanels.svelte, DocumentBacklinks.svelte, JournalRoll.svelte),
     * and the rows do not stretch to share the pane's height. The content gives
     * up its full pane height for one line of room under the last line, where a click still puts
     * the caret at the end, so what is beneath follows the text instead of starting below the fold.
     */
    .document-view--below-text .document-view__editor :global(.cm-scroller) {
        flex-wrap: wrap;
        align-content: flex-start;
    }
    /* After the Lock button's rule, which it replaces while the section is drawn: the button's
       room moves to the section's foot, below the last thing in the scroller. */
    .document-view--below-text .document-view__editor :global(.cm-content) {
        min-height: 0;
        padding-bottom: calc(0.75rem + var(--gk-line-pitch));
    }
    /* Child combinators: the older days in a Journal Roll are editors inside this one, and the
       room at the foot belongs to the tab's own scroller only. */
    .document-view--foot-room.document-view--below-text > .document-view__editor > :global(.cm-editor) > :global(.cm-scroller) {
        padding-bottom: 3.75rem;
    }
    /*
     * An older day in a Journal Roll (ADR 0136): an editor at its natural height, scrolled by the
     * tab's scroller. Every box from the View down to CodeMirror's scroller takes its content's
     * height and lets it show, and the text never fills a pane it does not have.
     */
    .document-view--rolled {
        height: auto;
        background: transparent;
    }
    .document-view--rolled .document-view__editor {
        flex: none;
        overflow: visible;
    }
    .document-view--rolled .document-view__editor :global(.cm-editor) {
        height: auto;
    }
    .document-view--rolled .document-view__editor :global(.cm-scroller) {
        height: auto;
        overflow: visible;
    }
    .document-view--rolled .document-view__editor :global(.cm-content) {
        min-height: 0;
    }
    /* At the foot of the pane while the day is in view, rather than at the foot of a day that may
       run well below it. */
    .document-view--rolled .document-view__refusal {
        position: sticky;
    }
    .document-view__lock:active {
        transform: scale(0.96);
    }
    .document-view__lock :global(svg) {
        display: block;
    }
    @media (prefers-reduced-motion: reduce) {
        .document-view__lock {
            transition: none;
        }
    }
    /* Mount-counter: present in the DOM for the lifecycle test, visually hidden. */
    .document-view__mounts {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
    }
</style>
