/**
 * How the open graph names concepts, for code that matches one name against another as
 * [[Backlink]]s pool them: an alias resolves to its page, in any case (ADR 0170). Set as a graph
 * opens (`GraphWorkspace.svelte`) and cleared as it closes; without it, names are compared by their
 * keys alone.
 */
import type { ExtensionConcepts } from '@appsoftwareltd/etherpk-extension-api'

import { conceptKey } from './backlinks/index'

let rules: ExtensionConcepts | null = null

export function setConceptRules(next: ExtensionConcepts | null): void {
    rules = next
}

/** Whether `name` is `concept` by any of its names, in any case. */
export function sameConcept(concept: string): (name: string) => boolean {
    const current = rules
    const key = (name: string) => (current ? current.key(current.canonicalName(name)) : conceptKey(name))
    const wanted = key(concept)
    return (name) => key(name) === wanted
}
