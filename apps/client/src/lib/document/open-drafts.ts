/**
 * Which [[Draft]]s an editor shows now, by concept. A Draft is not in the store or the index (ADR
 * 0050): it exists only in the editor that shows it, until the first edit creates its document. So
 * a dialog or a tab that cannot open a part of a document (the [[Task Editor]], an [[Embedded
 * Editor]], a [[Block View]]) asks here whether the document is a Draft, to say so and what creates
 * it, rather than that it was renamed or deleted. A journal day opened from today onward holding the
 * [[Journal Template]] is the usual one: its tasks have a menu like any other, before it is written.
 *
 * `DocumentView` holds a concept while it shows it as a Draft, and lets go when the Draft is created,
 * replaced or closed. Two tabs can show the same Draft, so each holds it.
 */
import { conceptKey } from './backlinks/backlink-index'

const held = new Map<string, number>()

/** Note that an editor shows `concept` as a Draft. Returns the release, which does nothing a second time. */
export function holdOpenDraft(concept: string): () => void {
    const key = conceptKey(concept)
    held.set(key, (held.get(key) ?? 0) + 1)
    let released = false
    return () => {
        if (released) return
        released = true
        const left = (held.get(key) ?? 1) - 1
        if (left > 0) held.set(key, left)
        else held.delete(key)
    }
}

/** Whether an editor shows `concept` as a Draft now. */
export function isOpenDraft(concept: string): boolean {
    return held.has(conceptKey(concept))
}

/** Test seam: forget every Draft held. */
export function resetOpenDrafts(): void {
    held.clear()
}
