import type { Transaction } from '@codemirror/state'

import { afterHistoryStep } from '../code-carets'
import type { HeadlessEditor } from './editor-state-fixture'

/**
 * Undo or redo on a headless editor, then what the editor's listener does after a history step
 * (code-carets.ts, `afterHistoryStep`): a headless editor has no view to run the listener. Returns
 * whether there was a step to take.
 */
export function historyStep(editor: HeadlessEditor, key: 'Mod-z' | 'Mod-y'): boolean {
    let step: Transaction | null = null
    const dispatch = editor.dispatch
    editor.dispatch = (tr) => {
        step = tr
        dispatch(tr)
    }
    let ran: boolean
    try {
        ran = editor.key(key)
    } finally {
        editor.dispatch = dispatch
    }
    const after = step && afterHistoryStep(editor.state, step)
    if (after) editor.dispatch(editor.state.update(after))
    return ran
}
