/**
 * What a Review covers:
 *
 * - `graph`: every Flashcard of the graph.
 * - `concept`: one concept's Flashcards by Block Concept (a concept works as a deck with nothing new
 *   to learn), chosen with the side bar's Name Filter or Show Flashcards. A page's concept holds the
 *   page's own Flashcards and those elsewhere that link to it, as the Tasks View's filter does.
 * - `chosen`: the Flashcards of one bullet, chosen with the button after its marker in the editor:
 *   reviewed when new or due, previewed otherwise (see `model/flashcards-model.ts`). `asked` is when
 *   the button was pressed, so each press starts a Review of its own, even of the same bullet.
 */
export type ReviewScope = { kind: 'graph' } | { kind: 'concept'; key: string; name: string } | { kind: 'chosen'; ids: string[]; name: string; asked?: number }

export const WHOLE_GRAPH: ReviewScope = { kind: 'graph' }

/**
 * What the side bar asks an open Review to go on with: the learning steps waiting later today, the
 * Flashcards of the next day that has any (Review Ahead), or a Preview of every Flashcard.
 */
export type ReviewAsk = 'early' | 'ahead' | 'preview-all'

/** The scope's name as the Review tab shows it. */
export function scopeTitle(scope: ReviewScope): string {
    if (scope.kind === 'graph') return 'All Flashcards'
    return scope.name
}

/**
 * A scope as stored on the device between visits, or null when the stored value is not one. A
 * chosen bullet's is never kept or read back: its Flashcards may be gone by the next visit, and a
 * reload must not start its Review or Preview again.
 */
export function readScope(value: unknown): ReviewScope | null {
    if (typeof value !== 'object' || value === null) return null
    const scope = value as Record<string, unknown>
    if (scope.kind === 'graph') return WHOLE_GRAPH
    if (scope.kind === 'concept' && typeof scope.key === 'string' && typeof scope.name === 'string' && scope.key) return { kind: 'concept', key: scope.key, name: scope.name }
    return null
}
