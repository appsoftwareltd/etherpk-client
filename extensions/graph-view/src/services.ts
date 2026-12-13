/**
 * The [[Graph View]]'s hold on its extension context, and the one request its Commands hand to
 * a View that may not be mounted yet.
 *
 * Each View is mounted as a separate Svelte root, with no context to inherit, so it reads what the
 * extension was started with from here. The context is set as the extension starts in a graph and
 * cleared as it stops, so a View left over from a closing graph finds nothing rather than the next
 * graph's index.
 */
import type { FramedExtensionContext } from '@appsoftwareltd/etherpk-extension-api'

let current: FramedExtensionContext | null = null

export function setGraphViewContext(context: FramedExtensionContext | null): void {
    current = context
}

/** The open graph's context, or null between graphs. */
export function graphViewContext(): FramedExtensionContext | null {
    return current
}

// "Show in Graph View" names a concept for the whole graph to centre on. The Command that asks and
// the View that centres are parts of the extension that share no memory when it runs in frames
// (ADR 0236), so the request goes through `context.shared`: every part reads what was last set
// there. The whole graph may be mounted already, in which case it hears the request, or about to
// mount, in which case it takes the request as it starts.
const FOCUS = 'focus'

/** Ask the whole graph to centre on `concept`. */
export function requestWholeGraphFocus(concept: string): void {
    // A number with it, so asking for the same concept twice is two requests.
    current?.shared.set(FOCUS, { concept, asked: Date.now() })
}

/** Forget a request no whole graph took, as the graph that made it closes. */
export function clearWholeGraphFocus(): void {
    current?.shared.set(FOCUS, null)
}

/** Hear focus requests, starting with one made before the listener existed. Returns the unsubscribe. */
export function onWholeGraphFocus(listener: (concept: string) => void): () => void {
    const context = current
    if (!context) return () => {}
    const take = () => {
        const asked = context.shared.get<{ concept: string }>(FOCUS)
        if (!asked) return
        // Taken: no other whole graph, and no later start of this one, centres on it again.
        context.shared.set(FOCUS, null)
        listener(asked.concept)
    }
    take()
    return context.shared.subscribe(take)
}
