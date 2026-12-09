/**
 * A document held in memory, written in by the Client's editor before anything of it is in a
 * graph: each `blocks` field of an extension's form (`extensions/FormDialog.svelte`, ADR 0224),
 * such as Create a Flashcard's Question and Answer. The editor on it works as on any document, files
 * pasted or dropped into it uploaded to the graph's files included, and the form answers its text.
 * Like a store's document, it tells its listeners of each change but the one the editor that made
 * it names. The Kanban extension's new task's description is held here too, through
 * `context.embeddedEditors` (ADR 0225).
 */
import type { ChangeOrigin, DocumentListener, EditorDocument, TextChange } from './types'

export function createHeldDocument(id: string, text: string): EditorDocument {
    let buffer = text
    const listeners = new Set<DocumentListener>()
    return {
        id,
        getText: () => buffer,
        applyChange(change: TextChange, _origin?: ChangeOrigin, editor?: DocumentListener) {
            buffer = buffer.slice(0, change.from) + change.insert + buffer.slice(change.to)
            for (const listener of [...listeners]) if (listener !== editor) listener(buffer)
        },
        subscribe(listener: DocumentListener) {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
    }
}
