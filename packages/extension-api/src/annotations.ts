/**
 * Buttons an extension adds beside **Copy to journal** wherever a reader offers it for one
 * annotation: a PDF's row in its Annotations list, and an EBook highlight's buttons on the page and
 * its row in the Highlights list. An action may also ask for a button on the reader's toolbar, for
 * the page in view. Pressing one asks the extension what to write, and the Client writes it to
 * today's Journal Entry as Copy to journal writes its own quote, then says so.
 */

/**
 * One annotation, or the page in view, as an action is told of it when it is pressed.
 *
 * @beta
 */
export interface AnnotationSnapshot {
    /** The reader it is in. */
    kind: 'pdf' | 'ebook'
    /**
     * What the button was pressed for: an annotation (a highlight, a note, or selected words, which
     * the reader highlights once the action has written), or the page in view, from the button on
     * the reader's toolbar ({@link AnnotationAction.forPage}), which has no words and no note.
     */
    subject: 'annotation' | 'page'
    /**
     * The highlighted words, on one line. Empty for an annotation with no words, such as a drawing
     * on a PDF, or a note typed on a PDF's page, whose words are its `note`.
     */
    quote: string
    /** The person's note on the annotation, on one line, or null when there is none. */
    note: string | null
    /** The file's name, as Copy to journal names it: a PDF's without `.pdf`, an EBook's title. */
    file: string
    /**
     * The block Copy to journal writes for it, without the leading "- ": the quote and its link,
     * such as `water the beans [Garden Guide p.3](../assets/garden-guide.pdf#page=3)`. For the page
     * in view, the link alone.
     */
    line: string
    /**
     * The link by itself, as Copy to journal writes it, for an action that writes words of its own
     * before it: `[Garden Guide p.3](../assets/garden-guide.pdf#page=3)`. It leads to the page of a
     * PDF, or to the passage of an EBook.
     */
    link: string
    /** The page of a PDF the link leads to, counted from 1. Null in an EBook. */
    page: number | null
    /** The chapter of an EBook the link leads into, as its contents name it. Null when it names none, and in a PDF. */
    chapter: string | null
}

/**
 * What an annotation action answers to write: its blocks, written at the end of today's entry; or
 * its blocks and a concept to write them under, as `context.journal.add` writes them.
 *
 * @beta
 */
export type AnnotationLines = string[] | { blocks: string[]; concept: string | null }

/**
 * A button beside Copy to journal.
 *
 * @beta
 */
export interface AnnotationAction {
    /** Under the extension's id, as a Command's is. */
    id: string
    /** The button's words, such as "Create a Flashcard". */
    title: string
    /** An icon name from the extension's icons or the Client's. Left out, the button draws a small dot. */
    icon?: string
    /**
     * True to draw the button on the reader's toolbar as well, for the page in view with nothing
     * selected. `appliesTo` and `lines` are then given a snapshot whose `subject` is `page`: no
     * quote, no note, and the link to the page of a PDF or the place in view of an EBook. Nothing is
     * highlighted for it. On a phone the button is a row of the reader's More menu.
     */
    forPage?: boolean
    /**
     * Whether the button shows for an annotation, such as only for one with words. Left out, it
     * shows for every annotation.
     */
    appliesTo?(annotation: AnnotationSnapshot): boolean
    /**
     * The blocks to write to today's journal for the annotation, each without its "- ", written in
     * order at the end of the entry, or under a concept when the answer names one (`AnnotationLines`). A block starting with two spaces for each level is nested under
     * the block before it, one level at most deeper than it. A block's lines after its first,
     * separated by a line feed, are its Continuation Lines, written at its content column: a code
     * block's lines keep their own indentation after that. Null, or no blocks, writes nothing and
     * shows no notice: an action that declines says why with `context.notify`. A block holding a
     * carriage return, a Continuation Line that would start a list item outside a code block, or a
     * block nested deeper than the block before it allows, is refused, and nothing is written.
     *
     * It may answer later, with a promise, to ask the person something first through
     * `context.dialogs`. Null then means they cancelled: for a selection, nothing is highlighted
     * and the words stay selected.
     */
    lines(annotation: AnnotationSnapshot): AnnotationLines | null | Promise<AnnotationLines | null>
    /**
     * What the notice says once written, such as "Flashcard added to today's journal", or the
     * notice for the annotation written and the blocks `lines` gave, as they were written.
     */
    done: string | ((annotation: AnnotationSnapshot, lines: readonly string[]) => string)
}

/**
 * Adding buttons beside Copy to journal.
 *
 * @beta
 */
export interface ExtensionAnnotations {
    /**
     * Add an action, its id under the extension's id. Its buttons show in every reader open now or
     * later, until the returned function is called or the extension stops.
     */
    registerAction(action: AnnotationAction): () => void
}
