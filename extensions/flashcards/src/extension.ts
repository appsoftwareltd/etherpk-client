/**
 * The Flashcards extension's entry module: spaced repetition over the graph's own notes. A bullet
 * marked `[[Flashcard]]` is a [[Flashcard]], its first line the [[Question]] and the Blocks under it
 * the [[Answer]]; one with no Answer turns each Highlight into a [[Cloze]]. Each person's
 * [[Review History]] is kept in their [[Personal Records]], never in a Document (ADR 0221, 0222).
 *
 * In the interface it is one Activity Bar icon (the side bar), the Review tab, **Create a Flashcard**
 * beside Copy to journal in the PDF and EBook readers, and four settings. Compiled into the Client as
 * a Built-in Extension, and reaches the Client only through the Extension API.
 */
import type { ExtensionContext } from '@appsoftwareltd/etherpk-extension-api'

import { startFlashcards } from './flashcards.svelte'

export function activate(context: ExtensionContext): () => void {
    return startFlashcards(context)
}
