/**
 * The [[Task Editor]]'s choices and checks (ADR 0170), framework-free so they are tested in Node: the
 * priority chips and their colours, what a typed [[Free Tag]] must be, and when a new task counts
 * as untouched.
 */
import { priorityColour } from '#lib/document/task-priority-colour.js'
import { isFreeTagWord, type TaskPriority, type TaskStatus } from '#lib/document/task-tags.js'
import type { BlockPlace } from '#lib/document/journal-placement.js'
import type { TaskWriteOutcome } from '#lib/document/task-write.js'

/** The priority chips, None first and then the most pressing, each priority in its colour. */
export const PRIORITY_CHOICES: ReadonlyArray<{ priority: TaskPriority | null; label: string; colour: string | null }> = [
    { priority: null, label: 'None', colour: null },
    { priority: 1, label: 'P1', colour: priorityColour(1) },
    { priority: 2, label: 'P2', colour: priorityColour(2) },
    { priority: 3, label: 'P3', colour: priorityColour(3) },
]

/** The two dated task tags the editor sets, each a field of its own: `#D-YYYY-MM-DD` and `#S-YYYY-MM-DD`. */
export type DateField = 'due' | 'scheduled'

/** The date fields in the order they show, Due first, with the tag each one writes for its hint. */
export const DATE_FIELDS: ReadonlyArray<{ field: DateField; label: string; tag: string }> = [
    { field: 'due', label: 'Due', tag: '#D-' },
    { field: 'scheduled', label: 'Scheduled', tag: '#S-' },
]

/** A tag as typed, without the `#` a person may type first. */
export function readFreeTag(input: string): string {
    return input.trim().replace(/^#/, '')
}

/** Letters and digits, in words joined by single hyphens: a Free Tag's shape (ADR 0166). */
const TAG_SHAPE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/

/**
 * Why `tag` (read by {@link readFreeTag}) cannot be added to a task with `existing` Free Tags, or null
 * when it can. Said at the field, so the words say what to type instead.
 */
export function freeTagProblem(tag: string, existing: readonly string[]): string | null {
    if (tag === '') return 'Type a tag first.'
    if (!TAG_SHAPE.test(tag)) return 'A tag is letters and digits, with single hyphens between words: no spaces or other marks.'
    if (!/[A-Za-z]/.test(tag)) return 'A tag needs at least one letter.'
    if (!isFreeTagWord(tag)) return 'That is a task tag (a priority, state or date), which the lane, priority and date fields above set.'
    if (existing.some((written) => written.toLowerCase() === tag.toLowerCase())) return 'The task has that tag already.'
    return null
}

/** How many of the graph's tags the tag field offers at once. */
export const TAG_SUGGESTION_LIMIT = 8

/**
 * The graph's [[Free Tag]]s the Task Editor's tag field offers for what is typed: those that start
 * with it first, then those that hold it, each A to Z, lower-cased as the field writes a tag, and
 * none the task has. With nothing typed, every tag, A to Z.
 */
export function tagSuggestions(graphTags: readonly string[], typed: string, taken: readonly string[], limit = TAG_SUGGESTION_LIMIT): string[] {
    const query = readFreeTag(typed).toLowerCase()
    const has = new Set(taken.map((tag) => tag.toLowerCase()))
    const tags = [...new Set(graphTags.map((tag) => tag.toLowerCase()))].filter((tag) => !has.has(tag)).sort()
    const starting = tags.filter((tag) => tag.startsWith(query))
    const holding = tags.filter((tag) => !tag.startsWith(query) && tag.includes(query))
    return [...starting, ...holding].slice(0, limit)
}

/** The fields a new task is made from. */
export interface NewTaskFields {
    title: string
    status: TaskStatus
    priority: TaskPriority | null
    freeTags: readonly string[]
    /** `YYYY-MM-DD`, or null for none. */
    due: string | null
    /** `YYYY-MM-DD`, or null for none. */
    scheduled: string | null
}

/** The text a new task's description starts with: one empty bullet to type in. */
export const EMPTY_DESCRIPTION = '- '

/** What a new task's form started with: its fields, and its description as markdown. */
export interface NewTaskStart extends NewTaskFields {
    description: string
}

/**
 * Whether a new task has nothing in it to lose: nothing typed or chosen beyond what it started with
 * (the lane it was started in, and the words, tags and nested lines of the line `/Create a Task` was
 * typed on). Closing an untouched one asks nothing.
 */
export function isUntouched(fields: NewTaskFields, started: NewTaskStart, description: string): boolean {
    const blank = (text: string) => (text.trim() === EMPTY_DESCRIPTION.trim() ? '' : text.trim())
    const tags = (list: readonly string[]) => list.map((tag) => tag.toLowerCase()).join(' ')
    return (
        fields.title.trim() === started.title.trim() &&
        fields.status === started.status &&
        fields.priority === started.priority &&
        tags(fields.freeTags) === tags(started.freeTags) &&
        fields.due === started.due &&
        fields.scheduled === started.scheduled &&
        blank(description) === blank(started.description)
    )
}

/**
 * An existing task the Task Editor opens on: a card's, or the one a task's line in an editor or a
 * Tasks View row names. `line` is body-relative and `text` the line's label, as the index has them.
 */
export type TaskEditorEdit = { kind: 'edit'; document: string; line: number; text: string }

/** A [[Task Status]] the Task Editor's Status field offers, with the word it shows. */
export interface TaskStatusChoice {
    status: TaskStatus
    label: string
}

/**
 * The statuses a task can be given in the Task Editor, in the order a task moves through them: a
 * Kanban Board's Lanes are these, in this order. Archived is not offered: it is how a finished task
 * leaves the board and the lists (ADR 0167), done with the editor's Archive.
 */
export const TASK_STATUS_CHOICES: readonly TaskStatusChoice[] = [
    { status: 'open', label: 'Open' },
    { status: 'doing', label: 'Doing' },
    { status: 'waiting', label: 'Waiting' },
    { status: 'test', label: 'Test' },
    { status: 'done', label: 'Done' },
    { status: 'cancelled', label: 'Cancelled' },
]

/** What the Task Editor opens on: a new task in a lane, or an existing task. */
/**
 * A new task the Task Editor opens on. Where it is written: today's journal, under the Block linking
 * `concept` (a board's "+", the Tasks View's Create a Task); or in place of the Block it was made
 * from (`/Create a Task`, `at`), whose words, Free Tags and nested Blocks the form starts with.
 */
export interface TaskEditorNew {
    kind: 'new'
    status: TaskStatus
    /** The concept the form starts with, which the person may change. Null for none. */
    concept?: string | null
    title?: string
    freeTags?: readonly string[]
    /** The description the form starts with, as markdown at the left margin. */
    description?: string
    /** The Block the task is made from, written over on Create. */
    at?: BlockPlace
}

export type TaskEditorStart = TaskEditorNew | TaskEditorEdit

/** Where a new task was written, and the concept it was put under in today's journal (null in place, or for none). */
export interface CreatedTask {
    where: 'in-place' | 'journal'
    document: string
    /** The task's line in the body (0-based). */
    line: number
    /** The task's line as written, at the left margin. */
    text: string
    concept: string | null
}

/** Said when `/Create a Task` found its line changed on Create, and wrote the task to today's journal. */
export const LINE_CHANGED = "The line changed while you were writing, so the task is in today's journal."

/** Said when a task is created in a Protected Document, whose tasks no list shows. */
export const PROTECTED_TASK = "Task created. Tasks in Protected Documents aren't listed in the Tasks View."

/** A task archived from the Task Editor, which the board offers to undo as it does its own moves. */
export interface ArchivedTask {
    document: string
    label: string
    status: TaskStatus
    priority: TaskPriority | null
    outcome: Extract<TaskWriteOutcome, { ok: true }>
}

/**
 * What the Task Editor says in place of the task's fields when it cannot read the task: its document
 * is missing (renamed or deleted, or a [[Draft]] an editor shows, which `draft` says, from
 * `context.layout.isDraft`), or the task is no longer on the line it was read from. The missing
 * document's words are the Client's for every part of a document that cannot be opened
 * (`part-unopenable.ts`), which an extension cannot import, so both tests pin the same words.
 */
export function taskLoadError(reason: 'missing' | 'stale', document: string, where: { onBoard: boolean; draft: boolean }): string {
    if (reason === 'missing') {
        return where.draft
            ? `"${document}" is a draft that has not been created yet, so the task cannot be opened here. Type in "${document}" to create the document, then try again.`
            : `"${document}" was renamed, deleted or only exists as a draft, so the task cannot be opened here.`
    }
    return where.onBoard
        ? 'This task is not where the board read it: its words were edited or it was deleted. Close this and open it again from the board.'
        : 'This task is not where it was read: its words were edited or it was deleted. Close this and open it again.'
}
