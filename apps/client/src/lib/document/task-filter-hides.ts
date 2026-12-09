/**
 * Which of the [[Tasks View]]'s filters would hide a task just created from it (ADR 0229): the new
 * task goes in today's journal under the View's concept with the View's Free Tags, but its status,
 * priority, due date or words may still fall outside the other filters, and a task that vanishes as
 * it is created reads as one that was lost. The View says which filter hides it instead.
 *
 * Pure: the task's line as written and the filters, read as the index reads them.
 */
import { matchesTaskTextFilter, parseTaskTextFilter } from './index-derive'
import { inDueWindow } from './task-due-window'
import type { TaskFilterState } from './task-filter-store'
import { parseTaskLine, taskStatus } from './task-tags'

export type HidingFilter = 'status' | 'priority' | 'date' | 'text'

/** The first filter that hides the task on `line` (its line as written, at any indentation), or null when the View lists it. */
export function filterHidingTask(filter: Pick<TaskFilterState, 'statuses' | 'priorities' | 'due' | 'textFilter'>, line: string, today: string): HidingFilter | null {
    const task = parseTaskLine(line.trimStart())
    if (!task) return null
    if (!filter.statuses.includes(taskStatus(task.done, task))) return 'status'
    if (filter.priorities.length > 0 && !filter.priorities.includes(task.priority)) return 'priority'
    if (!inDueWindow(task.due, filter.due, today)) return 'date'
    const text = parseTaskTextFilter(filter.textFilter)
    if (text !== null && !matchesTaskTextFilter(text, line.trimStart().replace(/^- \[[ xX]\]\s*/, ''))) return 'text'
    return null
}

/** What the notice says of the filter that hides a new task. */
export function hiddenTaskNotice(hiding: HidingFilter): string {
    const which = { status: 'The status filter', priority: 'The priority filter', date: 'The date filter', text: 'The text filter' }[hiding]
    return `Task created in today's journal. ${which} hides it.`
}
