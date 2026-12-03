/**
 * A link's indicators for a Svelte surface that draws links read-only (`view/InlineMarkdown.svelte`):
 * what {@link conceptIndicators} answers, read again whenever the answer may have changed. The
 * editor hears the same two things through its own options (`view/augmentations/wikilink.ts`).
 */
import { createSubscriber } from 'svelte/reactivity'

import { getActiveGraphIndex } from './backlinks'
import { conceptIndicators, onConceptIndicatorsChanged } from './open-concept'
import type { WikilinkIndicators } from './wikilink/indicators'

/**
 * A favourite added or removed, and an index update that names a concept: a page protected or
 * unprotected, an alias moved, a page made or gone. Typing in a document updates the index too
 * and names none, so it draws nothing again. Heard only while something on screen reads the
 * indicators, from the index of the graph open then: a line is quoted from the index, so it is there.
 */
const changes = createSubscriber((update) => {
    const stopFavourites = onConceptIndicatorsChanged(update)
    const stopIndex = getActiveGraphIndex()?.onUpdated((change) => {
        if (change.full || change.changedConceptKeys.size > 0) update()
    })
    return () => {
        stopFavourites()
        stopIndex?.()
    }
})

/** The indicators of a link to `concept`. Reactive in a component or an effect. */
export function liveConceptIndicators(concept: string): WikilinkIndicators {
    changes()
    return conceptIndicators(concept)
}
