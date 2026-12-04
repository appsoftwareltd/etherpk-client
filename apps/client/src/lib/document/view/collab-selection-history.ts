/**
 * The selection a collaborative undo or redo gives back, as Notepad++ gives it back
 * (`SCI_SETUNDOSELECTIONHISTORY`, which it turns on): undo the selection that stood before the
 * step, redo the one that stood after it. Every caret comes back, and the rectangle of a column
 * selection with its places past the ends of lines (Editor Content Rules → Several carets).
 *
 * A synced graph's editor undoes with a Y.UndoManager through y-codemirror.next, which keeps the
 * main range of the selection before a step and gives back that range alone. This keeps the rest
 * with each step of the same manager, in the step's `meta`, and gives it back after
 * y-codemirror.next has given back its range. CodeMirror's own history keeps the editor's
 * selection itself, and the column selection through code-carets.ts (`columnHistory`).
 *
 * The ranges are kept as Yjs positions, which follow the text through every change made since,
 * another member's included, and through the step being undone. The column selection holds no
 * place in the document and stands again only where the block's code is the code it was counted in.
 */

import { EditorSelection, type EditorState, type Extension, Transaction } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import { type YRange, ySyncFacet } from 'y-codemirror.next'
import type * as Y from 'yjs'

import { type SavedColumns, savedColumnsOf, selectionAfterHistory } from './code-carets'

/** The selections kept with one step: the one before it, and the one it left. */
interface StepSelections<T> {
    before: T
    after: T | null
}

/** The key the selections are kept under in a step's `meta`. */
const KEPT = Symbol('the selections of a step')

/** What {@link keepStepSelections} needs told: the selection the editor settled on after each update. */
export interface SelectionKeeper<T> {
    settled(selection: T): void
    destroy(): void
}

/**
 * Keep with each step of `undoManager` over `text` the selection before it and the one after it,
 * and hand the right one to `restore` when a step is undone or redone. `initial` is the selection
 * when the editor opens. The editor calls `settled` after every update, from a place where the
 * Y.Text already holds the update's changes, so the selection it gives is the one a step made next
 * starts from.
 *
 * - A step a person's edit starts keeps the selection that stood before it, and the one the
 *   editor settled on after it, updated while later edits join the same step.
 * - The step an undo puts on the redo stack, or a redo on the undo stack, keeps the two the other
 *   way round: what the undo gave back is where a redo of it starts from.
 */
export function keepStepSelections<T>(undoManager: Y.UndoManager, text: Y.Text, initial: T, restore: (selection: T) => void): SelectionKeeper<T> {
    let last = initial
    /** The step the last edit started or joined, whose selection after it the next settle gives. */
    let open: Y.UndoManager['undoStack'][number] | null = null
    const kept = (item: { meta: Map<unknown, unknown> }) => item.meta.get(KEPT) as StepSelections<T> | undefined
    const added = ({ stackItem, changedParentTypes }: { stackItem: { meta: Map<unknown, unknown> }; changedParentTypes: Map<unknown, unknown> }) => {
        if (!changedParentTypes.has(text)) return
        // Undoing or redoing: the step taken is the one being popped.
        const popped = undoManager.currStackItem
        if (popped) {
            const was = kept(popped)
            if (was?.after) stackItem.meta.set(KEPT, { before: was.after, after: was.before } satisfies StepSelections<T>)
            return
        }
        stackItem.meta.set(KEPT, { before: last, after: null } satisfies StepSelections<T>)
        open = stackItem as typeof open
    }
    const updated = ({ stackItem, changedParentTypes }: { stackItem: { meta: Map<unknown, unknown> }; changedParentTypes: Map<unknown, unknown> }) => {
        if (changedParentTypes.has(text) && !undoManager.currStackItem) open = stackItem as typeof open
    }
    const popped = ({ stackItem }: { stackItem: { meta: Map<unknown, unknown> } }) => {
        const was = kept(stackItem)
        if (was) restore(was.before)
    }
    undoManager.on('stack-item-added', added)
    undoManager.on('stack-item-updated', updated)
    undoManager.on('stack-item-popped', popped)
    return {
        settled(selection) {
            last = selection
            const step = open && kept(open)
            if (step) step.after = selection
            open = null
        },
        destroy() {
            undoManager.off('stack-item-added', added)
            undoManager.off('stack-item-updated', updated)
            undoManager.off('stack-item-popped', popped)
        },
    }
}

/** The editor's selection as a step keeps it: each range by Yjs positions, and the column selection. */
interface KeptSelection {
    ranges: YRange[]
    main: number
    columns: SavedColumns | null
}

/**
 * The editor's part: the selection kept after every update, and given back after an undo or a
 * redo. Install it after yCollab, for two reasons: its update then runs once the sync has put an
 * edit into the Y.Text, and its listener on a step's undo runs after y-codemirror.next's, so the
 * whole selection it gives back is the one that stands.
 */
export function collabSelectionHistory(undoManager: Y.UndoManager): Extension {
    return ViewPlugin.define((view) => {
        const sync = view.state.facet(ySyncFacet)
        const keep = (state: EditorState): KeptSelection => ({
            ranges: state.selection.ranges.map((range) => sync.toYRange(range)),
            main: state.selection.mainIndex,
            columns: savedColumnsOf(state),
        })
        const keeper = keepStepSelections<KeptSelection>(undoManager, sync.ytext, keep(view.state), (kept) => {
            let selection: EditorSelection
            try {
                selection = EditorSelection.create(
                    kept.ranges.map((range) => sync.fromYRange(range)),
                    kept.main,
                )
            } catch (error) {
                // Thrown out of the undo it would leave the manager mid-step, and every later undo
                // would change nothing. The main range y-codemirror.next gave back stands.
                console.error('[collab-selection-history] a kept range has no place in the text now', error)
                return
            }
            // Null: the selection as it stands is the one to give back.
            const after = selectionAfterHistory(view.state, { selection, columns: kept.columns ? [kept.columns] : [] })
            // Not a move of the person's: the tidy of a line left behind does not run on it (leave-tidy.ts).
            if (after) view.dispatch({ ...after, userEvent: 'select', scrollIntoView: true, annotations: Transaction.addToHistory.of(false) })
        })
        return {
            update(update) {
                if (update.transactions.length) keeper.settled(keep(update.state))
            },
            destroy() {
                keeper.destroy()
            },
        }
    })
}
