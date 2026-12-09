/**
 * The rules of a [[Name Filter]] drawn for an extension (`context.nameFilters`, `name-filters.svelte.ts`):
 * what `NameFilterBox.svelte` shows under its input, and what the extension's `mount`, `set` and
 * `destroy` do to the box. Apart from the component, so the rules can be tested without Svelte.
 */
import type { MountedNameFilter, NameFilterOptions } from '@appsoftwareltd/etherpk-extension-api'

import type { ConceptCandidate } from '#lib/document/index-db.js'
import { nameMatchKey, rankNameFilter } from '#lib/document/name-match.js'

/** The graph's names, as the open graph's index holds them: what a Name Filter offers from. */
export interface NameFilterIndex {
    /** Every name the index knows, aliases and Pageless Concepts included. */
    allConcepts(): readonly ConceptCandidate[]
    /** Called after each update the index commits. Returns the unsubscribe. */
    onUpdated(listener: () => void): () => void
}

/** What a Name Filter shows under its input: nothing, the names to choose from, or that none matches. */
export type NameFilterList =
    | { kind: 'closed' }
    /** `newName`, in a box that takes one, is the typed words as a name of their own, offered after the names. */
    | { kind: 'names'; names: ConceptCandidate[]; newName?: string }
    | { kind: 'no-match' }

/** How a box chooses: `allowNew` for a Concept field, which may name a concept nothing links to yet. */
export interface NameFilterRules {
    allowNew?: boolean
}

/**
 * What the box shows under its input for the text `typed`. Nothing until a list is `wanted` (the
 * person typed, or pressed the down arrow), and nothing for text with no letters to match (an
 * empty box, spaces, brackets). Otherwise the names that match, best first, or that none does.
 */
export function nameFilterList(wanted: boolean, typed: string, concepts: readonly ConceptCandidate[], rules: NameFilterRules = {}): NameFilterList {
    const key = nameMatchKey(typed)
    if (!wanted || key === '') return { kind: 'closed' }
    const names = rankNameFilter(concepts, typed)
    // A box that takes a new name offers the words typed, unless some name already is those words.
    if (rules.allowNew && !concepts.some((concept) => nameMatchKey(concept.display) === key)) {
        return { kind: 'names', names, newName: typed.replace(/\[\[|\]\]/g, ' ').trim() }
    }
    return names.length > 0 ? { kind: 'names', names } : { kind: 'no-match' }
}

/** The row that chooses the words typed as a new name. */
export function useNewName(name: string): string {
    return `Use "${name}"`
}

/** The row shown in place of the names when none matches, worded as the other filters word theirs. */
export function noNameMatch(typed: string): string {
    return `No concept matches "${typed.trim()}".`
}

/** What `NameFilterBox.svelte` is drawn with for an extension. */
export interface NameFilterBoxProps {
    /** The concept chosen, or null for none. */
    value: string | null
    /** What the box narrows, for a screen reader. */
    label: string
    /** What the clear button does, for a screen reader. */
    clearLabel: string
    /** A name the person chose, or null when they emptied the box. */
    onchoose(concept: string | null): void
}

/** A box as drawn: how another concept is shown in it, and how it is taken away. */
export interface DrawnNameFilter {
    show(value: string | null): void
    remove(): void
}

/** Draws a box into an element: the component in the Client, a stand-in in a test. */
export type DrawNameFilter = (element: HTMLElement, box: NameFilterBoxProps) => DrawnNameFilter

/**
 * `context.nameFilters.mount` over a way to draw the box. The box holds what was chosen, so a
 * choice shows at once and is then told to the extension, whose own failure on hearing of it is
 * logged and leaves the box as the person left it. A box taken away shows and tells nothing more.
 */
export function mountedNameFilter(draw: DrawNameFilter, element: HTMLElement, options: NameFilterOptions): MountedNameFilter {
    let destroyed = false
    const drawn = draw(element, {
        value: options.value,
        label: options.label,
        clearLabel: options.clearLabel,
        onchoose(concept) {
            if (destroyed) return
            drawn.show(concept)
            try {
                options.onChoose(concept)
            } catch (error) {
                console.error('[extensions] a Name Filter choice could not be handled', error)
            }
        },
    })
    return {
        set(value) {
            if (!destroyed) drawn.show(value)
        },
        destroy() {
            if (destroyed) return
            destroyed = true
            drawn.remove()
        },
    }
}
