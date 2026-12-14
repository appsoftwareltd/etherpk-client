/** What a failed command means, from the English Git prints. What is not recognised is `failed`, with Git's own words. */
import type { GitErrorCode, GitBridgeError, GitOp } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { GitOutcome } from './run-git'

export class OperationError extends Error {
    constructor(
        readonly code: GitErrorCode,
        detail = '',
        readonly names: readonly string[] = [],
        readonly count: number | null = null,
    ) {
        super(detail)
    }
    toWire(): GitBridgeError {
        return { code: this.code, detail: this.message, names: [...this.names], count: this.count }
    }
}

type Rule = readonly [pattern: RegExp, code: GitErrorCode, ops: ReadonlySet<GitOp> | 'any']

const COMMITTING = new Set<GitOp>(['commit', 'amend', 'continue', 'pull'])
const NETWORK = new Set<GitOp>(['fetch', 'pull', 'push'])
const MOVING = new Set<GitOp>(['pull', 'switch', 'create-branch', 'continue', 'abort'])

/**
 * Each with the operations that can fail so. A hook's output comes with Git's own, and a commit
 * whose hook printed `Authentication failed` did not fail to sign in. Git's lines begin as it begins
 * them, so a word in the middle of a hook's sentence is not taken for one.
 */
const RULES: readonly Rule[] = [
    [/^fatal: transport '[^']*' not allowed/im, 'transport-refused', NETWORK],
    [/terminal prompts disabled|could not read (Username|Password)|Authentication failed|Permission denied \(publickey|Host key verification failed|could not read from remote repository/i, 'sign-in-needed', NETWORK],
    [/\[rejected\]|non-fast-forward|fetch first/i, 'push-refused', new Set<GitOp>(['push'])],
    [/^error: .*would be overwritten by/im, 'would-overwrite', MOVING],
    [/^fatal: a branch named .* already exists/im, 'branch-exists', new Set<GitOp>(['create-branch'])],
    [/Need to specify how to reconcile divergent branches|Not possible to fast-forward/i, 'diverged', new Set<GitOp>(['pull'])],
    [/There is no tracking information|no upstream configured/i, 'no-upstream', new Set<GitOp>(['pull'])],
    [/No (configured push destination|remote repository specified)|does not appear to be a git repository/i, 'no-remote', NETWORK],
    [/Please tell me who you are|empty ident name|unable to auto-detect email/i, 'identity-needed', COMMITTING],
    [/^CONFLICT \(/m, 'conflicts', new Set<GitOp>(['pull', 'continue'])],
    [/^(error|fatal): .*(fix conflicts|unmerged (files|paths)|unresolved conflict)|needs merge|Resolve all conflicts|you need to resolve your current index first/im, 'conflicts', new Set<GitOp>([...COMMITTING, ...MOVING, 'stage', 'unstage', 'discard'])],
    [/^(nothing to commit|nothing added to commit|no changes added to commit)/im, 'nothing-staged', COMMITTING],
    [/You have not concluded your merge|in the middle of|a rebase is in progress|already a rebase-merge|cannot switch branch while/i, 'in-progress', new Set<GitOp>([...COMMITTING, ...MOVING])],
    [/^(fatal|error): .*(index\.lock|Unable to create .*\.lock)/im, 'lock', 'any'],
]

/** The paths Git lists, each on a line of its own after a tab. */
export function listedPaths(text: string): string[] {
    return text
        .split('\n')
        .filter((line) => line.startsWith('\t'))
        .map((line) => line.trim())
}

/** A password Git repeats from an address is not passed on. */
const withoutPassword = (text: string) => text.replace(/(\w+:\/\/)[^/@\s]*@/g, '$1…@')

export function failure(op: GitOp, outcome: GitOutcome): OperationError {
    const text = withoutPassword(`${outcome.stderr}\n${outcome.stdout.toString('utf8')}`.trim())
    const code = RULES.find(([pattern, , ops]) => (ops === 'any' || ops.has(op)) && pattern.test(text))?.[1] ?? 'failed'
    // Read before the text is cut short: a list of them can be longer than what is shown.
    return new OperationError(code, text.slice(0, 4_000), code === 'would-overwrite' ? listedPaths(text) : [])
}
