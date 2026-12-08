/**
 * A file something outside the [[Library]] asked it to show: [[Search]] opens the Library on a
 * file no viewer can open in a tab. The request is kept until the Files tab takes it, since the
 * tab may not be mounted yet when it is made.
 */

/** The reference of the file asked for, or null. */
let asked: string | null = null
const listeners = new Set<() => void>()

/** Ask the Files tab to put the file `ref` names in front. */
export function requestLibraryFile(ref: string): void {
    asked = ref
    for (const listener of listeners) listener()
}

/** The file asked for, once: taking it clears the request. */
export function takeLibraryFileRequest(): string | null {
    const ref = asked
    asked = null
    return ref
}

/** Hear of a request made while the Files tab is up. Returns the way to stop. */
export function onLibraryFileRequest(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
