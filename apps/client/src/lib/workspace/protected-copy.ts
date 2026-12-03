/**
 * Which documents a copy of a synced graph would exclude as [[Protected Document]]s (ADR 0216),
 * worked out before the copy is made: for the count the Export shows beside its button, and for
 * what choosing a [[Local Mirror]] folder says the first pass would delete.
 *
 * The [[Local Mirror]] decides for itself from each document's text as it reads it. This is the
 * same answer ahead of time, for the few documents it can concern: the [[Derived Index]] flags a
 * page whose stored text holds a cipher fence anywhere, which says which pages to read, and each
 * is then judged by `documentProtection`, the rule the mirror uses. A flagged page whose text
 * cannot be confirmed is left out of the answer, as the mirror keeps such a page's file.
 */
import type { ConceptCandidate } from '#lib/document/index-db.js'
import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import { conceptKey } from '#lib/storage/index.js'
import type { DocumentIdentity, DocumentText } from '#lib/storage/synced/server-document-store.js'

export async function protectedIdentities(
    store: {
        listIdentities(): DocumentIdentity[]
        readTexts(docIds: readonly string[]): Promise<Map<string, DocumentText>>
    },
    candidates: Iterable<Pick<ConceptCandidate, 'key' | 'kind' | 'protected'>>,
): Promise<DocumentIdentity[]> {
    const flagged = new Set<string>()
    for (const candidate of candidates) {
        if (candidate.protected && candidate.kind !== 'alias' && candidate.kind !== 'pageless') flagged.add(candidate.key)
    }
    if (flagged.size === 0) return []
    const identities = store.listIdentities().filter((identity) => flagged.has(conceptKey(identity.concept)))
    if (identities.length === 0) return []
    const texts = await store.readTexts(identities.map((identity) => identity.docId))
    return identities.filter((identity) => {
        const read = texts.get(identity.docId)
        return read?.settled === true && documentProtection(read.text).kind === 'document'
    })
}
