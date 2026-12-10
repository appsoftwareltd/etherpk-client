/**
 * Whether an editor is still waiting for its document's text (`text-arriving.ts` holds the wait).
 * Kept apart from the wait itself so the reveal inputs (`augmentations/reveal-policy.ts`) can read it
 * without importing the editor's document setup, which imports them.
 */
import { type EditorState, Facet } from '@codemirror/state'

/** Present while the editor waits: what `waitingForText` reads. */
export const waitingFacet = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/** Whether `state`'s editor is still waiting for its document's text. */
export function waitingForText(state: EditorState): boolean {
    return state.facet(waitingFacet)
}
