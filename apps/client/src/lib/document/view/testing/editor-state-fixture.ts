/**
 * Node-level harness for editor behaviour: a real CodeMirror `EditorState` carrying the outliner
 * keymap, the shared analysis and the transaction filters (caret clamp, block selection, frontmatter
 * boundary, paste clamp, fence guard), driven without an `EditorView` or a DOM.
 *
 * This is the fast tier of the editor's test split (Document Editor.md → *Test split*). CodeMirror's
 * own `@codemirror/commands` suite tests commands the same way, against `{ state, dispatch }`, and
 * every structural command in `outliner-keymap.ts` is a `StateCommand` for exactly this reason.
 * Anything that needs geometry (clamped hang-indents, widget heights, hit-testing) stays in the
 * Playwright specs over `/dev/editor`.
 *
 * Fixture notation (the same one the rule tables in Editor Content Rules.md use):
 *
 *   `- item|`            a caret after "item"
 *   `- «one\n- two»`     a selection from "one" to the end of "two" (anchor « … head »)
 *   `- »one\n- two«`     the same selection with its head first, as dragged upwards; a result
 *                        always prints as `«…»`
 *
 * Pass `{ caret: '¦' }` when a fixture needs a literal `|` (a table row, an image size hint).
 */

import {
    deleteCharBackward,
    deleteCharForward,
    deleteGroupBackward,
    deleteGroupForward,
    indentLess,
    indentMore,
    insertBlankLine,
    insertNewlineAndIndent,
    moveLineDown,
    moveLineUp,
    redo,
    selectAll,
    undo,
} from '@codemirror/commands'
import { EditorSelection, EditorState, type Extension, type StateCommand, type Transaction } from '@codemirror/state'
import type { Command } from '@codemirror/view'

import { editorAnalysis } from '../analysis/editor-analysis'
import { blockSelection } from '../block-select'
import { codeCarets, columnTyping } from '../code-carets'
import { caretClamp } from '../caret-clamp'
import { fenceDeleteGuard, fenceGuard, fencePad } from '../fence-guard'
import { frontmatterBoundaryGuard } from '../frontmatter-boundary'
import { frontmatterBindings, frontmatterKeys } from '../frontmatter-keys'
import { type EditRefusal, refusalIn } from '../edit-refused'
import { deleteHeal } from '../delete-heal'
import { leaveTidy } from '../leave-tidy'
import { localHistoryExtension } from '../editor-history'
import { outlinerBindings, outlinerKeymap } from '../outliner-keymap'
import { pasteClamp, type PLAIN_PASTE_USER_EVENT } from '../paste-clamp'
import { wrapSelectionOnInput } from '../wrap-selection'

export interface FixtureOptions {
    /** The caret marker character. Default `|`. */
    caret?: string
}

export interface ParsedFixture {
    doc: string
    anchor: number
    head: number
}

/**
 * Strip the caret / selection markers out of `text`, returning the plain doc and the selection.
 * `«…»` is a range with its anchor at `«` and its head at `»`. Written the other way round, `»…«`,
 * it is the same range with the head first: a selection dragged upwards, where the keys that read
 * the head's line act on another line than they would for the range forwards.
 */
export function parseFixture(text: string, options: FixtureOptions = {}): ParsedFixture {
    const caret = options.caret ?? '|'
    const open = text.indexOf('«')
    const close = text.indexOf('»')
    if (open >= 0 || close >= 0) {
        if (open < 0 || close < 0 || text.indexOf('«', open + 1) >= 0 || text.indexOf('»', close + 1) >= 0) {
            throw new Error(`Unbalanced selection markers in fixture: ${text}`)
        }
        const [from, to] = open < close ? [open, close] : [close, open]
        const doc = text.slice(0, from) + text.slice(from + 1, to) + text.slice(to + 1)
        return open < close ? { doc, anchor: open, head: close - 1 } : { doc, anchor: open - 1, head: close }
    }
    const at = text.indexOf(caret)
    if (at < 0) throw new Error(`Fixture has no caret marker (${caret}): ${text}`)
    if (text.indexOf(caret, at + 1) >= 0) throw new Error(`Fixture has more than one caret marker: ${text}`)
    const doc = text.slice(0, at) + text.slice(at + caret.length)
    return { doc, anchor: at, head: at }
}

/** Render a state back into fixture notation: the doc with the main selection marked. */
export function renderFixture(state: EditorState, options: FixtureOptions = {}): string {
    const caret = options.caret ?? '|'
    const doc = state.doc.toString()
    const sel = state.selection.main
    if (sel.empty) return doc.slice(0, sel.head) + caret + doc.slice(sel.head)
    // A selection renders left to right whichever end is the head; `head()` says which.
    return doc.slice(0, sel.from) + '«' + doc.slice(sel.from, sel.to) + '»' + doc.slice(sel.to)
}

export interface EditorFixtureOptions extends FixtureOptions {
    /** Extra extensions to load beside the standard editor stack. */
    extensions?: Extension[]
    /**
     * Leave out the transaction filters (caret clamp, block selection, fence guard). Default false:
     * the filters are part of the behaviour the rule tables describe.
     */
    withoutFilters?: boolean
}

/**
 * Default handlers for the keys the outliner layer yields on, mirroring the `defaultKeymap` and
 * `historyKeymap` entries that sit under it in `cm-document.ts`. Only the keys the rule tables use.
 */
const DEFAULT_KEY_HANDLERS: Record<string, StateCommand> = {
    Enter: insertNewlineAndIndent,
    // CodeMirror binds Shift+Enter to the same newline, under the outliner's soft line keys.
    'Shift-Enter': insertNewlineAndIndent,
    'Mod-Enter': insertBlankLine,
    // Typed as `Command` upstream but implemented over `{ state, dispatch }` only.
    Backspace: stateOnly(deleteCharBackward),
    // CodeMirror binds Shift+Backspace to the same delete, past the outliner's Backspace keys.
    'Shift-Backspace': stateOnly(deleteCharBackward),
    Delete: stateOnly(deleteCharForward),
    // The word deletes (Alt on a Mac). A Mac's Cmd+Backspace deletes to the line boundary, which
    // needs a view to find, so no row presses it; the fence delete guard judges it all the same.
    'Mod-Backspace': stateOnly(deleteGroupBackward),
    'Mod-Delete': stateOnly(deleteGroupForward),
    'Alt-ArrowUp': stateOnly(moveLineUp),
    'Alt-ArrowDown': stateOnly(moveLineDown),
    // CodeMirror's indent of the caret's lines, which the outliner leaves bound.
    'Mod-]': indentMore,
    'Mod-[': indentLess,
    'Mod-z': undo,
    'Mod-y': redo,
    // CodeMirror's own, which the frontmatter's select-all declines to in a document with no block.
    'Mod-a': selectAll,
}

/** Treat a view-typed command that only reads `state` and calls `dispatch` as a state command. */
function stateOnly(command: Command): StateCommand {
    return command as unknown as StateCommand
}

/** A headless editor: state plus the same dispatch surface a `StateCommand` sees in a live view. */
export class HeadlessEditor {
    state: EditorState
    private readonly options: FixtureOptions

    constructor(state: EditorState, options: FixtureOptions = {}) {
        this.state = state
        this.options = options
    }

    dispatch = (tr: Transaction): void => {
        this.state = tr.state
    }

    /** The document plus caret / selection in fixture notation. */
    fixture(options: FixtureOptions = this.options): string {
        return renderFixture(this.state, options)
    }

    text(): string {
        return this.state.doc.toString()
    }

    head(): number {
        return this.state.selection.main.head
    }

    /**
     * Press a key by CodeMirror name (`Enter`, `Shift-Tab`, `Alt-ArrowUp`, `Mod-Enter`, …): the
     * frontmatter bindings first (they sit above the outliner's in the live keymap), then the outliner
     * bindings for that key in order until one handles it, then the default handler. Returns whether
     * anything handled the key.
     */
    key(name: string): boolean {
        for (const binding of [...frontmatterBindings(), ...outlinerBindings()]) {
            if (binding.key !== name || !binding.run) continue
            if (binding.run(this as never)) return true
        }
        const fallback = DEFAULT_KEY_HANDLERS[name]
        return fallback ? fallback(this) : false
    }

    /**
     * Type text over the selection the way the live input handler sees it (wrap-selection.ts): a
     * wrap key over a selection encloses it, anything else is the ordinary typed replace.
     */
    type(text: string): void {
        // Text typed into a rectangle is placed by the column rules, ahead of every other handler (code-carets.ts).
        const typed = columnTyping(this.state, text) ?? wrapSelectionOnInput(this.state, text)
        this.dispatch(this.state.update(typed ?? { ...this.state.replaceSelection(text), userEvent: 'input.type' }))
    }

    /**
     * Paste (or drop) text over the selection, the way CodeMirror's clipboard handling dispatches it,
     * or as a [[Plain Paste]] dispatches it (`augmentations/plain-paste.ts`).
     */
    paste(text: string, event: 'input.paste' | 'input.drop' | typeof PLAIN_PASTE_USER_EVENT = 'input.paste'): void {
        this.dispatch(this.state.update(this.state.replaceSelection(text), { userEvent: event }))
    }

    /**
     * Paste a line copied with nothing selected, the way CodeMirror's `doPaste` dispatches it when the
     * caret is empty too: the copied line and a line break inserted at the start of the caret's line,
     * the caret moved on past them.
     */
    pasteLine(text: string): void {
        const head = this.state.selection.main.head
        const insert = text + this.state.lineBreak
        this.dispatch(
            this.state.update({
                changes: { from: this.state.doc.lineAt(head).from, insert },
                selection: EditorSelection.cursor(head + insert.length),
                userEvent: 'input.paste',
                scrollIntoView: true,
            }),
        )
    }

    /** Cut the selection, the way CodeMirror's cut handler dispatches it (the text itself is not kept here). */
    cut(): void {
        this.dispatch(this.state.update(this.state.replaceSelection(''), { userEvent: 'delete.cut' }))
    }

    /** Move the caret (or set a selection) without any edit. */
    select(anchor: number, head = anchor): void {
        this.dispatch(this.state.update({ selection: EditorSelection.single(anchor, head), userEvent: 'select' }))
    }
}

/** Build a headless editor from fixture notation with the standard editor stack loaded. */
export function editorFixture(text: string, options: EditorFixtureOptions = {}): HeadlessEditor {
    const { extensions = [], withoutFilters = false } = options
    const parsed = parseFixture(text, options)
    const state = EditorState.create({
        doc: parsed.doc,
        selection: EditorSelection.single(parsed.anchor, parsed.head),
        extensions: [
            localHistoryExtension(),
            outlinerKeymap(),
            editorAnalysis(),
            // The live order: cm-document.ts registers the fence guard, paste clamp and delete heal,
            // then the feature stack (editor-extensions.ts) adds block selection, the caret clamp, the
            // fence pad and the frontmatter guard AFTER them. Filters run last-registered first, so the
            // pad runs before the clamp, the clamp before the delete heal, and the paste clamp sees the
            // raw paste before the guard re-pads what is left. A fixture in another order passes rows
            // the browser fails (the heal's caret).
            ...(withoutFilters ? [] : [leaveTidy(), fenceGuard(), pasteClamp(), deleteHeal(), blockSelection(), caretClamp(), codeCarets(), fencePad(), fenceDeleteGuard(), frontmatterBoundaryGuard(), frontmatterKeys()]),
            ...extensions,
        ],
    })
    return new HeadlessEditor(state, options)
}

/**
 * Every refusal `editor` dispatches from now on, in order (`edit-refused.ts`). A headless editor has no
 * view, so the reporter the View installs (an update listener) never runs; this reads each dispatched
 * transaction instead, as that listener does.
 */
export function collectRefusals(editor: HeadlessEditor): EditRefusal[] {
    const refusals: EditRefusal[] = []
    const dispatch = editor.dispatch
    editor.dispatch = (tr) => {
        const reason = refusalIn(tr)
        if (reason) refusals.push(reason)
        dispatch(tr)
    }
    return refusals
}

/** Shorthand: press one key on a fixture and return the result in fixture notation. */
export function press(before: string, key: string, options: EditorFixtureOptions = {}): string {
    const editor = editorFixture(before, options)
    editor.key(key)
    return editor.fixture()
}
