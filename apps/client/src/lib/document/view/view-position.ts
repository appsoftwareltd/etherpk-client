/**
 * Applying a {@link ViewPosition} to a CodeMirror editor — the document-side
 * half of the position seam (#lib/navigation stays CM-free). Selection offsets
 * may predate remote edits, so they are clamped to the live doc length rather
 * than trusted (ADR 0023: approximate restoration is accepted).
 */

import { EditorSelection, Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import type { ViewPosition } from '#lib/navigation/index.js'

import { caretPlaced } from './augmentations/reveal-policy'

export function clampSelection(
    position: ViewPosition,
    docLength: number,
): { anchor: number; head: number } {
    const clamp = (n: number) => Math.max(0, Math.min(n, docLength))
    return { anchor: clamp(position.anchor), head: clamp(position.head) }
}

/**
 * A selection the app sets, rather than one the user made: a reveal, a restored [[Reading
 * Position]]. Kept out of the undo history, which is also how tidy on leave (leave-tidy.ts) knows
 * not to trim the line the caret left: the user did not walk away from it. A tidy there would be a
 * write nobody typed, and in a second editor on the same document, placing its caret as the first
 * one's edits arrived, it went back to the store while the first was still sending its own.
 */
export function placeSelection(anchor: number, head = anchor): TransactionSpec {
    return { selection: EditorSelection.range(anchor, head), annotations: Transaction.addToHistory.of(false) }
}

/** The live position of an editor (capture side of the adapter). */
export function editorPosition(view: EditorView): ViewPosition {
    const range = view.state.selection.main
    return { scrollTop: view.scrollDOM.scrollTop, anchor: range.anchor, head: range.head }
}

/**
 * Restore selection now and scroll once the editor can actually hold the
 * target — a just-mounted CM inside a dockview panel is measured (and re-laid
 * out by sidebar-width pinning) over several frames, and each re-measure can
 * clamp or reset `scrollTop`. So the scroll is re-asserted every frame until
 * it has stuck for several consecutive frames (or the window lapses). Never
 * focuses; focus is the Layout's business.
 */
// A newer apply supersedes an in-flight one (mount-time Reading Position, then
// a per-Visit snapshot delivered a tick later) — the older assert loop aborts.
const applyEpoch = new WeakMap<EditorView, number>()

export function applyEditorPosition(view: EditorView, position: ViewPosition): void {
    const { anchor, head } = clampSelection(position, view.state.doc.length)
    view.dispatch(placeSelection(anchor, head))

    const epoch = (applyEpoch.get(view) ?? 0) + 1
    applyEpoch.set(view, epoch)
    const STABLE_FRAMES = 5
    let attempts = 120 // ~2s at 60fps — dockview restore settles well within this
    let stable = 0
    const person = watchPerson(view)
    const assertScroll = () => {
        if (!view.dom.isConnected || person.acted()) return person.release() // unmounted mid-restore, or in use
        if (applyEpoch.get(view) !== epoch) return person.release() // superseded by a newer apply
        if (Math.abs(view.scrollDOM.scrollTop - position.scrollTop) > 1) {
            view.scrollDOM.scrollTop = position.scrollTop
            stable = 0
        } else {
            stable += 1
        }
        if (stable < STABLE_FRAMES && --attempts > 0) requestAnimationFrame(assertScroll)
        else person.release()
    }
    requestAnimationFrame(assertScroll)
}

/** What a person does to an editor that ends a restore or a reveal: the editor follows them from then on. */
const PERSON_ACTS = ['keydown', 'pointerdown', 'wheel', 'touchstart', 'paste', 'beforeinput'] as const

/**
 * Whether the person has acted on `view` since this call. The scroll restore and the reveal below
 * re-assert a position over the frames a new editor takes to lay out, which is right for an
 * editor nobody is using yet. Once the person types, pastes, clicks, touches or scrolls, the
 * editor follows them: asserting the old position after that scrolled a caret they had just
 * moved off the screen. Read by event, not by state, because a Filesystem document fills its
 * buffer after the mount, which is no one acting on it. `release` stops listening.
 */
function watchPerson(view: EditorView): { acted: () => boolean; release: () => void } {
    let acted = false
    const act = () => {
        acted = true
    }
    for (const type of PERSON_ACTS) view.dom.addEventListener(type, act, { capture: true, passive: true })
    return {
        acted: () => acted,
        release: () => {
            for (const type of PERSON_ACTS) view.dom.removeEventListener(type, act, { capture: true })
        },
    }
}

/**
 * Put the caret at `head` and scroll the caret INTO VIEW, rather than to a remembered offset.
 *
 * This is the [[Search]] landing path, and it is deliberately not {@link applyEditorPosition}:
 * that one asserts an absolute `scrollTop`, which is right for restoring a [[Reading Position]]
 * and wrong here. A search result knows a line, not a scroll offset, and asserting 0 would
 * scroll a match on line 500 clean off the screen.
 *
 * It still bumps the same epoch, so an `applyEditorPosition` assert loop already in flight
 * (a [[Layout]] activation restoring a position at the same moment) gives up rather than
 * dragging the view back off the result.
 *
 * `align` is where the caret's line lands: centred, for a result someone is looking for, or at
 * the top, for a task opened in a [[Kanban Board]]'s [[Task Detail]] with what is written under
 * it in view below (ADR 0113). `scrollTo` is the position put there when it is not the caret's:
 * the start of a line whose end the caret goes to, so a line that wraps shows from its first row.
 * `anchor` is the selection's other end, when there is one.
 */
export function revealEditorPosition(view: EditorView, head: number, align: RevealAlign = 'center', scrollTo = head, anchor = head): void {
    const clamp = (pos: number) => Math.max(0, Math.min(pos, view.state.doc.length))
    const clamped = clamp(head)
    const target = clamp(scrollTo)
    const epoch = (applyEpoch.get(view) ?? 0) + 1
    applyEpoch.set(view, epoch)
    // Note that CodeMirror scrolls the ANCESTORS of the editor too, walking up until it meets a
    // fixed or sticky box — and `y: 'center'` moves each one whether or not the caret was
    // already visible in it. That is the [[Layout]]'s to contain, not this call's: every box
    // between an editor and the fixed workspace clips instead of hiding, so none of them can be
    // scrolled at all. See GraphWorkspace's `.layout`.
    const scroll = () =>
        view.dispatch({
            // Where `align` says, never 'nearest': the caret is the answer to "where is my
            // result", and a result flush against the bottom edge reads as an accident.
            effects: EditorView.scrollIntoView(target, { y: align }),
        })
    // A caret placed to show the person what they asked for reveals its line (reveal-policy.ts).
    view.dispatch({ ...placeSelection(clamp(anchor), clamped), annotations: [Transaction.addToHistory.of(false), caretPlaced.of(true)] })
    scroll()

    // Re-asserted, for the same reason {@link applyEditorPosition} re-asserts its scrollTop: a
    // just-mounted CodeMirror inside a dockview panel is measured over several frames, and a
    // scroll requested against a not-yet-sized editor simply does nothing. Opening a Search
    // result for a CLOSED document hits this every time — the caret was right and the view
    // stayed at the top.
    //
    // Asserted on the target being visible rather than on a scroll offset, because the offset
    // that puts it in view is not knowable until the editor has been laid out.
    const STABLE_FRAMES = 3
    let attempts = 60 // ~1s at 60fps
    let stable = 0
    const person = watchPerson(view)
    const assertVisible = () => {
        if (!view.dom.isConnected || person.acted()) return person.release() // unmounted mid-reveal, or in use
        if (applyEpoch.get(view) !== epoch) return person.release() // superseded by a newer apply
        const caret = view.coordsAtPos(target)
        const box = view.scrollDOM.getBoundingClientRect()
        // `coordsAtPos` is null when the position is outside the rendered range, which itself
        // means it is not on screen.
        if (caret && caret.top >= box.top && caret.bottom <= box.bottom && (align === 'center' || atTop(caret.top, box.top))) {
            stable += 1
        } else {
            stable = 0
            scroll()
        }
        if (stable < STABLE_FRAMES && --attempts > 0) requestAnimationFrame(assertVisible)
        else person.release()
    }
    requestAnimationFrame(assertVisible)

    /**
     * The line is at the top, or as near it as the document scrolls: a line near the end of a
     * short document cannot reach it, and asking again would never settle.
     */
    function atTop(caretTop: number, boxTop: number): boolean {
        const scroller = view.scrollDOM
        const scrolledToEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
        return scrolledToEnd || caretTop - boxTop <= view.defaultLineHeight * 2
    }
}

/** Where a revealed line lands in the editor. */
export type RevealAlign = 'center' | 'start'
