/**
 * A plain object whose changes are heard through `subscribe` (the Flashcards model and its Review
 * sessions), read reactively in Svelte: each read through the proxy subscribes the reading effect
 * or derived to the object's changes, through `createSubscriber`, so it runs again after each one.
 * The object stays plain TypeScript, which its tests need.
 */
import { createSubscriber } from 'svelte/reactivity'

export function reactive<T extends object>(target: T, source: { subscribe(listener: () => void): () => void }): T {
    const track = createSubscriber((update) => source.subscribe(update))
    return new Proxy(target, {
        get(object, property) {
            track()
            // Read with the object itself as `this`, so its private fields and getters work.
            const value: unknown = Reflect.get(object, property, object)
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(object) : value
        },
    })
}
