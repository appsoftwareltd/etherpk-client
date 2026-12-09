/**
 * The [[Task Editor]] opened outside a board (ADR 0170, ADR 0229): on the task a menu was raised on
 * (a task's line in an editor, a Tasks View row: "Open in task editor"), or on a new task (the Tasks
 * View's Create a Task, `/Create a Task`). It is the same dialog a card opens, drawn on the page's body
 * rather than in a board, with "Task in <document>" as its title, and what Archive and Delete did said
 * in the Client's notices with Undo (`task-editor-notices.ts`), since there is no board line to say it.
 *
 * One at a time: opening another closes the first. Closing hands the keyboard back to what had it
 * when the dialog opened (the dialog's own rule). The workspace closes an open one as the graph closes.
 */
import { mount, unmount } from 'svelte'

import { workspaceService } from '#lib/workspace/workspace-services.js'

import TaskEditor from './TaskEditor.svelte'
import { taskEditorHost } from './task-editor-host'
import type { ViewVisibility } from '@appsoftwareltd/etherpk-extension-api'

import type { ArchivedTask, CreatedTask, TaskEditorStart } from './task-editor-model'
import { taskEditorNotices } from './task-editor-notices'
import type { RemovedTask } from './task-editor-writes'

/** A board's own Task Editor: its concept, its panel, and the board told what Archive, Delete and closing did, for its Undo. */
export interface BoardEditor {
    concept: string | null
    panelId?: string
    visibility?: ViewVisibility
    onclose(): void
    onarchived(archived: ArchivedTask): void
    ondeleted(removed: RemovedTask, label: string): void
}

export interface TaskEditorOpener {
    /** Open the editor on `start`; `oncreated` hears where a new task was written, and `board` makes it a board's. */
    open(start: TaskEditorStart, options?: { oncreated?: (created: CreatedTask) => void; board?: BoardEditor }): void
    close(): void
}

export function createTaskEditorOpener(): TaskEditorOpener {
    const notices = taskEditorNotices({ notify: (text, options) => taskEditorHost().notify(text, options), store: () => workspaceService('store') ?? null })
    /** Closes the one open now, or null when none is. */
    let closeOpen: (() => void) | null = null

    return {
        open(start, options = {}) {
            closeOpen?.()
            const host = document.createElement('div')
            document.body.appendChild(host)
            const board = options.board
            const close = () => {
                if (closeOpen !== close) return
                closeOpen = null
                void unmount(instance)
                host.remove()
                board?.onclose()
            }
            const instance = mount(TaskEditor, {
                target: host,
                props: board
                    ? { concept: board.concept, onBoard: true, start, panelId: board.panelId, visibility: board.visibility, onclose: close, onarchived: board.onarchived, ondeleted: board.ondeleted, oncreated: options.oncreated }
                    : { concept: null, onBoard: false, start, onclose: close, onarchived: notices.archived, ondeleted: notices.deleted, oncreated: options.oncreated },
            })
            closeOpen = close
        },
        close() {
            closeOpen?.()
        },
    }
}

/** The one Task Editor opened outside a board: by a menu, the Tasks View or `/Create a Task`. */
export const taskEditorDialog: TaskEditorOpener = createTaskEditorOpener()
