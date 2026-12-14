import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { gitRequestSchema, isBranchName, isRepositoryPath, isWindowsSafePath } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type RepositoryFacts, blobAt, detailsArgs, groupsOfPaths, logWithHeadArgs, messageArgs, pullCommands, statusArgs, writeCommands } from './argv'
import { safeOptions } from './run-git'

const RUNS = Number(process.env.GIT_FUZZ_RUNS ?? 300)
const SEED = 20_261_123

/** Text of the shapes that get out of a path, a name or an argument. */
const hostile = fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.constantFrom('--upload-pack=x', '-c', '..', '../x', '/etc/passwd', '.git/config', '.GIT/hooks/a', 'a/../../b', 'a\0b', 'C:\\x', 'C:x', ':(top)x', '@{u}', 'a..b', 'HEAD', 'x.lock', '-', '', 'a//b', 'a/', 'notes/plan.md', 'feature/one', 'a b'),
    fc.array(fc.constantFrom('a', 'b', '.', '..', '.git', '-x', ''), { maxLength: 4 }).map((parts) => parts.join('/')),
)
const facts: fc.Arbitrary<RepositoryFacts> = fc.record({
    hasCommits: fc.boolean(),
    branch: fc.option(fc.constantFrom('main', 'feature/one')),
    upstream: fc.option(fc.record({ remote: fc.constantFrom('origin', 'other', '.'), branch: fc.constantFrom('main', 'trunk') })),
    defaultRemote: fc.option(fc.constant('origin')),
    pushRemote: fc.option(fc.constantFrom('origin', 'fork')),
    pushDefault: fc.constantFrom('nothing', 'current', 'upstream', 'simple'),
    followsMany: fc.boolean(),
    pullRebase: fc.option(fc.constantFrom('yes', 'no', 'merges')),
    pullFf: fc.option(fc.constantFrom('yes', 'no', 'only')),
    pushRules: fc.subarray(['origin', 'fork']),
    operation: fc.option(fc.constantFrom('merge', 'rebase', 'cherry-pick', 'revert', 'am')),
})
const request = fc.oneof(
    fc.record({ op: fc.constantFrom('stage', 'unstage'), folder: fc.constant('f'), paths: fc.array(hostile, { maxLength: 4 }) }),
    fc.record({ op: fc.constant('discard'), folder: fc.constant('f'), tracked: fc.array(hostile, { maxLength: 3 }), untracked: fc.array(hostile, { maxLength: 3 }) }),
    fc.record({ op: fc.constant('commit'), folder: fc.constant('f'), message: hostile }),
    fc.record({ op: fc.constant('amend'), folder: fc.constant('f'), message: fc.option(hostile) }),
    fc.record({ op: fc.constantFrom('switch', 'create-branch'), folder: fc.constant('f'), branch: hostile }),
    fc.record({ op: fc.constantFrom('fetch', 'pull', 'push', 'continue', 'abort'), folder: fc.constant('f') }),
    fc.record({ op: fc.constant('blob'), folder: fc.constant('f'), rev: fc.oneof(hostile, fc.constantFrom('index', 'HEAD', 'a'.repeat(40))), path: hostile }),
    fc.record({ op: fc.constant('commit-details'), folder: fc.constant('f'), oid: fc.oneof(hostile, fc.constant('b'.repeat(40))), parent: fc.option(fc.oneof(hostile, fc.constant('c'.repeat(40)))) }),
)

/** What an operation runs, and nothing where it is refused. */
const commandsOf = (...asked: Parameters<typeof writeCommands>) => {
    const commands = writeCommands(...asked)
    return Array.isArray(commands) ? commands : []
}

/** Every option the Git Bridge itself writes, so anything else beginning with a hyphen came from a request. */
const OWN = new Set([
    '--all', '--staged', '--cached', '--quiet', '--force', '--worktree', '--', '--file=-', '--amend', '--no-edit', '--no-recurse-submodules', '--create', '--set-upstream', '--continue', '--abort',
    '--fork-point', '--rebase-merges', '--ff', '--no-ff', '--ff-only', '--no-edit',
    '--pathspec-from-file=-', '--pathspec-file-nul', '--root', '--no-commit-id', '-r', '-z', '--name-status', '--find-renames', '--no-ext-diff', '--no-textconv', '--no-patch', '--no-show-signature', '--format=%B',
])

describe('the command line of an accepted request', () => {
    it('holds no option a request wrote, and every path it names is in the repository', () => {
        fc.assert(
            fc.property(request, facts, (raw, known) => {
                const parsed = gitRequestSchema.safeParse(raw)
                if (!parsed.success) return
                const accepted = parsed.data
                const commands =
                    accepted.op === 'blob' ? [{ args: ['rev-parse', blobAt(accepted.rev, accepted.path)] }]
                    : accepted.op === 'commit-details' ? [{ args: detailsArgs(accepted.oid, accepted.parent) }, { args: messageArgs(accepted.oid) }]
                    : accepted.op === 'status' || accepted.op === 'log' || accepted.op === 'branches' || accepted.op === 'mark' || accepted.op === 'unmark' ? []
                    : commandsOf(accepted, known)
                for (const command of commands) {
                    const [subcommand, ...rest] = command.args
                    expect(subcommand).toMatch(/^[a-z]+(-[a-z]+)*$/)
                    // Git reads what follows `--` as paths, so one there may begin with a hyphen.
                    const literal = rest.includes('--') ? rest.slice(rest.indexOf('--') + 1) : []
                    for (const arg of rest.slice(0, rest.length - literal.length)) if (arg.startsWith('-')) expect(OWN.has(arg), `${command.args.join(' ')}`).toBe(true)
                    for (const arg of rest) expect(arg).not.toContain('\0')
                    for (const path of literal) expect(isRepositoryPath(path)).toBe(true)
                    if (rest.includes('--pathspec-file-nul')) for (const path of (command as { stdin?: string }).stdin!.split('\0').slice(0, -1)) expect(isRepositoryPath(path)).toBe(true)
                }
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('never forces a push, deletes a remote branch or names an address', () => {
        fc.assert(
            fc.property(facts, (known) => {
                const args = commandsOf({ op: 'push', folder: 'f' }, known)[0]?.args ?? []
                // One branch, the one checked out, and to a remote Git's settings name.
                if (args.length > 0) expect(args.filter((arg) => arg.startsWith('refs/heads/'))).toEqual([args.at(-1)])
                if (args.length > 0) expect(args.at(-1)!.split(':')[0]).toBe(`refs/heads/${known.branch}`)
                expect(args.filter((arg) => arg.startsWith('+') || arg.startsWith(':') || /force|delete|mirror|prune/.test(arg) || arg.includes('://'))).toEqual([])
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('goes into no submodule on the network or when it moves files', () => {
        fc.assert(
            fc.property(facts, fc.constantFrom('fetch', 'pull', 'push', 'switch', 'create-branch'), (known, op) => {
                for (const { args } of commandsOf({ op, folder: 'f', branch: 'side' } as never, known)) expect(args).toContain('--no-recurse-submodules')
                // Git goes into the repositories inside this one to list what is not committed.
                if (op === 'switch' || op === 'create-branch') expect(commandsOf({ op, folder: 'f', branch: 'side' } as never, known)[0].args).toContain('--quiet')
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('joins a pull with one command of Git\'s own, and none when there is nothing to join', () => {
        fc.assert(
            fc.property(facts, fc.nat(3), fc.nat(3), (known, ahead, behind) => {
                const first = writeCommands({ op: 'pull', folder: 'f' }, known)
                if (known.followsMany) expect(first).toMatchObject({ refused: 'failed' })
                else if (known.upstream === null || known.operation !== null) expect(first).toEqual({ refused: known.upstream === null ? 'no-upstream' : 'in-progress' })
                else expect(commandsOf({ op: 'pull', folder: 'f' }, known).map(({ args }) => args.at(-1))).toEqual(known.upstream.remote === '.' ? [] : [known.upstream.remote])
                const commands = pullCommands(known, ahead, behind)
                if (!Array.isArray(commands)) {
                    expect([commands.refused, ahead > 0, behind > 0]).toEqual(['diverged', true, true])
                    return
                }
                expect(commands).toHaveLength(behind === 0 ? 0 : 1)
                for (const { args } of commands) {
                    expect(['merge', 'rebase']).toContain(args[0])
                    expect(args.at(-1)).toBe('@{upstream}')
                    for (const arg of args) if (arg.startsWith('-')) expect(OWN.has(arg), arg).toBe(true)
                    // What only moves forward is never rebased.
                    if (ahead === 0) expect(args[0]).toBe('merge')
                }
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('puts every path in one group, in order, and no group over the limit but a path that is', () => {
        fc.assert(
            fc.property(fc.array(fc.string({ minLength: 1, maxLength: 30 }), { maxLength: 40 }), fc.integer({ min: 5, max: 60 }), (paths, limit) => {
                const groups = groupsOfPaths(paths, limit)
                expect(groups.flat()).toEqual(paths)
                for (const group of groups) {
                    expect(group.length).toBeGreaterThan(0)
                    if (group.length > 1) expect(group.reduce((sum, path) => sum + path.length + 1, 0)).toBeLessThanOrEqual(limit)
                }
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('takes a path inside the repository, and no other', () => {
        for (const path of ['notes/plan.md', 'a b/ü.md', '-x.md', '.gitignore', 'a/.github/x', ':(top)x', 'node_modules/a']) expect(isRepositoryPath(path), path).toBe(true)
        for (const path of ['', '/a', '../a', 'a/../b', 'a//b', 'a/', '.git/config', 'sub/.git/hooks/x', '.GIT/x', 'a\0b', './a']) expect(isRepositoryPath(path), path).toBe(false)
        // Letters of a name, but on Windows.
        for (const path of ['a\\b.md', 'Q: why.md']) expect([isRepositoryPath(path), isWindowsSafePath(path)], path).toEqual([true, false])
        for (const name of ['main', 'feature/one', 'ü', '1.2.x']) expect(isBranchName(name), name).toBe(true)
        for (const name of ['', '-x', 'a b', 'a..b', 'a.lock', '.a', 'a/', '/a', '@', 'HEAD', 'a~1', 'a:b', 'a@{u}', 'a\\b', 'a.', 'refs/../x']) expect(isBranchName(name), name).toBe(false)
    })

    it('runs no program a repository names because of a read', () => {
        const options = safeOptions('/empty').join(' ')
        expect(options).toContain('core.fsmonitor=false')
        expect(options).toContain('core.hooksPath=/empty')
        expect(options).toContain('--literal-pathspecs')
        expect(safeOptions(null).join(' ')).not.toContain('core.hooksPath')
        for (const parent of [null, 'b'.repeat(40)]) expect(detailsArgs('a'.repeat(40), parent)).toEqual(expect.arrayContaining(['--no-ext-diff', '--no-textconv']))
        expect([...messageArgs('a'.repeat(40)), ...logWithHeadArgs(5)].filter((arg) => arg === '--no-show-signature')).toHaveLength(2)
        expect(statusArgs(true)).toContain('--ignore-submodules=all')
    })
})
