/**
 * The Commands and rows that open the [[Task Editor]] outside a board (ADR 0229), whether or not the
 * Kanban Board is on:
 *
 * - **Open in task editor**, the first row of the menu of any task: a task's line in an editor, a
 *   Tasks View row.
 * - **Create a Task** (`task.create`), the Tasks View's button: a new task for today's journal,
 *   its concept and Free Tags preset from the View's filters.
 * - **`/Create a Task`** (`task.createAtCaret`): a new task made from the Block at the caret, its
 *   words the title, its Free Tags chosen, the Blocks under it the description, written in place of
 *   that Block on Create (`caret-block.ts`). Not offered on a heading, a task or fenced code, nor
 *   where the body takes no edit.
 */
import { getActiveEditorView } from '#lib/document/active-editor.js'
import { menuTargetTask } from '#lib/document/commands/agent-instruction-commands.js'
import { freeTagsIn, withoutFreeTags } from '#lib/document/task-tags.js'
import { blockAtEditorCaret } from '#lib/document/view/caret-block-at.js'
import type { CommandRegistry } from '#lib/surface/command-registry.js'
import { registerCommandMenuItem } from '#lib/surface/command-menu.js'
import { registerContextMenuItem, type ContextMenuTarget } from '#lib/surface/context-menu.js'
import type { ContributionRegistry } from '#lib/surface/contribution-registry.js'

import { workspaceService } from '#lib/workspace/workspace-services.js'

import type { BoardEditor, TaskEditorOpener } from './open-task-editor'
import { type RemovedTask, restoreTask } from './task-editor-writes'
import type { CreatedTask, TaskEditorNew, TaskEditorStart } from './task-editor-model'

export const TASK_OPEN_IN_EDITOR = 'task.openInEditor'
export const TASK_CREATE = 'task.create'
export const TASK_CREATE_AT_CARET = 'task.createAtCaret'
/**
 * A Kanban Board's Task Editor (ADR 0229): a card's task, or a new task from a lane's "+", drawn by
 * the Client for the board, which hears what Archive and Delete did for its Undo. Run by the Kanban
 * Board through the Client's Commands, with a {@link BoardTaskEditorRequest}.
 */
export const TASK_OPEN_FOR_BOARD = 'task.openForBoard'
/** Put back a task a board's Task Editor deleted (its Undo), given what `ondeleted` was told. Answers the outcome. */
export const TASK_RESTORE_DELETED = 'task.restoreDeleted'

/** What a board asks for: where the editor opens, and the board's side of it. */
export interface BoardTaskEditorRequest extends BoardEditor {
    start: TaskEditorStart
}

/** What `task.create` is run with: the concept and Free Tags the new task starts with, and who hears where it went. */
export interface NewTaskRequest {
    concept?: string | null
    freeTags?: readonly string[]
    oncreated?: (created: CreatedTask) => void
}

/** The new task's start, read from the Block at the active editor's caret, or null where none can be made. */
export function taskFromCaret(): TaskEditorNew | null {
    const view = getActiveEditorView()
    const place = view ? blockAtEditorCaret(view, { inProtected: true }) : null
    if (!place) return null
    const words = place.block.words.replace(/\n/g, ' ')
    return {
        kind: 'new',
        status: 'open',
        title: withoutFreeTags(words).replace(/\s+/g, ' ').trim(),
        freeTags: freeTagsIn(words),
        description: place.block.nested === '' ? undefined : place.block.nested,
        at: place,
    }
}

export function registerTaskEditorCommands(commands: CommandRegistry, contributions: ContributionRegistry, opener: TaskEditorOpener): () => void {
    const disposers = [
        commands.register(TASK_OPEN_IN_EDITOR, (arg) => {
            const task = menuTargetTask(arg as ContextMenuTarget)
            if (task) opener.open({ kind: 'edit', document: task.document, line: task.line, text: task.label })
        }),
        // First on any task's menu, ahead of the Client's other task rows (Copy agent instruction from 85).
        registerContextMenuItem(contributions, {
            id: TASK_OPEN_IN_EDITOR,
            label: 'Open in task editor',
            icon: 'task',
            command: TASK_OPEN_IN_EDITOR,
            order: 0,
            when: (target) => menuTargetTask(target) !== null,
        }),
        commands.register(TASK_CREATE, (arg) => {
            const request = (arg ?? {}) as NewTaskRequest
            opener.open({ kind: 'new', status: 'open', concept: request.concept ?? null, freeTags: request.freeTags ?? [] }, { oncreated: request.oncreated })
        }),
        commands.register(TASK_OPEN_FOR_BOARD, (arg) => {
            const request = arg as BoardTaskEditorRequest | undefined
            if (!request?.start) return
            const { start, ...board } = request
            opener.open(start, { board })
        }),
        commands.register(TASK_RESTORE_DELETED, async (arg) => {
            const store = workspaceService('store')
            if (!store) return { ok: false, reason: 'missing' }
            return restoreTask(store, arg as RemovedTask)
        }),
        commands.register(TASK_CREATE_AT_CARET, () => {
            const start = taskFromCaret()
            if (start) opener.open(start)
        }),
        registerCommandMenuItem(contributions, {
            id: TASK_CREATE_AT_CARET,
            title: 'Create a Task',
            detail: 'From this line, in the Task Editor',
            icon: 'task',
            group: 'Insert',
            order: 140,
            keywords: ['task', 'todo', 'create', 'new', 'checkbox'],
            when: (ctx) => ctx.bodyWritable && (ctx.blockAtCaret === 'words' || ctx.blockAtCaret === 'empty'),
            command: TASK_CREATE_AT_CARET,
        }),
    ]
    return () => {
        for (const dispose of disposers) dispose()
    }
}
