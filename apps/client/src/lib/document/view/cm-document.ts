/**
 * Framework-free CodeMirror 6 wiring for a single document.
 *
 * The contract enforces ADR 0010's rule — CodeMirror is not the source of truth:
 * - local edits are pushed out via `onChange` (the caller forwards them to the
 *   backend's EditorDocument.applyChange);
 * - external edits are pushed in via the returned `setExternalText`, which
 *   replaces the doc WITHOUT re-firing `onChange` (no echo loop), using an
 *   annotation to mark the transaction as remote.
 *
 * The Server engine will later replace this body with a Yjs binding
 * (`y-codemirror.next`) behind the same `createDocumentEditor` signature.
 */

import { historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, type Extension, Facet, Prec, Transaction } from '@codemirror/state'
import { EditorView, ViewPlugin, drawSelection, dropCursor, keymap } from '@codemirror/view'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import type { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

import { getEditorFontSize, onEditorFontSizeChange } from '../editor-font'
import type { TextChange } from '../types'
import { codeHighlighting, markdownWithCodeHighlight } from './augmentations/code-highlight'
import { textFileExtensions } from './text-file'
import { deleteHeal } from './delete-heal'
import { editorDefaultKeymap } from './editor-default-keymap'
import { leaveTidy } from './leave-tidy'
import { collabSelectionHistory } from './collab-selection-history'
import { carriedHistory, collabEditorHistory, editorHistory, joinableUndoStepField, localHistoryExtension } from './editor-history'
import { fenceGuard } from './fence-guard'
import { pasteClamp } from './paste-clamp'
import { outlinerLayer } from './outliner-layer'
import { NEW_GROUP_DELAY, undoGrouping } from './undo-grouping'
import { editorAnalysis } from './analysis/editor-analysis'
import { minimalReplacement } from './minimal-replacement'
import { createSendAndHear } from './send-and-hear'
import { sequentialTextChanges } from './sequential-text-changes'

/** Marks a transaction as externally-originated so it is not echoed back out. */
export const EXTERNAL = Annotation.define<boolean>()

/**
 * Marks a change the editor makes as a placement, not an edit, where the transaction is no `select`
 * event to say so: an untouched line the end-of-document buttons started, taken back out
 * (end-of-document.ts). Without a user event of its own, the transaction moves nothing else that
 * listens for one (a held reveal, spell check's first edit).
 */
export const placementChange = Annotation.define<boolean>()

/**
 * Whether a transaction is an edit: it changes the text, and not only by riding on a caret move (a
 * `select` event, as tidy on leave trimming the line the caret left) or as a placement
 * (`placementChange`). A [[Draft]] is written only by an edit (ADR 0145).
 */
export function isEdit(tr: Transaction): boolean {
    return tr.docChanged && !tr.isUserEvent('select') && tr.annotation(placementChange) !== true
}

/**
 * Whether this editor is bound to a shared Y.Text. A transaction filter reads it to leave
 * Y-originated transactions alone: y-codemirror dispatches a remote member's change, and the
 * shared undo manager's undo, as ordinary transactions with no user event and no exported
 * annotation to test for (v0.3.5), so "collaborative, and not this user's own editing" is the
 * only way to recognise one.
 */
export const collaborative = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/**
 * Horizontal padding (px) a block selection's rectangles extend beyond the text they cover
 * (selection-layer.ts). A character selection has none, so its ends sit where the caret would.
 * Vertically a rectangle spans the whole line box, whose leading is the padding.
 */
export const SELECTION_PAD = 6

/** The editor content's horizontal padding; the backlinks beneath a document line up with it. */
export const CONTENT_PAD_X = '1.25rem'

/**
 * The editor's font size, as a theme of its own that a zoom swaps. The size also lives on the
 * document root as `--editor-font-size` (editor-font.ts), for everything else sized off it, but
 * CodeMirror does not see a change there: it re-measures when its scroller resizes, which a zoom
 * never does. Asking it to measure is not enough either: in a document shorter than the pane the
 * content box keeps its `min-height: 100%`, so CodeMirror finds its height unchanged and skips the
 * lines. Unmeasured, the height map keeps the old line heights, and nothing measured off the text
 * (the clamp's prose metrics, the guide threads) follows the zoom until the next edit. A changed
 * theme is what makes CodeMirror re-measure every line and report a geometry change.
 *
 * One theme per size, kept, so zooming back and forth mounts no new styles.
 */
const fontSizeTheme = new Compartment()
const fontSizeThemes = new Map<number, Extension>()

function themeForFontSize(px: number): Extension {
    let theme = fontSizeThemes.get(px)
    if (!theme) fontSizeThemes.set(px, (theme = EditorView.theme({ '&': { fontSize: `${px}px` } })))
    return theme
}

const followFontSize = ViewPlugin.define((view) => ({
    destroy: onEditorFontSizeChange(() => {
        const theme = themeForFontSize(getEditorFontSize())
        if (fontSizeTheme.get(view.state) !== theme) view.dispatch({ effects: fontSizeTheme.reconfigure(theme) })
    }),
}))

export interface DocumentEditorOptions {
    parent: HTMLElement
    doc: string
    /**
     * Fired for every editor-originated change. `edited` is false when the change only rode on a
     * caret move (a `select` transaction), tidy on leave trimming the line the caret walked away
     * from, or was a placement (`isEdit`). Every other change, typing or a Command's insert alike,
     * is an edit. A [[Draft]] is
     * written only by an edit (ADR 0145). `after` is the editor's state once the change is in, which
     * says whether the Command Menu is open (a Draft holds a change made while it is).
     */
    onChange: (change: TextChange, edited: boolean, after: EditorState) => void
    /**
     * The document's text in the store now. Read when text arrives while this editor is still
     * sending a transaction's changes (send-and-hear.ts).
     */
    currentText: () => string
    /** Extra extensions (e.g. augmentation decorations). */
    extensions?: Extension[]
    /**
     * Collaborative buffer (Server engine / ADR 0010 gate): the Y.Text becomes the
     * source of truth via y-codemirror.next. CM history is replaced by Y.UndoManager
     * (local-only undo), and `doc` is ignored in favour of the Y.Text's content.
     * When `awareness` is provided, y-codemirror renders remote cursors/selections.
     */
    collab?: { ytext: Y.Text; awareness?: Awareness }
    /**
     * A file of a [[Plain Folder]] (ADR 0196): the tidy on leave is left out. It trims the line the
     * caret walked away from, which in a file written elsewhere changes a line the person only
     * visited, and two trailing spaces there are markdown's line break.
     */
    plain?: boolean
    /**
     * The file is text that is not markdown (a `.txt`, a script), named by this: no outliner keys,
     * no markdown parser and none of the guards that keep an outline in shape. The language's own
     * colours come from the file's name (text-file.ts). A markdown file opened as text is one too.
     */
    textFile?: string
    /**
     * The undo history of the editor this one replaces over the same text (`historyOf`), so a file
     * whose editor is switched can still undo what was typed before the switch (ADR 0204). Not for a
     * collaborative editor, whose undo is the shared manager's.
     */
    history?: unknown
}

export interface DocumentEditor {
    readonly view: EditorView
    /**
     * Reflect an external change (git reload, remote update, another editor on the document)
     * without firing onChange. Held while this editor is sending its own changes (send-and-hear.ts).
     */
    setExternalText(text: string): void
    /**
     * Forget every undo step. For a lock transition on a [[Protected Document]]: the swap between
     * plaintext and fence is not undoable (see `setExternalText`), but the edits made while
     * unlocked are, and their inverses hold plaintext that must not outlive the key. Undo is
     * dispatched past every transaction filter, so the history itself has to go. A no-op in
     * collab mode, whose undo manager never sees a protected document.
     */
    clearHistory(): void
    destroy(): void
}

/**
 * The collaborative editor's undo: a Y.UndoManager over the buffer, held to CodeMirror history's
 * grouping rule so that only adjacent typing joins one undo step. The manager's own rule is time
 * alone (`captureTimeout`), which merged a burst of edits in different places into one Mod-z.
 */
function collabHistory(collab: NonNullable<DocumentEditorOptions['collab']>): Extension {
    // One group delay for both: the manager's own capture window and the grouping rule's.
    const undoManager = new Y.UndoManager(collab.ytext, { captureTimeout: NEW_GROUP_DELAY })
    return [
        undoGrouping(undoManager),
        yCollab(collab.ytext, collab.awareness ?? null, { undoManager }),
        // After yCollab: the whole selection kept with each step and given back by undo and redo,
        // where y-codemirror.next gives back the main range alone. After it so its update sees each
        // edit in the Y.Text, and so its undo listener runs after y-codemirror.next's
        // (collab-selection-history.ts).
        collabSelectionHistory(undoManager),
        // So a surface holding only a view (the Command Bar's undo / redo buttons) runs this
        // manager's undo, not CodeMirror history's (editor-history.ts).
        editorHistory.of(collabEditorHistory(undoManager)),
        // The same "is the last step still the paste's" rule as the local history (ADR 0090).
        joinableUndoStepField,
    ]
}

/**
 * What differs by the kind of file the editor is over, each part for its own place in the list:
 * a graph's document, a markdown file of a Plain Folder, or a text file that is not markdown.
 */
function fileKindExtensions(plain: boolean, textFile: string | undefined): Record<'keys' | 'language' | 'guards' | 'heal', Extension> {
    // No outliner, no markdown and none of the guards that keep an outline in shape (text-file.ts).
    if (textFile !== undefined) return { keys: [], language: textFileExtensions(textFile), guards: [], heal: [] }
    return {
        // In a Plain Folder the other list kinds' keys come first, and Tab leaves prose alone (ADR 0195).
        keys: Prec.high(outlinerLayer({ plain })),
        language: [markdownWithCodeHighlight(), codeHighlighting()],
        // A Plain Folder leaves the tidy out: it would change a line the person only visited (ADR 0196).
        guards: [plain ? [] : leaveTidy(), fenceGuard(), pasteClamp()],
        heal: deleteHeal(),
    }
}

export function createDocumentEditor(options: DocumentEditorOptions): DocumentEditor {
    const { parent, doc, onChange, currentText, extensions = [], collab, plain = false, textFile, history } = options
    const kind = fileKindExtensions(plain, textFile)
    const historyCompartment = new Compartment()
    // Declared by the time a listener or the store calls either; `view` and `applyExternalText`
    // are defined below.
    const exchange = createSendAndHear((text) => applyExternalText(text), currentText)

    // Collab mode: suppresses the onChange echo while setExternalText routes a replace
    // through the Y.Text. y-codemirror.next does NOT export its ySyncAnnotation (v0.3.5),
    // but its Y-observer → view.dispatch is synchronous (dist y-sync, `_observer`), so a
    // re-entrancy flag covers Phase 1's only remote source. Real network updates (Phase 3)
    // flow through the same sync-engine call sites, which hold the same flag.
    let applyingExternal = false

    const updateListener = EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        if (applyingExternal) return // Y-originated remote change, don't echo
        if (update.transactions.some((t) => t.annotation(EXTERNAL))) return // external, don't echo
        // A single transaction can carry several changes (a wrap key, a format toggle, a
        // multi-caret edit). `applyChange` takes one at a time and every store splices as it goes, so
        // each change is expressed against the text the ones before it leave (sequential-text-changes.ts).
        const edited = update.transactions.some(isEdit)
        exchange.send(sequentialTextChanges(update.changes), (change) => onChange(change, edited, update.state))
    })

    const view = new EditorView({
        parent,
        state: EditorState.create({
            doc: collab ? collab.ytext.toString() : doc,
            extensions: [
                // Collab mode: the Y.Text is the buffer; Y.UndoManager scopes undo to local
                // edits (a co-editor's keystrokes are never undone by your Mod-z). The grouping
                // plugin goes FIRST: it must see each edit before yCollab's sync plugin pushes it
                // into the Y.Text, so an edit that should open a new undo step does (undo-grouping.ts).
                collab ? collabHistory(collab) : historyCompartment.of([localHistoryExtension(), carriedHistory(history)]),
                collaborative.of(Boolean(collab)),
                // A visible caret and selection. Without drawSelection() a custom
                // CM6 setup shows no cursor; this renders `.cm-cursor`, themed below.
                drawSelection(),
                dropCursor(),
                // Outliner block-ops (Tab/Enter/move/fold/…) intercept before the
                // defaults — Dual Mode Editor.md → Keyboard scheme.
                kind.keys,
                // CodeMirror's defaults without its comment chords: Mod+/ is the Keyboard Shortcuts
                // card's key and must not write to the document (editor-default-keymap.ts).
                keymap.of([...editorDefaultKeymap, ...(collab ? yUndoManagerKeymap : historyKeymap)]),
                kind.language,
                // Transaction filters run LAST-registered first, so the paste clamp sits after the fence
                // guard: a paste is clamped before the guard sees it, and the guard then only re-pads what
                // is left. The other way round the guard's corrections make the paste a multi-change
                // transaction the clamp leaves alone (paste-clamp.test.ts pins this).
                // The tidy on leave is registered first of all, so it judges the transaction after every
                // other filter has clamped, healed and guarded it (leave-tidy.ts).
                kind.guards,
                // A cut, a within-line delete that takes a bullet's marker, or Enter or typing over a
                // selection from prose that takes one, heals the survivors. The caret clamp (in
                // `extensions`, registered later) runs BEFORE it, so the heal places its own caret
                // when its change would swallow it (delete-heal.ts).
                kind.heal,
                editorAnalysis(),
                EditorView.lineWrapping,
                fontSizeTheme.of(themeForFontSize(getEditorFontSize())),
                followFontSize,
                EditorView.theme({
                    // The font size is `fontSizeTheme`, above: the persisted editor-font preference
                    // (editor-font.ts), swapped on every zoom so every open editor follows it live.
                    '&': { height: '100%' },
                    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--gk-text-default, #111)' },
                    // The selection highlight is drawn by selection-layer.ts (one padded, full-height
                    // rectangle per selected line); drawSelection keeps only the caret.
                    // Prose uses the site's sans font (CodeMirror's base theme forces monospace
                    // otherwise); code lines opt back into the mono token via their own classes.
                    // Padding gives the whole pane breathing room so text isn't flush to the edges.
                    '.cm-content': {
                        caretColor: 'var(--gk-text-default, #111)',
                        fontFamily: 'var(--gk-sans, "Inter", system-ui, sans-serif)',
                        // The editor shows source, so each character is drawn as itself. Inter's
                        // contextual alternates lift or drop `*`, `=` and other punctuation beside a
                        // capital and draw `->` as an arrow: `**` jumped as a capital was typed after
                        // it, and the two halves of a marker split across text runs sat at different
                        // heights.
                        fontVariantLigatures: 'no-contextual',
                        // Airier rows (Logseq-like) — more vertical breathing room for outliner text.
                        lineHeight: '1.7',
                        // The row pitch as a length, for anything that must be exactly one row tall
                        // without relying on in-flow text (the clamp's lifted-prefix strut).
                        '--gk-line-pitch': 'calc(var(--editor-font-size, 1rem) * 1.7)',
                        // The left side adds the fold column (app.css), where a top-level bullet's
                        // chevron is drawn (fold-controls.ts).
                        padding: `0.75rem ${CONTENT_PAD_X} 0.75rem calc(${CONTENT_PAD_X} + var(--gk-fold-column, 0px))`,
                    },
                    // The remote-caret name tag (y-codemirror.next). Its base theme sets `serif`, so
                    // without the font it is the one serif element in the app; and it inherits the
                    // outliner's hang-indent `text-indent` from the .cm-line (content-clamp.ts), which
                    // slid the name left of its own background — reset, as fence-render does.
                    '.cm-ySelectionInfo': {
                        fontFamily: 'var(--gk-sans, "Inter", system-ui, sans-serif)',
                        textIndent: '0',
                        // Dark on the pastel presence palette (presence-identity.ts) in both themes;
                        // the base theme's white assumed a saturated background.
                        color: '#262626',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        // Lifted to clear the added padding (the base theme's -1.05em assumes none).
                        top: '-1.35em',
                    },
                    // The middle lines of a remote multi-line selection carry y-codemirror's line
                    // decoration, whose base theme gives the line a 4px left margin: those lines, dots
                    // and all, sat 4px right of the lines above and below the remote selection, and
                    // the first line of the tree looked misaligned. Only the margin is reset: this
                    // rule outranks the base themes, so a padding reset here would also flatten the
                    // block-quote panel's top and bottom padding on a quoted line inside the selection
                    // (markdown-format.ts). The base theme's own `padding: 0` loses to the quote and
                    // `.cm-line` rules on specificity and order, so the line keeps the geometry the
                    // clamp and the quote gave it; the tint alone marks the selection.
                    '.cm-line.cm-yLineSelection': { margin: '0' },
                    // Snap the line pitch to whole pixels. 1.7 × 16px is 27.2px, so consecutive lines start
                    // at different sub-pixel offsets (.2, .4, .6, .8, 0) and anything small drawn on them,
                    // the bullet dots above all, rasterises differently line by line: rounder here, flatter
                    // and lighter there, which reads as dots of different sizes. round() keeps the ratio and
                    // lands every line on the pixel grid; browsers without it keep the unrounded value above.
                    '@supports (line-height: round(1px, 1px))': {
                        '.cm-content': {
                            lineHeight: 'round(calc(var(--editor-font-size, 1rem) * 1.7), 1px)',
                            '--gk-line-pitch': 'round(calc(var(--editor-font-size, 1rem) * 1.7), 1px)',
                        },
                    },
                    // Drop CodeMirror's default 6px `.cm-line` left padding so plain prose and headings
                    // start at the content edge — the same x as a top-level bullet's marker/dot. Bullet,
                    // continuation, and code lines all carry their own inline padding and are unaffected.
                    '.cm-line': { padding: '0 2px 0 0' },
                }),
                updateListener,
                ...extensions,
            ],
        }),
    })

    function applyExternalText(text: string): void {
        // The change and nothing more (ADR 0066): a whole-document replace threw the caret
        // to the end for a rewrite that touched one link, and on a synced graph it did not
        // cover anything typed concurrently, which then survived at the wrong place.
        const change = minimalReplacement(view.state.doc.toString(), text)
        if (!change) return
        if (collab) {
            // Through the Y.Text; the binding delivers it to CM synchronously, inside the
            // flag window, so onChange stays silent. Origin EXTERNAL keeps it OUT of
            // Y.UndoManager (default trackedOrigins is {null}): external content must not
            // be locally undoable — without this, captureTimeout merges the replace with
            // subsequent typing and one Ctrl+Z rewinds through it.
            const ytext = collab.ytext
            applyingExternal = true
            try {
                ytext.doc!.transact(() => {
                    ytext.delete(change.from, change.to - change.from)
                    ytext.insert(change.from, change.insert)
                }, EXTERNAL)
            } finally {
                applyingExternal = false
            }
            return
        }
        // Out of the undo history, as the collab branch keeps its swap out of the undo
        // manager: external content must not be locally undoable. For a Protected Document
        // the swap is the fence replacing the plaintext on lock, and its inverse would hand
        // the plaintext back to anyone pressing Mod-z at the locked document - and on past
        // every transaction filter, which undo skips.
        view.dispatch({
            changes: change,
            annotations: [EXTERNAL.of(true), Transaction.addToHistory.of(false)],
        })
    }

    return {
        view,
        setExternalText(text) {
            exchange.hear(text)
        },
        clearHistory() {
            if (collab) return
            // Dropping the extension discards its state field; putting it back creates a fresh one.
            view.dispatch({ effects: historyCompartment.reconfigure([]) })
            view.dispatch({ effects: historyCompartment.reconfigure(localHistoryExtension()) })
        },
        destroy() {
            view.destroy()
        },
    }
}
