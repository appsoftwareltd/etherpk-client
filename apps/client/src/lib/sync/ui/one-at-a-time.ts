/**
 * Calls of `task` run one at a time, each starting once the one before it has finished (landed or
 * failed), in the order they were made. Each call's promise is that call's own outcome.
 *
 * Settings apply as they change, so two changes can be made faster than one write takes. Written
 * side by side, the earlier write could land after the later one and put back what the person just
 * changed (a check-then-write between two writes). In order, the last change made is the last one
 * written. Pinned by `one-at-a-time.property.test.ts`.
 */
export function oneAtATime<T>(task: (value: T) => Promise<void> | void): (value: T) => Promise<void> {
    let previous: Promise<void> = Promise.resolve()
    return (value: T) => {
        const run = previous.then(() => task(value))
        // The next call waits for this one whether it lands or not; its failure is the caller's to hear.
        previous = run.catch(() => undefined)
        return run
    }
}
