/**
 * The Client's backlinks of the concept Flashcard, as the scan reads them (`cards/scan.ts`): each
 * place a document links to the marker, with what holds the link and, for a bullet, the block and
 * everything nested under it.
 */
import type { DocumentBacklink } from '@appsoftwareltd/etherpk-extension-api'

import type { FlashcardSource } from '../cards/scan'

export function flashcardSources(backlinks: readonly DocumentBacklink[] | null): FlashcardSource[] {
    const sources: FlashcardSource[] = []
    for (const source of backlinks ?? []) {
        for (const reference of source.references) {
            const shape = reference.shape ?? 'paragraph'
            sources.push({
                document: source.name,
                documentKind: source.kind,
                line: reference.line,
                breadcrumb: reference.breadcrumb,
                shape,
                // A paragraph has no blocks under it: its text is the paragraph.
                blocks: reference.blocks ? reference.blocks.map((block) => ({ text: block.text, depth: block.depth, ...(block.done !== undefined ? { done: block.done } : {}) })) : [{ text: reference.text, depth: 0 }],
            })
        }
    }
    return sources
}
