/**
 * Where an upload's reference will land, held while its bytes are in flight (Editor Content Rules →
 * *An upload in flight*).
 *
 * An upload used to remember a raw offset and insert there when the bytes landed, seconds later,
 * whatever had been typed meanwhile: Backspace, Enter and a word put a picture mid-word, or at column
 * 0 with the next block left hanging under it. Now each upload holds a **place**: the position it
 * started at, mapped through every change since, and the text of that position's line as it was. The
 * editor draws a placeholder at the end of that line ("Uploading beds.png…"), a widget and never text
 * in the document, so it moves with its block and nothing of it can sync, be undone or be saved.
 *
 * When a file lands ({@link landingPosition}): if the place's line is as it was, the reference goes
 * where the upload started, as it always has, or at the end of the word it started in ({@link outOfWord}) (`asset-upload.ts` decides the shape: inline, the
 * block's own content, or a line of its own). If the line changed, it goes at the end of that line,
 * so it is never put between two characters typed since, and a picture takes a line of its own under
 * the block as a picture pasted there would. If a change took the place's whole line with its line
 * break, or emptied it (the block was deleted, cut, or selected with its neighbours and replaced),
 * the place is **gone**: the stored file is kept and nothing is inserted, and the upload says so
 * (`upload-activity.ts`). A change that rewrites the line where it stands (a task's checkbox, a tag
 * or date from a menu, the tidy on leaving a line) only changes the line. An Undo of the removal
 * brings the place back with its line ({@link restoreOnUndo}).
 */

import { invertedEffects } from '@codemirror/commands'
import { type EditorState, type Extension, StateEffect, StateField, type Transaction } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view'

/** One upload's place. */
export interface UploadPlace {
    id: number
    /** What the placeholder says: "Uploading beds.png…". */
    label: string
    /** Where the next reference lands when its line is unchanged; mapped through every change, staying before text typed at it. */
    anchor: number
    /** The anchor's line as it was when the place was set, and the anchor's column in it. */
    lineText: string
    column: number
    /** A change removed the anchor's whole line: nothing will be inserted. */
    gone: boolean
}

/** Hold a place for upload `id` at `at`, or move it there (after each file of a batch lands), with the placeholder's words. */
export const holdUploadPlace = StateEffect.define<{ id: number; at: number; label: string }>()
/** Let a place go: its upload is over. */
export const releaseUploadPlace = StateEffect.define<number>()
/**
 * Bring a gone place back at `anchor`: what the undo history replays when it takes back the change
 * that removed the place's line ({@link restoreOnUndo}). Mapped through later changes as the history
 * holds it.
 */
const restoreUploadPlace = StateEffect.define<{ id: number; anchor: number }>({
    map: (value, mapping) => ({ ...value, anchor: mapping.mapPos(value.anchor, -1) }),
})
/** Make place `id` gone again: what the history replays when it redoes the removal of its line. */
const removeUploadPlace = StateEffect.define<number>()

/**
 * Whether a change in `tr` removed the block on the line holding `anchor` (in the document before
 * it): took all of its text and a line break beside it, or took all of its text and left the line
 * empty, which is no block. A change that only replaces the line's text with other text, however
 * much of it, leaves the block where it was. Each change is read on its own (`individual`): two
 * changes that touch, such as the line above deleted and this one rewritten, would together read as
 * this line's removal.
 */
function removesLine(tr: Transaction, anchor: number): boolean {
    const line = tr.startState.doc.lineAt(anchor)
    let removed = false
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        if (fromA >= toA || fromA > line.from || toA < line.to) return
        if (fromA < line.from || toA > line.to || fromB === toB) removed = true
    }, true)
    return removed
}

/**
 * `anchor` through the changes in `tr`. Text typed at the anchor goes after it (-1), so the reference
 * lands before what was typed. An anchor inside text a change replaced, such as a line rewritten
 * where it stands by a checkbox's click, keeps its column in the new text rather than falling to the
 * start of the change, where a line put in above would carry it off its own line, and stays on the
 * line the change starts on.
 */
function mapAnchor(tr: Transaction, anchor: number): number {
    const before = tr.changes.mapPos(anchor, -1)
    const after = tr.changes.mapPos(anchor, 1)
    if (before === after) return before
    // On the line the change starts on, never past its end: an Undo can put several lines back at once.
    const column = anchor - tr.startState.doc.lineAt(anchor).from
    const line = tr.newDoc.lineAt(before)
    return Math.max(Math.min(line.from + column, line.to, after), before)
}

/**
 * `place` through the changes in `tr`: gone when its line went, else mapped. An Undo or Redo is not
 * read for a removal: the history replays what the change it takes back did to the place
 * ({@link restoreOnUndo}), where an Undo that takes back typing, a line break and a rewrite at once
 * replaces the place's line and the break after it in one change, and would read as a deletion.
 */
function mapPlace(place: UploadPlace, tr: Transaction): UploadPlace {
    const anchor = mapAnchor(tr, place.anchor)
    const history = tr.isUserEvent('undo') || tr.isUserEvent('redo')
    if (place.gone || history || !removesLine(tr, place.anchor)) return { ...place, anchor }
    return { ...place, anchor, gone: true }
}

/**
 * For the undo history: a change that made a place gone is undone with the place brought back where
 * it was, in the document as it was before that change, which is what the Undo restores; the Undo
 * that brought it back is redone with the place gone again. The history maps the effects through
 * later changes, and joins them with the rest of an Undo that takes back several changes at once.
 */
const restoreOnUndo = invertedEffects.of((tr) => {
    const before = tr.startState.field(uploadPlacesField, false) ?? []
    const after = tr.state.field(uploadPlacesField, false) ?? []
    return before.flatMap((place): StateEffect<unknown>[] => {
        const next = after.find((candidate) => candidate.id === place.id)
        if (next === undefined || next.gone === place.gone) return []
        return place.gone ? [removeUploadPlace.of(place.id)] : [restoreUploadPlace.of({ id: place.id, anchor: place.anchor })]
    })
})

function placeAt(state: EditorState | { doc: EditorState['doc'] }, id: number, at: number, label: string): UploadPlace {
    const line = state.doc.lineAt(at)
    return { id, label, anchor: at, lineText: line.text, column: at - line.from, gone: false }
}

/** Every upload's place in this editor, mapped through every change. */
export const uploadPlacesField = StateField.define<readonly UploadPlace[]>({
    create: () => [],
    update(places, tr) {
        let next = places
        if (tr.docChanged && places.length > 0) {
            next = places.map((place) => mapPlace(place, tr))
        }
        for (const effect of tr.effects) {
            if (effect.is(holdUploadPlace)) {
                const { id, at, label } = effect.value
                const held = placeAt({ doc: tr.newDoc }, id, Math.min(Math.max(at, 0), tr.newDoc.length), label)
                next = [...next.filter((place) => place.id !== id), held]
            } else if (effect.is(releaseUploadPlace)) {
                next = next.filter((place) => place.id !== effect.value)
            } else if (effect.is(removeUploadPlace)) {
                next = next.map((place) => (place.id === effect.value ? { ...place, gone: true } : place))
            } else if (effect.is(restoreUploadPlace)) {
                const { id, anchor } = effect.value
                next = next.map((place) => (place.id === id && place.gone ? { ...place, gone: false, anchor: Math.min(Math.max(anchor, 0), tr.newDoc.length) } : place))
            }
        }
        return next
    },
})

/** Upload `id`'s place, or null when it has none in this editor (released, or the editor was remounted). */
export function uploadPlace(state: EditorState, id: number): UploadPlace | null {
    return state.field(uploadPlacesField, false)?.find((place) => place.id === id) ?? null
}

/**
 * Where the next reference of `place` goes: the anchor itself while its line is as it was, else the
 * end of the anchor's line, so nothing typed since is split.
 */
export function landingPosition(state: EditorState, place: UploadPlace): number {
    return placeUnchanged(state, place) ? place.anchor : state.doc.lineAt(place.anchor).to
}

/**
 * `pos`, or past the end of the word it is inside, before the next word: where an upload that started
 * inside a word lands, so no
 * word is ever split (found by Bombadil, `pnpm verify:ui uploads`). A word is a run of anything but
 * white space, so a link or a reference is never split either.
 */
export function outOfWord(state: EditorState, pos: number): number {
    const line = state.doc.lineAt(pos)
    let at = pos - line.from
    if (at === 0 || at === line.text.length || !/\S/.test(line.text[at - 1]) || !/\S/.test(line.text[at])) return pos
    while (at < line.text.length && /\S/.test(line.text[at])) at++
    // And past the spaces after it, to where the next word starts, as a caret placed between two words rests.
    while (at < line.text.length && /\s/.test(line.text[at])) at++
    return line.from + at
}

/** Whether the place's line reads as it did when the place was held, the anchor at the same column. */
export function placeUnchanged(state: EditorState, place: UploadPlace): boolean {
    const line = state.doc.lineAt(place.anchor)
    return line.text === place.lineText && place.anchor - line.from === place.column
}

/** The placeholder: the upload's words in a quiet chip at the end of its line. */
class UploadPlaceholder extends WidgetType {
    constructor(readonly label: string) {
        super()
    }

    eq(other: UploadPlaceholder): boolean {
        return other.label === this.label
    }

    toDOM(): HTMLElement {
        const chip = document.createElement('span')
        chip.className = 'cm-upload-placeholder'
        chip.dataset.testid = 'upload-placeholder'
        const words = document.createElement('span')
        words.className = 'cm-upload-placeholder__label'
        words.textContent = this.label
        chip.appendChild(words)
        return chip
    }

    ignoreEvent(): boolean {
        return false
    }
}

function placeholders(state: EditorState): DecorationSet {
    const places = state.field(uploadPlacesField, false) ?? []
    const ranges = places
        .filter((place) => !place.gone)
        .map((place) => Decoration.widget({ widget: new UploadPlaceholder(place.label), side: 1 }).range(state.doc.lineAt(place.anchor).to))
    return Decoration.set(ranges, true)
}

const placeholderTheme = EditorView.baseTheme({
    // Monotone and quiet (ADR 0179): it says what is happening and takes no colour of its own. Text
    // at least 14px however far the editor is zoomed out (ADR 0106).
    '.cm-upload-placeholder': {
        marginLeft: '8px',
        padding: '0 6px',
        border: '1px solid var(--gk-border-soft, #d4d4d4)',
        borderRadius: '4px',
        fontSize: 'max(0.875rem, 0.85em)',
        lineHeight: '1.4',
        color: 'var(--gk-text-muted, #737373)',
        // A phone's own file names are long ("Screenshot 2026-12-09 at 14.30.15.png"): the chip is
        // never wider than its line, and the name ends in an ellipsis rather than running past the
        // column. A grid whose one column may shrink to nothing asks the line for no width of its
        // own: an inline-block of unbreakable words widened the editor's content to fit them, and
        // the editor scrolled sideways.
        display: 'inline-grid',
        gridTemplateColumns: 'minmax(0, max-content)',
        boxSizing: 'border-box',
        maxWidth: 'calc(100% - 8px)',
        verticalAlign: 'bottom',
        pointerEvents: 'none',
        userSelect: 'none',
    },
    '.cm-upload-placeholder__label': {
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
    },
})

/** The places, and the placeholder each draws. */
export function uploadPlaces(): Extension {
    return [uploadPlacesField, restoreOnUndo, EditorView.decorations.compute([uploadPlacesField], placeholders), placeholderTheme]
}

/** The placeholder's words for the files still to land. */
export function placeholderLabel(names: readonly string[]): string {
    return names.length === 1 ? `Uploading ${names[0]}…` : `Uploading ${names.length} files…`
}
