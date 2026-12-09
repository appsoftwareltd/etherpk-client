/**
 * The parts of the Client the [[Task Editor]] (ADR 0170) is drawn with, reached through the
 * Extension API (ADR 0225): the dialog frame around its own fields (`context.dialogs.frame`), and
 * the document editor in a resizable box for its description, comments and additional context
 * (`context.embeddedEditors`). Before these it imported the Client's dialog shell, its part box and
 * the document editor itself through `#lib`, which a third-party extension cannot do.
 *
 * The Task Editor is drawn inside a View and by the "Open in task editor" Command, neither of which
 * is handed the context, so the parts are set here as the extension starts in a graph (register.ts),
 * as its assets and its date picker are (`task-editor-assets.ts`, `task-editor-dates.ts`).
 */
import type { ExtensionDialogs, ExtensionEmbeddedEditors, ExtensionLayout } from '@appsoftwareltd/etherpk-extension-api'

/** What the Task Editor draws with, and asks of the Client. */
export interface TaskEditorClient {
    frame: ExtensionDialogs['frame']
    editors: ExtensionEmbeddedEditors
    /** Whether an editor shows a document as a Draft, not created yet: what a task the editor cannot read is said to be. */
    isDraft: ExtensionLayout['isDraft']
}

let client: TaskEditorClient | null = null

/** Set as the extension starts in a graph: each graph it starts in sets its own. */
export function setTaskEditorClient(next: TaskEditorClient | null): void {
    client = next
}

/** The parts the Task Editor draws with. Throws when the extension has not started in a graph: nothing could draw it. */
export function taskEditorClient(): TaskEditorClient {
    if (!client) throw new Error('The Task Editor was opened before the Kanban extension started in this graph.')
    return client
}
