/**
 * The limit of a folder below the top of its repository: it is served its own part of the
 * [[Enclosing Repository]] and no more (ADR 0241). Pure, so the rules are read by a property test
 * (limit.property.test.ts).
 *
 * `at` is the folder's path in the repository, ending with `/`, as `rev-parse --show-prefix` says
 * it. The slash is what keeps `guidebook` out of `guide`.
 */
import type { GitOp, GitRequest, GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { Folder, Repository } from './folders'

export const isLimited = (folder: Pick<Folder, 'wholeRepository'>, repository: Pick<Repository, 'prefix'>): boolean => repository.prefix !== '' && !folder.wholeRepository

export const isIn = (path: string, at: string): boolean => path.length > at.length && path.startsWith(at)

export const outsideCount = (paths: readonly string[], at: string): number => paths.filter((path) => !isIn(path, at)).length

/** Operations that act on the whole repository, so on files outside the folder too. */
const WHOLE = new Set<GitOp>(['switch', 'create-branch', 'pull', 'continue', 'abort'])

/** Every path a request names. */
export function pathsOf(request: GitRequest): readonly string[] {
    switch (request.op) {
        case 'stage':
        case 'unstage':
            return request.paths
        case 'discard':
            return [...request.tracked, ...request.untracked]
        case 'blob':
            return [request.path]
        default:
            return []
    }
}

/** Whether the limit alone refuses the request. A commit and an amend are looked at in the repository as well (operations.ts). */
export function refusedByLimit(request: GitRequest, at: string): boolean {
    return WHOLE.has(request.op) || outsideCount(pathsOf(request), at) > 0
}

/** The part of a status that is the folder's. Git was asked for no more: this is what says so. */
export function within(status: Pick<GitStatus, 'changes' | 'ignored' | 'nested'>, at: string): Pick<GitStatus, 'changes' | 'ignored' | 'nested'> {
    const isIgnored = (path: string) => path.endsWith('/') && at.startsWith(path)
    return {
        changes: status.changes.filter((change) => isIn(change.path, at)).map((change) => ({ ...change, from: change.from !== null && isIn(change.from, at) ? change.from : null })),
        // A folder that is ignored, or is in one that is, is ignored whole.
        ignored: status.ignored.some(isIgnored) ? [at] : status.ignored.filter((path) => isIn(path, at)),
        nested: status.nested.filter((path) => isIn(path, at)),
    }
}
