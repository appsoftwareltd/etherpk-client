/**
 * The **annotation action** Contribution Point: a button an extension adds beside Copy to journal
 * wherever a reader offers it for one annotation, such as Flashcards' "Create a Flashcard". The PDF
 * reader draws it on each row of its Annotations list (`PdfSidePanel.svelte`), the EBook reader on a
 * highlight's buttons over the page and on its row in the Highlights list (`EbookReaderView.svelte`,
 * `EbookSidePanel.svelte`). An action that asks (`forPage`) is also on each reader's toolbar, for
 * the page in view with nothing selected (`annotationActionsForPage`). Each reader reads the list again whenever an action is added or taken
 * back (`ContributionRegistry.subscribe`), so an extension switched off takes its buttons with it.
 *
 * Pressing one asks the action for its bullets (`annotationActionText`), and the reader writes them
 * with the writer Copy to journal uses (`appendToJournal` in `document/pdf/journal-write.ts`), then
 * shows the action's notice as Copy to journal shows its own (`runAnnotationAction`).
 *
 * Extensions add actions through their context (`annotations.registerAction`, Proposed), which puts
 * the id under the extension's own and takes the action back when the extension stops.
 */
import type { AnnotationLines, AnnotationSnapshot } from '@appsoftwareltd/etherpk-extension-api'

import { fencedBlocks } from '#lib/document/fenced-code.js'

import type { ContributionRegistry } from './contribution-registry'

/** The point kind under which annotation actions are registered. */
export const ANNOTATION_ACTION_KIND = 'annotation-action'

/** One annotation action, as a reader draws and runs it. */
export interface ClientAnnotationAction {
    /** Stable, namespaced id, under the extension's id. */
    id: string
    /** The button's words, its tooltip and its accessible name. */
    title: string
    /** Its icon's name in the icon table: the extension's own under its id, or the Client's. */
    icon: string
    /** The extension's name, which a failure's notice gives. */
    extensionName: string
    /** Whether a reader also draws its button on the toolbar, for the page in view with nothing selected. */
    forPage: boolean
    /** Whether its button shows for an annotation. */
    appliesTo(annotation: AnnotationSnapshot): boolean
    /**
     * The blocks to write for the annotation, each without its "- ", two spaces a level deeper, its
     * later lines (after a line feed) its Continuation Lines, or null for none. A promise when the
     * action asks the person something first.
     */
    lines(annotation: AnnotationSnapshot): AnnotationLines | null | Promise<AnnotationLines | null>
    /** The notice once the bullets are written, given the lines `lines` answered. */
    done(annotation: AnnotationSnapshot, lines: readonly string[]): string
}

/** Add an action; returns its removal. */
export function registerAnnotationAction(registry: ContributionRegistry, action: ClientAnnotationAction): () => void {
    return registry.register(ANNOTATION_ACTION_KIND, action.id, action)
}

/** Every action, in the order they were registered. */
export function listAnnotationActions(registry: ContributionRegistry): ClientAnnotationAction[] {
    return registry.list(ANNOTATION_ACTION_KIND).map((entry) => entry.value as ClientAnnotationAction)
}

/**
 * What an action writes for the blocks it answered: each block's first line as a bullet, `- line`,
 * in order, a block that starts with two spaces a level nested under the one before it, and the
 * lines after its first (after a line feed) as its Continuation Lines, or null when it answered null
 * or no blocks. Throws on an answer that is not a list of strings, on a carriage return, on a
 * Continuation Line that would read as a list item outside a code block (it would start a block of
 * its own), or on a bullet nested deeper than the one before it allows, which the editor would read
 * as a Continuation Line.
 */
export function annotationActionText(action: Pick<ClientAnnotationAction, 'id'>, lines: unknown): string | null {
    if (lines === null) return null
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) {
        throw new Error(`Annotation action "${action.id}" answered something other than a list of lines, or null.`)
    }
    if (lines.some((line) => line.includes('\r'))) {
        throw new Error(`Annotation action "${action.id}" answered a block holding a carriage return. End each line with a line feed alone.`)
    }
    let depth = -1
    const bullets = lines.map((block) => {
        const [first, ...rest] = block.split('\n')
        const indent = /^ */.exec(first)![0].length
        const level = Math.floor(indent / 2)
        if (indent % 2 !== 0 || level > depth + 1) throw new Error(`Annotation action "${action.id}" nested the block "${first.trim()}" deeper than the block before it allows.`)
        depth = level
        const at = '  '.repeat(level)
        return [`${at}- ${first.slice(indent)}`, ...continuationLines(action, first.slice(indent), rest, `${at}  `)].map((line) => `${line}\n`).join('')
    })
    return bullets.length === 0 ? null : bullets.join('')
}

/**
 * An action's answer as its blocks and the concept to write them under: a list of blocks is written at
 * the end of the entry (no concept). Throws on a concept that is not words or null.
 */
export function annotationAnswer(action: Pick<ClientAnnotationAction, 'id'>, answer: unknown): { blocks: unknown; concept: string | null } {
    if (answer === null || Array.isArray(answer) || typeof answer !== 'object') return { blocks: answer, concept: null }
    const { blocks, concept } = answer as { blocks?: unknown; concept?: unknown }
    if (concept !== null && concept !== undefined && (typeof concept !== 'string' || concept.trim() === '')) {
        throw new Error(`Annotation action "${action.id}" answered a concept that is not a name.`)
    }
    return { blocks, concept: typeof concept === 'string' ? concept.trim() : null }
}

/** A line that starts a list item, which as a Continuation Line would start a block of its own instead. */
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/

/**
 * A block's lines after its first, as its [[Continuation Line]]s: each at the block's content
 * column, `inner`, a blank one holding that indentation alone, so the block stays one branch (a bare
 * blank line ends every branch around it). A line of a code block in the block keeps its own
 * indentation after that, and may be anything. Any other line that would read as a list item is
 * refused: it would start a block of its own, which is the next line of the answer's job.
 */
function continuationLines(action: Pick<ClientAnnotationAction, 'id'>, first: string, rest: readonly string[], inner: string): string[] {
    const code = new Set<number>()
    for (const block of fencedBlocks([first, ...rest])) for (let i = block.start + 1; i < block.end; i++) code.add(i - 1)
    return rest.map((line, i) => {
        if (!code.has(i) && LIST_ITEM.test(line)) {
            throw new Error(`Annotation action "${action.id}" answered a block whose line "${line.trim()}" would start a block of its own. Give each block its own line.`)
        }
        return line === '' ? inner : `${inner}${line}`
    })
}

/** What pressing an action came to, for the reader to say. */
export type AnnotationActionOutcome =
    /** The bullets are written: the reader shows the action's own notice, with a way to the entry. */
    | { kind: 'written'; notice: string }
    /** The action declined, and says why itself, if it says anything. */
    | { kind: 'nothing' }
    /** Nothing was written: the reader shows `notice`. The detail is in the console already. */
    | { kind: 'failed'; notice: string }

/**
 * Press an action on an annotation: ask it for its bullets, waiting while it asks the person
 * something, and hand them to `write`, the reader's Copy to journal writer for today's entry. Never
 * throws. A failure is told twice: its detail, the error and its stack, to the console, and a plain
 * sentence for the person to the reader, which says whose it was, the extension's or the journal's.
 * Once the bullets are written the outcome is `written`, whatever the action's notice then does.
 */
export async function runAnnotationAction(
    action: ClientAnnotationAction,
    annotation: AnnotationSnapshot,
    write: (text: string, concept: string | null) => Promise<unknown>,
): Promise<AnnotationActionOutcome> {
    let text: string | null
    let lines: string[] = []
    let concept: string | null = null
    try {
        const answer = annotationAnswer(action, await action.lines(annotation))
        text = annotationActionText(action, answer.blocks)
        if (text !== null) lines = answer.blocks as string[]
        concept = answer.concept
    } catch (error) {
        console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" failed`, error)
        return { kind: 'failed', notice: `${action.extensionName} could not finish “${action.title}”. Nothing was added to today's journal.` }
    }
    if (text === null) return { kind: 'nothing' }
    try {
        await write(text, concept)
    } catch (error) {
        console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" could not write to today's journal`, error)
        return { kind: 'failed', notice: `“${action.title}” could not write to today's journal. Try again.` }
    }
    return { kind: 'written', notice: noticeOf(action, annotation, lines) }
}

/** What the reader says once an action's bullets are written, when the action cannot say so itself. */
const WRITTEN_NOTICE = "Added to today's journal."

/**
 * The action's notice for bullets that are already written. An action that throws here, or answers
 * something other than words, has still written them, so the person is told they were added, in
 * plain words, and the console has the fault with the extension's name.
 */
function noticeOf(action: ClientAnnotationAction, annotation: AnnotationSnapshot, lines: readonly string[]): string {
    try {
        const notice: unknown = action.done(annotation, lines)
        if (typeof notice === 'string' && notice.trim() !== '') return notice
        throw new TypeError(`Annotation action "${action.id}" answered a notice that is not words.`)
    } catch (error) {
        console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" wrote its blocks and could not give its notice`, error)
        return WRITTEN_NOTICE
    }
}

/** The actions whose buttons show for an annotation: those that apply to it, in order. An action that throws is left out, and the console says why. */
export function annotationActionsFor(actions: readonly ClientAnnotationAction[], annotation: AnnotationSnapshot): ClientAnnotationAction[] {
    return actions.filter((action) => {
        try {
            return action.appliesTo(annotation)
        } catch (error) {
            console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" could not say whether it applies`, error)
            return false
        }
    })
}

/**
 * The actions a reader draws on its toolbar for the page in view: those that asked to be there
 * (`forPage`) and apply to the page, in order. `page` is the page as an action is told of it, with
 * no words and no note. Nothing is highlighted for one.
 */
export function annotationActionsForPage(actions: readonly ClientAnnotationAction[], page: AnnotationSnapshot): ClientAnnotationAction[] {
    return annotationActionsFor(
        actions.filter((action) => action.forPage),
        page,
    )
}
