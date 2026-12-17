/**
 * Keeping text that another device's write replaced in a [[Protected Document]] (ADR 0246), as
 * versions of the document. Apart from the workspace so that what is kept, and when the answer is
 * "all of it", is tested without a graph.
 */
import { protectDocumentText } from './cipher-fence'
import type { ReplacedText } from './protected-document'

/** What keeping needs of the graph. Null where the graph has no Version History. */
export interface ReplacedTextKeeper {
    /** The document's frontmatter, which a version of it carries above the fence. */
    frontmatter: string
    /** Seal a body under the Protection Key. Rejects when the key is not held. */
    seal(body: string): Promise<string>
    /** Queue `text` as a version of the document. False when it could not be. */
    record(text: string): Promise<boolean>
}

/**
 * Keep each replaced text as a version: the frontmatter and a cipher fence, as every version of a
 * Protected Document is. An unsaved body is sealed first. An envelope that lost is already
 * sealed, so keeping it needs no key. True only when there was something to keep and every part
 * of it was kept: the caller then takes the envelopes out of the document.
 */
export async function keepReplacedText(replaced: ReplacedText, keeper: ReplacedTextKeeper | null): Promise<boolean> {
    if (!keeper) return false
    const sealed = [...replaced.envelopes]
    if (replaced.unsaved !== null) sealed.push(await keeper.seal(replaced.unsaved))
    if (sealed.length === 0) return false
    const kept = await Promise.all(sealed.map((armoured) => keeper.record(protectDocumentText(keeper.frontmatter, armoured))))
    return kept.every(Boolean)
}
