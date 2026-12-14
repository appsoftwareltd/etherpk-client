import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type GitRequest, gitRequestSchema, isRepositoryPath } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { blobAt, detailsArgs, logWithHeadArgs, statusArgs, writeCommands } from './argv'
import { isIn, isLimited, outsideCount, refusedByLimit, within } from './limit'

const RUNS = Number(process.env.GIT_FUZZ_RUNS ?? 500)
const SEED = 20_261_125

const part = fc.constantFrom('guide', 'Guide', 'guidebook', 'a', 'a b', '-x', ':(top)', '*', '..', '.git', 'ü')
const path = fc.array(part, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/'))
/** A folder in a repository, as `rev-parse --show-prefix` says it. */
const prefix = fc.array(part.filter((each) => each !== '..' && each !== '.git'), { minLength: 1, maxLength: 3 }).map((parts) => `${parts.join('/')}/`)
const request: fc.Arbitrary<object> = fc.oneof(
    fc.record({ op: fc.constantFrom('stage', 'unstage'), folder: fc.constant('f'), paths: fc.array(path, { minLength: 1, maxLength: 4 }) }),
    fc.record({ op: fc.constant('discard'), folder: fc.constant('f'), tracked: fc.array(path, { maxLength: 3 }), untracked: fc.array(path, { maxLength: 3 }) }),
    fc.record({ op: fc.constant('blob'), folder: fc.constant('f'), rev: fc.constantFrom('index', 'HEAD', 'a'.repeat(40)), path }),
    fc.record({ op: fc.constantFrom('commit', 'amend'), folder: fc.constant('f'), message: fc.constant('x') }),
    fc.record({ op: fc.constantFrom('switch', 'create-branch'), folder: fc.constant('f'), branch: fc.constant('x') }),
    fc.record({ op: fc.constantFrom('fetch', 'pull', 'push', 'continue', 'abort', 'branches'), folder: fc.constant('f') }),
)
const FACTS = { hasCommits: true, branch: 'main', upstream: { remote: 'origin', branch: 'main' }, defaultRemote: 'origin', pushRemote: null, pushDefault: 'simple', followsMany: false, pullRebase: null, pullFf: null, pushRules: [], operation: 'merge' } as const

/** The path a command names, whether on its line or on its input. */
function namedPaths(command: { args: readonly string[]; stdin?: string }): string[] {
    const literal = command.args.includes('--') ? command.args.slice(command.args.indexOf('--') + 1) : []
    return [...literal, ...(command.args.includes('--pathspec-file-nul') ? command.stdin!.split('\0').slice(0, -1) : [])]
}

describe('a request of a limited folder', () => {
    it('reaches no path outside it, once accepted', () => {
        let accepted = 0
        fc.assert(
            fc.property(request, prefix, fc.boolean(), (raw, at, shift) => {
                // Half the time a path is one in the folder: a path made at random seldom is.
                const moved = shift ? JSON.parse(JSON.stringify(raw), (key, value: unknown) => (typeof value === 'string' && key !== 'op' && key !== 'folder' && key !== 'rev' && key !== 'message' && key !== 'branch' ? `${at}${value}` : value)) : raw
                const parsed = gitRequestSchema.safeParse(moved)
                if (!parsed.success || refusedByLimit(parsed.data, at)) return
                const asked: GitRequest = parsed.data
                if (asked.op === 'blob') {
                    accepted++
                    expect(isIn(asked.path, at)).toBe(true)
                    expect(blobAt(asked.rev, asked.path)).toBe(asked.rev === 'index' ? `:0:${asked.path}` : `${asked.rev}^{commit}:${asked.path}`)
                    return
                }
                if (asked.op === 'status' || asked.op === 'log' || asked.op === 'commit-details' || asked.op === 'branches' || asked.op === 'mark' || asked.op === 'unmark') return
                expect(['stage', 'unstage', 'discard', 'commit', 'amend', 'fetch', 'push']).toContain(asked.op)
                const commands = writeCommands(asked, FACTS)
                for (const command of Array.isArray(commands) ? commands : [])
                    for (const named of namedPaths(command)) {
                        accepted++
                        expect(named.startsWith(at) && isRepositoryPath(named), named).toBe(true)
                    }
            }),
            { numRuns: RUNS, seed: SEED },
        )
        // A property that accepted nothing would hold of anything.
        expect(accepted).toBeGreaterThan(RUNS / 10)
    })

    it('reads nothing but the folder', () => {
        fc.assert(
            fc.property(prefix, (at) => {
                for (const args of [statusArgs(true, at), logWithHeadArgs(5, at), detailsArgs('a'.repeat(40), null, at), detailsArgs('a'.repeat(40), 'b'.repeat(40), at)]) {
                    expect(args.slice(args.lastIndexOf('--'))).toEqual(['--', at])
                }
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('counts what is outside, and keeps what is in', () => {
        fc.assert(
            fc.property(fc.array(path), prefix, (paths, at) => {
                expect(outsideCount(paths, at) + paths.filter((each) => isIn(each, at)).length).toBe(paths.length)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})

describe('the limit', () => {
    it('is on a folder below the top, unless the person gave the whole repository', () => {
        expect(isLimited({ wholeRepository: false }, { prefix: 'guide/' })).toBe(true)
        expect(isLimited({ wholeRepository: true }, { prefix: 'guide/' })).toBe(false)
        expect(isLimited({ wholeRepository: false }, { prefix: '' })).toBe(false)
    })

    it('keeps of a status what is in the folder', () => {
        const change = (path: string, from: string | null = null) => ({ path, from, staged: 'modified' as const, unstaged: null })
        expect(within({ changes: [change('plan.md'), change('guide/a.md'), change('guide/b.md', 'plan.md')], ignored: ['out/', 'guide/out/'], nested: ['inner', 'guide/inner'] }, 'guide/')).toEqual({
            changes: [change('guide/a.md'), change('guide/b.md')],
            ignored: ['guide/out/'],
            nested: ['guide/inner'],
        })
        // What is ignored above the folder is the folder's all.
        expect(within({ changes: [], ignored: ['build/'], nested: [] }, 'build/notes/').ignored).toEqual(['build/notes/'])
    })
})
