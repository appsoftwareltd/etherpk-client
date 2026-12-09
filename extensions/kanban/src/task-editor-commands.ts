/**
 * The Client's Commands that draw a board's [[Task Editor]] (ADR 0229). The Task Editor is the
 * Client's own; the board asks for it through the Client's Commands, as it asks for Copy agent
 * instruction, rather than importing it. Their ids are the Client's (`task-editor-commands.ts` in
 * the Client), and the board's browser specs open a card and a lane's "+" through them.
 */

/** Open the Task Editor for this board: `{ start, concept, panelId, visibility, onclose, onarchived, ondeleted }`. */
export const TASK_OPEN_FOR_BOARD = 'task.openForBoard'
/** Put back a task the board's Task Editor deleted, given what `ondeleted` was told. Answers `{ ok }` or `{ ok: false, reason }`. */
export const TASK_RESTORE_DELETED = 'task.restoreDeleted'
