/**
 * Buttons an extension adds beside **Copy to journal** wherever a reader offers it for one
 * annotation: a PDF's row in its Annotations list, and an EBook highlight's buttons on the page and
 * its row in the Highlights list. Pressing one asks the extension what to write, and the Client writes
 * it to today's Journal Entry as Copy to journal writes its own quote, then says so.
 */

/**
 * One annotation, as an action is told of it when it is pressed.
 *
 * @beta
 */
export interface AnnotationSnapshot {
    /** The reader it is in. */
    kind: 'pdf' | 'ebook'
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
     * The bullet Copy to journal writes for it, without the leading "- ": the quote and its link,
     * such as `water the beans [Garden Guide p.3](../assets/garden-guide.pdf#page=3)`.
     */
    line: string
}

/**
 * A button beside Copy to journal.
 *
 * @beta
 */
export interface AnnotationAction {
    /** Under the extension's id, as a Command's is. */
    id: string
    /** The button's words, such as "Make a Flashcard". */
    title: string
    /** An icon name from the extension's icons or the Client's. Left out, the button draws a small dot. */
    icon?: string
    /**
     * Whether the button shows for an annotation, such as only for one with words. Left out, it
     * shows for every annotation.
     */
    appliesTo?(annotation: AnnotationSnapshot): boolean
    /**
     * The bullets to write to today's journal for the annotation, each one line without its "- ",
     * written in order at the end of the entry. A line starting with two spaces for each level is
     * nested under the bullet before it, one level at most deeper than it. Null, or no bullets,
     * writes nothing and shows no notice: an action that declines says why with `context.notify`. A
     * bullet holding a line break, or nested deeper than the bullet before it allows, is refused,
     * and nothing is written.
     *
     * It may answer later, with a promise, to ask the person something first through
     * `context.dialogs`. Null then means they cancelled: for a selection, the highlight the button
     * made for it is taken away again.
     */
    lines(annotation: AnnotationSnapshot): string[] | null | Promise<string[] | null>
    /**
     * What the notice says once written, such as "Flashcard added to today's journal", or the
     * notice for the annotation written and the bullets `lines` gave, as they were written.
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
