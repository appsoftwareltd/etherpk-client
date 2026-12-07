/**
 * The **annotation action** Contribution Point: a button an extension adds beside Copy to journal
 * wherever a reader offers it for one annotation, such as Flashcards' "Make a Flashcard". The PDF
 * reader draws it on each row of its Annotations list (`PdfSidePanel.svelte`), the EBook reader on a
 * highlight's buttons over the page and on its row in the Highlights list (`EbookReaderView.svelte`,
 * `EbookSidePanel.svelte`). Each reader reads the list again whenever an action is added or taken
 * back (`ContributionRegistry.subscribe`), so an extension switched off takes its buttons with it.
 *
 * Pressing one asks the action for its bullets (`annotationActionText`), and the reader writes them
 * with the writer Copy to journal uses (`appendToJournal` in `document/pdf/journal-write.ts`), then
 * shows the action's notice as Copy to journal shows its own (`runAnnotationAction`).
 *
 * Extensions add actions through their context (`annotations.registerAction`, Proposed), which puts
 * the id under the extension's own and takes the action back when the extension stops.
 */
import type { AnnotationSnapshot } from '@appsoftwareltd/etherpk-extension-api'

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
    /** Whether its button shows for an annotation. */
    appliesTo(annotation: AnnotationSnapshot): boolean
    /**
     * The bullets to write for the annotation, each one line without its "- ", two spaces a level
     * deeper, or null for none. A promise when the action asks the person something first.
     */
    lines(annotation: AnnotationSnapshot): string[] | null | Promise<string[] | null>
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
 * What an action writes for the lines it answered: each line as a bullet, `- line`, in order, a line
 * that starts with two spaces a level nested under the one before it, or null when it answered null
 * or no lines. Throws on an answer that is not a list of one-line strings (a line break would end
 * the bullet and leave the rest as a stray line of the entry), or on a bullet nested deeper than the
 * one before it allows, which the editor would read as a Continuation Line.
 */
export function annotationActionText(action: Pick<ClientAnnotationAction, 'id'>, lines: unknown): string | null {
    if (lines === null) return null
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) {
        throw new Error(`Annotation action "${action.id}" answered something other than a list of lines, or null.`)
    }
    if (lines.some((line) => /[\r\n]/.test(line))) {
        throw new Error(`Annotation action "${action.id}" answered a line holding a line break. Each bullet is one line.`)
    }
    let depth = -1
    const bullets = lines.map((line) => {
        const indent = /^ */.exec(line)![0].length
        const level = Math.floor(indent / 2)
        if (indent % 2 !== 0 || level > depth + 1) throw new Error(`Annotation action "${action.id}" nested the bullet "${line.trim()}" deeper than the bullet before it allows.`)
        depth = level
        return `${'  '.repeat(level)}- ${line.slice(indent)}\n`
    })
    return bullets.length === 0 ? null : bullets.join('')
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
    write: (text: string) => Promise<unknown>,
): Promise<AnnotationActionOutcome> {
    let text: string | null
    let lines: string[] = []
    try {
        const answer: unknown = await action.lines(annotation)
        text = annotationActionText(action, answer)
        if (text !== null) lines = answer as string[]
    } catch (error) {
        console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" failed`, error)
        return { kind: 'failed', notice: `${action.extensionName} could not finish “${action.title}”. Nothing was added to today's journal.` }
    }
    if (text === null) return { kind: 'nothing' }
    try {
        await write(text)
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
        console.error(`[annotation-actions] ${action.extensionName}: "${action.id}" wrote its bullets and could not give its notice`, error)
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
