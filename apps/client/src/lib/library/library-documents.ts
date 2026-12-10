/**
 * The rows of the [[Library]]'s Documents tab: every [[Document]] of the graph, narrowed by name
 * and put in order.
 *
 * Names match as [[Search]] matches them (`nameMatchKey`, then `matchScore`), so a [[Scoped
 * Concept]] is found by the words a person would type, and one habit works on every tab. While a
 * filter is typed the best match is first, whatever the sort: the sort orders the whole list.
 *
 * Pure: documents in, rows out.
 */

import { nameMatchKey } from '#lib/document/name-match.js'
import { matchScore, strongerMatchesOnly } from '#lib/document/view/augmentations/wikilink-complete-core.js'

export interface LibraryDocument {
    concept: string
    kind: 'page' | 'journal'
    /** A [[Protected Document]], whoever's key it is under: drawn with a padlock. */
    protected: boolean
}

/** `name`: every document A to Z. `kind`: pages A to Z, then journal entries, the newest first. */
export type DocumentSort = 'name' | 'kind'

export const DOCUMENT_SORTS: readonly { id: DocumentSort; label: string }[] = [
    { id: 'name', label: 'Name' },
    { id: 'kind', label: 'Kind' },
]

const byName = (a: LibraryDocument, b: LibraryDocument) => a.concept.localeCompare(b.concept, undefined, { sensitivity: 'base', numeric: true })

function ordered(documents: readonly LibraryDocument[], sort: DocumentSort): LibraryDocument[] {
    if (sort === 'name') return [...documents].sort(byName)
    const pages = documents.filter((doc) => doc.kind === 'page').sort(byName)
    // A journal entry's name is its day (`YYYY-MM-DD`), so the newest day is the last by name.
    const journals = documents.filter((doc) => doc.kind === 'journal').sort((a, b) => byName(b, a))
    return [...pages, ...journals]
}

/** The documents the tab lists for a filter and a sort. An empty filter lists them all. */
export function listLibraryDocuments(documents: readonly LibraryDocument[], filter: string, sort: DocumentSort): LibraryDocument[] {
    const query = nameMatchKey(filter)
    if (query === '') return ordered(documents, sort)
    const matches = documents
        .map((doc) => ({ doc, score: matchScore(nameMatchKey(doc.concept), query) }))
        .filter((match): match is { doc: LibraryDocument; score: number } => match.score !== null)
    return strongerMatchesOnly(matches, (match) => match.score)
        .sort((a, b) => b.score - a.score || byName(a.doc, b.doc))
        .map((match) => match.doc)
}
