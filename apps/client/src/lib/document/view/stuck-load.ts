/**
 * An editor whose document's text does not arrive (`text-arriving.ts`): a read that never settles,
 * a lock that is never let go, a disk that does not answer. After `STUCK_LOAD_MS` the View says so in
 * place of "Loading document…", with Try again where the store can read the file once more
 * (`DocumentStore.readAgain`). The editor stays read-only meanwhile: nothing typed is taken, so nothing
 * is lost.
 */

/** How long an editor waits for its text before it says the load is stuck. */
export const STUCK_LOAD_MS = 10_000

/** What the View says once the load has taken `STUCK_LOAD_MS`. */
export const STUCK_LOAD_MESSAGE = 'This page is taking a long time to load. You can type in the page once it has loaded.'

/**
 * The limit to use: `STUCK_LOAD_MS`, or on a dev server a spec's shorter one
 * (`window.__etherpkStuckLoadMs`, set before the page loads), so a spec need not wait ten seconds.
 * A build never takes one.
 */
export function stuckLoadLimit(override: unknown, dev: boolean): number {
    if (!dev || typeof override !== 'number' || !Number.isFinite(override) || override <= 0) return STUCK_LOAD_MS
    return override
}
