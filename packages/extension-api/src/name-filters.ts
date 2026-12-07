/**
 * The Name Filter: a box that narrows a View to one concept, drawn by the Client into an
 * extension's own element. Typing offers the graph's names (pages, journal entries, aliases and
 * concepts with no page yet), ranked as the Tasks View and a Kanban Board rank them in their own
 * concept boxes, and choosing one tells the extension. The box has the words, the keys and the look
 * of those two, so one concept is chosen the same way in each.
 */

/**
 * What a Name Filter is drawn with.
 *
 * @beta
 */
export interface NameFilterOptions {
    /** The concept chosen now, or null for none. */
    value: string | null
    /**
     * Told when the person chooses a name, as it is shown in the list, or empties the box (null). A
     * name half typed is not a choice: leaving the box puts back the chosen one. Text that matches
     * no name offers nothing to choose, and the box says so under the text.
     */
    onChoose(concept: string | null): void
    /** What the box narrows, for a screen reader: "Show only the Flashcards of one page, journal entry or concept". */
    label: string
    /** What the clear button does, for a screen reader: "Show every concept's Flashcards". */
    clearLabel: string
}

/**
 * A Name Filter drawn into an element.
 *
 * @beta
 */
export interface MountedNameFilter {
    /** Show another chosen concept, or none, as when the extension chose one itself. `onChoose` is not told. */
    set(value: string | null): void
    /** Take the box out of the element. */
    destroy(): void
}

/**
 * Drawing Name Filters.
 *
 * @beta
 */
export interface ExtensionNameFilters {
    /** Draw a Name Filter into `element`, which the extension owns and places. */
    mount(element: HTMLElement, options: NameFilterOptions): MountedNameFilter
}
