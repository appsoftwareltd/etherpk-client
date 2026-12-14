/** Which ref of this repository holds the branch another follows, as Git works it out from its settings. Pure. */

/** A remote's `fetch` setting applied to one of the remote's refs: where it is kept here, or null where it is not. */
function keptAt(spec: string, ref: string): string | null {
    const [from, to] = spec.replace(/^\+/, '').split(':')
    if (!to) return null
    const [before, after] = from.split('*')
    if (after === undefined) return from === ref ? to : null
    const inside = ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after)
    return inside ? to.replace('*', () => ref.slice(before.length, ref.length - after.length)) : null
}

/** The ref followed, or null when the remote's settings keep none. A branch of this repository is its own. */
export function followedRef(remote: string, merge: string, fetch: readonly string[]): string | null {
    if (remote === '.') return merge
    for (const spec of fetch) {
        const ref = keptAt(spec, merge)
        if (ref !== null) return ref
    }
    return null
}

/** A ref as Git prints it: `origin/main`. */
export const shortRef = (ref: string): string => ref.replace(/^refs\/(heads\/|remotes\/|tags\/)?/, '')
