/**
 * The command line of each operation. Pure: a request goes in, `git` arguments come out, and a
 * property test reads them (argv.property.test.ts).
 *
 * A request's own values are never options. A path goes on stdin, or after `--`. A branch name is
 * checked by the protocol and cannot begin with a hyphen. A message goes on stdin.
 */
import type { GitErrorCode, GitRequest } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { GitCommand } from './run-git'

const WRITE_TIMEOUT_MS = 120_000
const NETWORK_TIMEOUT_MS = 300_000
/** Windows gives a command line 32,767 characters. */
const PATHS_PER_COMMAND = 8_000

const FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul'] as const
const nul = (paths: readonly string[]) => paths.map((path) => `${path}\0`).join('')
const onPaths = (args: readonly string[], paths: readonly string[]): GitCommand => ({ args: [...args, ...FROM_STDIN], stdin: nul(paths), timeoutMs: WRITE_TIMEOUT_MS })

/** Paths in groups short enough for one command line, for the one command that reads none from stdin. */
export function groupsOfPaths(paths: readonly string[], limit = PATHS_PER_COMMAND): string[][] {
    const groups: string[][] = []
    let length = Infinity
    for (const path of paths) {
        if (length + path.length + 1 > limit) {
            groups.push([])
            length = 0
        }
        groups[groups.length - 1].push(path)
        length += path.length + 1
    }
    return groups
}

/** What a command depends on beside the request: facts of the repository the Git Bridge read first. */
export interface RepositoryFacts {
    /** Whether anything has been committed. */
    hasCommits: boolean
    branch: string | null
    /** The remote and branch this one follows, as Git has them configured. A remote of `.` is this repository. */
    upstream: { remote: string; branch: string } | null
    /** Whether it follows more than one, which `git pull` joins at once. */
    followsMany: boolean
    /** Where a branch that follows nothing is fetched from and pushed to. */
    defaultRemote: string | null
    /** Where the person's settings send this branch, when they name a remote of their own for it. */
    pushRemote: string | null
    /** `push.default`, as Git reads it. */
    pushDefault: 'nothing' | 'current' | 'upstream' | 'simple'
    /** Remotes whose settings say which branches a push sends (`remote.<name>.push`). */
    pushRules: readonly string[]
    /** How a pull joins two histories: `branch.<name>.rebase`, else `pull.rebase`. Null where neither says. */
    pullRebase: 'yes' | 'no' | 'merges' | null
    /** `pull.ff`. */
    pullFf: 'yes' | 'no' | 'only' | null
    operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'am' | null
}

/** Why an operation has nothing to run. */
export interface NothingToRun {
    refused: GitErrorCode
    detail?: string
    names?: string[]
}

type WriteRequest = Exclude<GitRequest, { op: 'status' | 'log' | 'commit-details' | 'blob' | 'branches' | 'mark' | 'unmark' }>

/**
 * Where a push goes, as `git push` with no arguments would choose. One branch, named on both sides,
 * so no setting can widen it.
 */
function pushArgs(facts: RepositoryFacts): string[] | NothingToRun {
    const { branch, upstream, defaultRemote, pushDefault } = facts
    if (branch === null) return { refused: 'no-remote' }
    const followed = upstream !== null && upstream.remote !== '.' ? upstream : null
    // It follows a branch of this repository, so no remote was chosen for it.
    if (upstream !== null && followed === null && facts.pushRemote === null) return { refused: 'push-elsewhere', names: [branch, upstream.branch] }
    const remote = facts.pushRemote ?? followed?.remote ?? defaultRemote
    if (remote === null) return { refused: 'no-remote' }
    if (facts.pushRules.includes(remote)) return { refused: 'failed', detail: `remote.${remote}.push is set in Git's settings, and EtherPK does not use it. Push from a terminal.` }
    const push = (to: string, ...options: string[]) => ['push', '--no-recurse-submodules', ...options, remote, `refs/heads/${branch}:refs/heads/${to}`]
    if (pushDefault === 'nothing') return { refused: 'push-off' }
    if (followed === null) return push(branch, ...(facts.pushRemote === null ? ['--set-upstream'] : []))
    // Pushed to another remote than the one it follows, a branch keeps its name.
    if (followed.remote !== remote || pushDefault === 'current') return push(branch)
    // `simple`, which is Git's own choice: a branch that follows another of another name may not be meant for it.
    if (pushDefault === 'simple' && followed.branch !== branch) return { refused: 'push-elsewhere', names: [branch, `${followed.remote}/${followed.branch}`] }
    return push(followed.branch)
}

/** What a pull does first: the rest depends on what it brought. */
function pullFetch({ upstream, operation, followsMany }: RepositoryFacts): GitCommand[] | NothingToRun {
    if (followsMany) return { refused: 'failed', detail: 'This branch follows more than one branch. Pull from a terminal.' }
    if (upstream === null) return { refused: 'no-upstream' }
    if (operation !== null) return { refused: 'in-progress' }
    // A branch that follows one of this repository has nothing to fetch.
    return upstream.remote === '.' ? [] : [{ args: ['fetch', '--no-recurse-submodules', upstream.remote], timeoutMs: NETWORK_TIMEOUT_MS }]
}

/** The followed branch, as the branch checked out names it. */
export const UPSTREAM = '@{upstream}'
export const upstreamArgs = (): string[] => ['rev-parse', '--verify', '--quiet', `${UPSTREAM}^{commit}`]
export const apartArgs = (to: string): string[] => ['rev-list', '--left-right', '--count', `HEAD...${to}`]
/** One branch of a remote, by its whole name. */
export const fetchOneCommand = ({ remote, branch }: { remote: string; branch: string }): GitCommand => ({ args: ['fetch', '--no-recurse-submodules', remote, `refs/heads/${branch}`], timeoutMs: NETWORK_TIMEOUT_MS })

/** The rest of a pull, as `git pull` would choose it from the person's settings. */
export function pullCommands({ pullRebase, pullFf }: RepositoryFacts, ahead: number, behind: number, to: string = UPSTREAM): GitCommand[] | NothingToRun {
    const run = (...args: string[]): GitCommand[] => [{ args, timeoutMs: WRITE_TIMEOUT_MS }]
    if (behind === 0) return []
    const rebases = pullRebase === 'yes' || pullRebase === 'merges'
    const asSet = pullFf === null ? [] : [{ yes: '--ff', no: '--no-ff', only: '--ff-only' }[pullFf]]
    if (ahead === 0) return run('merge', '--no-edit', ...(rebases ? ['--ff-only'] : asSet), to)
    if (pullFf === 'only' || (pullFf === null && pullRebase === null)) return { refused: 'diverged' }
    if (rebases) return run('rebase', ...(to === UPSTREAM ? ['--fork-point'] : []), ...(pullRebase === 'merges' ? ['--rebase-merges'] : []), to)
    return run('merge', '--no-edit', ...asSet, to)
}

/** The commands an operation runs, in order, or why the repository gives it nothing to run. */
export function writeCommands(request: WriteRequest, facts: RepositoryFacts): GitCommand[] | NothingToRun {
    const write = (args: string[], stdin?: string): GitCommand[] => [{ args, timeoutMs: WRITE_TIMEOUT_MS, ...(stdin === undefined ? {} : { stdin }) }]
    const network = (args: string[]): GitCommand[] => [{ args, timeoutMs: NETWORK_TIMEOUT_MS }]
    switch (request.op) {
        case 'stage':
            return [onPaths(['add', '--all'], request.paths)]
        case 'unstage':
            return [onPaths(facts.hasCommits ? ['restore', '--staged'] : ['rm', '--cached', '--quiet', '--force'], request.paths)]
        case 'discard':
            return [
                ...(request.tracked.length > 0 ? [onPaths(['restore', '--worktree'], request.tracked)] : []),
                ...groupsOfPaths(request.untracked).map((paths): GitCommand => ({ args: ['clean', '--force', '--quiet', '--', ...paths], timeoutMs: WRITE_TIMEOUT_MS })),
            ]
        case 'commit':
            return write(['commit', '--file=-'], request.message)
        case 'amend':
            return request.message === null ? write(['commit', '--amend', '--no-edit']) : write(['commit', '--amend', '--file=-'], request.message)
        case 'switch':
            // Quiet, because Git goes into the repositories inside this one to list what is not committed.
            return write(['switch', '--quiet', '--no-recurse-submodules', request.branch])
        case 'create-branch':
            return write(['switch', '--quiet', '--no-recurse-submodules', '--create', request.branch])
        case 'fetch': {
            // Named, so that Git reads a remote of its config and no older list of addresses.
            const remote = (facts.upstream?.remote === '.' ? null : facts.upstream?.remote) ?? facts.defaultRemote
            return remote === null ? { refused: 'no-remote' } : network(['fetch', '--no-recurse-submodules', remote])
        }
        case 'pull':
            return pullFetch(facts)
        case 'push': {
            const args = pushArgs(facts)
            return Array.isArray(args) ? network(args) : args
        }
        case 'continue':
        case 'abort':
            // Git looks for a program named after a strategy, and a cherry-pick's is a file in `.git`. The
            // Git Bridge starts none, and continues none.
            if (request.op === 'continue' && facts.operation !== 'merge' && facts.operation !== 'rebase' && facts.operation !== null) return { refused: 'started-elsewhere' }
            return facts.operation === null ? { refused: 'failed', detail: 'There is nothing to do.' } : write([facts.operation, `--${request.op}`])
    }
}

export const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=all', '--find-renames'] as const
/** A read of the whole repository, or with `at` of one folder of it (limit.ts). */
const onlyIn = (at: string | null): string[] => (at === null ? [] : ['--', at])
export const statusArgs = (ignored: boolean, at: string | null = null): string[] => [...STATUS_ARGS, ...(ignored ? ['--ignored=matching'] : []), ...onlyIn(at)]

/** Fields split by a unit separator, commits by a NUL. Neither can be in a name or a subject line. */
export const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%ct%x1f%s'
export const logArgs = (limit: number): string[] => ['log', '--branches', '--remotes', '--tags', '--no-show-signature', '--date-order', '-z', `--max-count=${limit}`, `--format=${LOG_FORMAT}`]
/**
 * The commits that touch a folder, whichever branch they were on, each with the parents that are in
 * the list too. Without `--full-history` Git leaves out a branch that came to the same text.
 */
const TOUCHING = ['--full-history', '--simplify-merges'] as const
/** Every branch and tag, and not the stash or the notes. They leave out a commit only HEAD names. */
export const logWithHeadArgs = (limit: number, at: string | null = null): string[] => (at === null ? [...logArgs(limit), 'HEAD', '--'] : [...logArgs(limit), ...TOUCHING, 'HEAD', '--', at])
/** The newest commit at or below a commit that touches the folder. */
export const lastInArgs = (at: string, rev = 'HEAD'): string[] => ['rev-list', '--max-count=1', ...TOUCHING, rev, '--', at]

export const REFS_ARGS = ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'] as const

export const detailsArgs = (oid: string, parent: string | null, at: string | null = null): string[] => [
    'diff-tree',
    ...(parent === null ? ['--root', '--no-commit-id'] : []),
    ...['-r', '-z', '--name-status', '--find-renames', '--no-ext-diff', '--no-textconv'],
    ...(parent === null ? [`${oid}^{commit}`] : [`${parent}^{commit}`, `${oid}^{commit}`]),
    ...onlyIn(at),
]

// --- what is outside a limited folder -------------------------------------------------------------
// Names alone, a moved file as both of its paths, and a submodule's new version as a file: a commit
// takes it like any other, and the Git Bridge has Git leave submodules out elsewhere.

const NAMES = ['-z', '--name-only', '--no-renames', '--ignore-submodules=none', '--no-ext-diff', '--no-textconv'] as const
export const stagedNamesArgs = (): string[] => ['diff', '--cached', ...NAMES]
/** Every file a commit changed, against its first parent. */
export const commitNamesArgs = (oid: string, parent: string | null): string[] =>
    parent === null ? ['diff-tree', '--root', '--no-commit-id', '-r', ...NAMES, oid] : ['diff-tree', '-r', ...NAMES, parent, oid]
/**
 * How many commits there are to push: those the branch it follows does not have, or with none to
 * follow, those no remote has.
 */
export const toPushArgs = (follows: boolean): string[] => ['rev-list', '--count', ...(follows ? ['@{upstream}..HEAD'] : ['HEAD', '--not', '--remotes'])]
/** How many of those changed a file outside the folder. A merge that brought one counts. */
export const outsideToPushArgs = (follows: boolean, at: string): GitCommand => ({ args: [...toPushArgs(follows), '--full-history', '--', `:(top,exclude,literal)${at}`], patterns: true })
export const messageArgs = (oid: string): string[] => ['show', '--no-patch', '--no-show-signature', '--format=%B', `${oid}^{commit}`, '--']
/** A file at a commit or in the index. The id of a folder, which has paths of its own, is not a commit. */
export const blobAt = (rev: string, path: string): string => `${rev === 'index' ? ':0' : `${rev}^{commit}`}:${path}`
/** `cat-file blob` runs no filter and no textconv program. */
export const blobArgs = (oid: string): string[] => ['cat-file', 'blob', oid]
