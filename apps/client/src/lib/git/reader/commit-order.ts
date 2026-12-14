/** Commits in the order a history shows them. Pure, over commits already read. */
import type { GitCommit } from '@appsoftwareltd/etherpk-shared/git-bridge'

/** A heap of commits, the newest first. Enough of one for a history: push and pop. */
export class NewestFirst {
    #items: GitCommit[] = []
    get size() {
        return this.#items.length
    }
    push(commit: GitCommit): void {
        const items = this.#items
        items.push(commit)
        for (let at = items.length - 1; at > 0; ) {
            const up = (at - 1) >> 1
            if (!newer(items[at], items[up])) break
            ;[items[at], items[up]] = [items[up], items[at]]
            at = up
        }
    }
    pop(): GitCommit | undefined {
        const items = this.#items
        const first = items[0]
        const last = items.pop()
        if (items.length === 0 || last === undefined) return first
        items[0] = last
        for (let at = 0; ; ) {
            let best = at
            for (const child of [at * 2 + 1, at * 2 + 2]) if (child < items.length && newer(items[child], items[best])) best = child
            if (best === at) return first
            ;[items[at], items[best]] = [items[best], items[at]]
            at = best
        }
    }
}
const newer = (a: GitCommit, b: GitCommit) => a.time > b.time || (a.time === b.time && a.oid < b.oid)

/** How many of the commits held are children of each. */
function childCounts(held: ReadonlyMap<string, GitCommit>): Map<string, number> {
    const children = new Map<string, number>()
    for (const commit of held.values()) for (const parent of new Set(commit.parents)) if (held.has(parent)) children.set(parent, (children.get(parent) ?? 0) + 1)
    return children
}

/** Commits with no parent before any of its children, newest first otherwise: `git log --date-order`. */
export function inDateOrder(commits: readonly GitCommit[]): GitCommit[] {
    const held = new Map(commits.map((commit) => [commit.oid, commit]))
    const children = childCounts(held)
    const ready = new NewestFirst()
    for (const commit of commits) if (!children.has(commit.oid)) ready.push(commit)
    const out: GitCommit[] = []
    for (let commit = ready.pop(); commit !== undefined; commit = ready.pop()) {
        out.push(commit)
        for (const parent of new Set(commit.parents).intersection(children)) {
            const left = children.get(parent)! - 1
            children.set(parent, left)
            if (left === 0) ready.push(held.get(parent)!)
        }
    }
    return out
}
