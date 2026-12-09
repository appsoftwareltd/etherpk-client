/**
 * Create a Flashcard outside a reader (ADR 0229): from the side bar, for today's journal under the
 * concept the side bar shows, which the form's Concept field may change; and from `/Create a
 * Flashcard`, from the line the caret is on, whose words are the Question and whose nested Blocks are
 * the Answer, written in its place. And the concept a reader remembers for each file it was last
 * used with, so a reading session that creates several Flashcards chooses it once.
 *
 * Framework-free, through the context's parts it is handed, so it is tested in Node.
 */
import type { AnnotationLines, AnnotationSnapshot, CaretBlock, ExtensionContext, FormOptions, ReplacedBlock } from '@appsoftwareltd/etherpk-extension-api'

import { askForFlashcard, askForNewFlashcard, flashcardAdded } from '../annotation'

/** The parts of the context creating a Flashcard uses. */
export interface CreateFlashcardDeps {
    form(options: FormOptions): Promise<Record<string, string> | undefined>
    addToJournal(blocks: string[], concept: string | null): Promise<unknown>
    blockAtCaret(): CaretBlock | null
    replaceBlock(block: CaretBlock, blocks: string[]): Promise<ReplacedBlock>
    notify(text: string): void
}

/** The parts from the extension's context. */
export function createFlashcardDeps(context: ExtensionContext): CreateFlashcardDeps {
    return {
        form: (options) => context.dialogs.form(options),
        addToJournal: (blocks, concept) => context.journal.add({ blocks, concept }),
        blockAtCaret: () => context.editor.blockAtCaret(),
        replaceBlock: (block, blocks) => context.editor.replaceBlock(block, blocks),
        notify: (text) => context.notify(text),
    }
}

/** Said when a Flashcard could not be written; the console has the reason. */
export const NOT_WRITTEN = 'The Flashcard could not be written. Try again in a moment.'

/** The side bar's Create a Flashcard: a new one for today's journal, under `concept` unless the person changes it. */
export async function createFlashcardInJournal(deps: CreateFlashcardDeps, concept: string | null): Promise<void> {
    const asked = await askForNewFlashcard({ concept }, (options) => deps.form(options))
    if (!asked) return
    try {
        await deps.addToJournal(asked.blocks, asked.concept)
    } catch (error) {
        console.error('[flashcards] a Flashcard could not be written to today\'s journal', error)
        deps.notify(NOT_WRITTEN)
        return
    }
    deps.notify(flashcardAdded(asked.blocks, asked.concept))
}

/**
 * `/Create a Flashcard`: the Block at the caret made into a Flashcard, in its place. Nothing in a
 * Protected Document, whose Block the Client never hands over, and nothing on a cancel.
 */
export async function createFlashcardAtCaret(deps: CreateFlashcardDeps): Promise<void> {
    const block = deps.blockAtCaret()
    if (!block) return
    const asked = await askForNewFlashcard({ question: block.words.replace(/\n/g, ' '), answer: block.nested }, (options) => deps.form(options))
    if (!asked) return
    let written: ReplacedBlock
    try {
        written = await deps.replaceBlock(block, asked.blocks)
    } catch (error) {
        console.error('[flashcards] a Flashcard could not be written in place of its line', error)
        deps.notify(NOT_WRITTEN)
        return
    }
    if (written.where === 'journal') {
        deps.notify("The line changed while you were writing, so the Flashcard is in today's journal.")
        return
    }
    deps.notify(flashcardAdded(asked.blocks, null, written.document))
}

/**
 * The concept a reader's Create a Flashcard starts with: the last one chosen for that file while the
 * graph is open, so several Flashcards made in one reading session go under it without choosing it
 * again. Clearing the field forgets it. Held in memory: a reload starts with none.
 */
export function readerConcepts(): {
    ask(annotation: AnnotationSnapshot, form: CreateFlashcardDeps['form']): Promise<AnnotationLines | null>
    notice(annotation: AnnotationSnapshot, lines: readonly string[]): string
} {
    const chosen = new Map<string, string | null>()
    let last: string | null = null
    return {
        async ask(annotation, form) {
            const asked = await askForFlashcard(annotation, form, chosen.get(annotation.file) ?? null)
            if (!asked) return null
            chosen.set(annotation.file, asked.concept)
            last = asked.concept
            return { blocks: asked.blocks, concept: asked.concept }
        },
        notice: (_annotation, lines) => flashcardAdded(lines, last),
    }
}
