/**
 * The page a link to a concept opens, by key: what the buttons extensions draw after links match a
 * link against (`view/augmentations/link-actions.ts`), so a link written with an [[Alias]] gets the
 * buttons its page's links get. Pure, over the one row the index holds for the name
 * (`RemoteGraphIndex.candidate`): a lookup, asked for every link on screen, where a walk of every
 * concept would cost each of them the size of the graph.
 */
import { conceptKey } from './backlinks/backlink-index'

/** One name the index knows, as far as this reads it. */
export interface KeyedConcept {
    kind: string
    /** An alias's page, by its name. */
    canonical?: string
}

/** The key of the page a link to `concept` opens: its page's when the index knows it as an alias, else its own. */
export function conceptPageKey(concept: string, candidate: KeyedConcept | undefined): string {
    return conceptKey(candidate?.kind === 'alias' && candidate.canonical !== undefined ? candidate.canonical : concept)
}
