/**
 * How far two branches are apart: the commits each can reach that the other cannot.
 *
 * Both histories are walked newest first, marking which side reaches each commit. A commit can be
 * older than its parent (a device's clock was wrong), so a commit already passed as one side's can
 * turn out to be shared, and then its ancestors are too. The walk therefore goes on past the point
 * where only shared commits wait, for `settled` commits that change nothing, or to the first commit.
 * Git does the same with a margin of five.
 */
import type { GitCommit } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { NewestFirst } from './commit-order'

export interface Apart {
    ahead: number | null
    behind: number | null
}

export interface ApartLimits {
    /** How many commits are walked while one side's still wait. Past it the counts are not known. */
    counted: number
    settled: number
}

const LIMITS: ApartLimits = { counted: 5_000, settled: 500 }
const OURS = 1
const THEIRS = 2
const SHARED = 3

class Walk {
    readonly #commitAt: (oid: string) => Promise<GitCommit>
    readonly #reach = new Map<string, number>()
    readonly #passed = new Map<string, readonly string[]>()
    readonly #queue = new NewestFirst()
    /** How many commits waiting are one side's. */
    oneSided = 0

    constructor(commitAt: (oid: string) => Promise<GitCommit>) {
        this.#commitAt = commitAt
    }

    get waiting(): number {
        return this.#queue.size
    }

    /** Mark commits as reached by a side, and what is below the ones already passed. True when a passed one became shared. */
    async mark(start: readonly string[], side: number): Promise<boolean> {
        let changed = false
        for (const stack = [...start]; stack.length > 0; ) {
            const oid = stack.pop()!
            const before = this.#reach.get(oid) ?? 0
            const after = before | side
            if (after === before) continue
            this.#reach.set(oid, after)
            const passed = this.#passed.get(oid)
            if (passed) {
                stack.push(...passed)
                changed = true
            } else await this.#wait(oid, before, after)
        }
        return changed
    }

    async #wait(oid: string, before: number, after: number): Promise<void> {
        if (after !== SHARED) this.oneSided++
        else if (before !== 0) this.oneSided--
        if (before === 0) this.#queue.push(await this.#commitAt(oid))
    }

    /** Pass the newest commit waiting. True when one passed before became shared. */
    async next(): Promise<boolean> {
        const commit = this.#queue.pop()!
        const side = this.#reach.get(commit.oid)!
        if (side !== SHARED) this.oneSided--
        this.#passed.set(commit.oid, commit.parents)
        return this.mark(commit.parents, side)
    }

    count(side: number): number {
        let count = 0
        for (const value of this.#reach.values()) if (value === side) count++
        return count
    }
}

export async function apart(commitAt: (oid: string) => Promise<GitCommit>, ours: string, theirs: string, limits: ApartLimits = LIMITS): Promise<Apart> {
    const walk = new Walk(commitAt)
    await walk.mark([ours], OURS)
    await walk.mark([theirs], THEIRS)
    for (let walked = 0, unchanged = 0; walk.waiting > 0 && unchanged < limits.settled; walked++) {
        if (walked >= limits.counted + (walk.oneSided > 0 ? 0 : limits.settled)) return { ahead: null, behind: null }
        const changed = await walk.next()
        unchanged = changed || walk.oneSided > 0 ? 0 : unchanged + 1
    }
    return { ahead: walk.count(OURS), behind: walk.count(THEIRS) }
}
