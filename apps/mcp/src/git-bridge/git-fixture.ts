/**
 * Repositories for the Git Bridge's tests: the real `git`, in temporary folders, with no setting of
 * the person running the tests.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { GitRequest } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { ASK_EVERY_MS, type ApprovalStore, createApprovals } from './approvals'
import { type Folder, type GitOptions, contextOf, readFolders, repositoryOf, rootsOf } from './folders'
import { type Approval, snapshot } from './guard'
import { createOperations } from './operations'
import { GitProcesses } from './run-git'

export const gitMissing = (() => {
    try {
        execFileSync('git', ['--version'], { stdio: 'ignore' })
        return false
    } catch {
        return true
    }
})()

export interface Fixture {
    root: string
    repo: string
    git(...args: string[]): string
    gitIn(dir: string, ...args: string[]): string
    write(path: string, text: string): void
    /** The folder as the Git Bridge reads it, with its repository approved as it now is. */
    serve(options?: { hooks?: boolean; path?: string; approve?: boolean; whole?: boolean; store?: ApprovalStore }): Promise<Served>
    dispose(): void
}

export interface Served {
    folder: Folder
    run(request: Omit<GitRequest, 'folder'> & { op: GitRequest['op'] }): Promise<unknown>
    /** What the terminal printed. */
    printed: string[]
    /** How often the terminal asked to approve a change. */
    asked(): number
    /** Type `approve`. */
    approve(): Promise<boolean>
    log: string[]
    /** What a command of the folder runs with. */
    options: GitOptions
}

/** Approvals kept in memory, as the state file keeps them. */
export function memoryApprovals(): ApprovalStore {
    const kept = new Map<string, Approval | null>()
    const places = new Map<string, string>()
    return { place: (typed) => places.get(typed) ?? null, setPlace: async (typed, folder) => void places.set(typed, folder), approval: (folder) => kept.get(folder), approve: async (folder, approval) => void kept.set(folder, approval) }
}

/** Nothing of the person's own: a global or a system config would change what a test sees. */
const environment = (root: string) => ({
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
    GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z',
    GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z',
})

export function createFixture(): Fixture {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'git-bridge-')))
    const repo = join(root, 'notes')
    mkdirSync(repo)
    writeFileSync(join(root, 'gitconfig'), '[user]\n\tname = Sam Example\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n')
    const before = { ...process.env }
    Object.assign(process.env, environment(root))
    const gitIn = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const git = (...args: string[]) => gitIn(repo, ...args)
    git('init', '--quiet')
    return {
        root,
        repo,
        git,
        gitIn,
        write(path, text) {
            mkdirSync(dirname(join(repo, path)), { recursive: true })
            writeFileSync(join(repo, path), text)
        },
        async serve({ hooks = false, path = repo, approve = true, whole = false, store = memoryApprovals() } = {}) {
            const [folder] = await readFolders([path], { hooks: hooks ? [path] : [], whole: whole ? [path] : [] })
            const printed: string[] = []
            const log: string[] = []
            const noHooksDir = join(root, 'no-hooks')
            mkdirSync(noHooksDir, { recursive: true })
            // The tests push to a repository beside this one, which the real list does not allow.
            const options: GitOptions = { program: 'git', protocols: 'file:https:ssh', noHooksDir, roots: rootsOf([folder]), processes: new GitProcesses() }
            const approvals = createApprovals(store, { print: (line) => void printed.push(line), interactive: true, now: () => (clock += ASK_EVERY_MS) })
            // Each question is asked long after the one before: the pause between them has a test of its own.
            let clock = 0
            const stopped = new Map<string, string>()
            const operations = createOperations({
                // Read each time, so a test can put another program in its place.
                get program() {
                    return options.program
                },
                protocols: options.protocols,
                noHooksDir,
                roots: options.roots,
                processes: options.processes,
                approved: (each, now) => approvals.check(each, now),
                rebases: { stopped: (gitDir) => stopped.get(gitDir) ?? null, setStopped: async (gitDir, print) => void (print === null ? stopped.delete(gitDir) : stopped.set(gitDir, print)) },
                log: (line) => void log.push(line),
                print: (line) => void printed.push(line),
            })
            if (approve) {
                const repository = await repositoryOf(folder, options)
                const before = printed.length
                await approvals.start(folder, repository && (await snapshot(contextOf(folder, repository, options), repository, hooks)))
                // The person approves what a first start asks about: settings set before it that can run a program.
                const shown = printed.slice(before)
                const asked = shown.some((line) => line.includes('has Git settings that can run a program')) ? /type "approve (\d+)"/.exec(shown.at(-1) ?? '')?.[1] : undefined
                if (asked !== undefined) await approvals.approve(Number(asked))
            }
            return {
                folder,
                printed,
                asked: () => printed.filter((line) => line.includes('are not the ones you approved')).length,
                log,
                options,
                run: (request) => operations.run(folder, { ...request, folder: folder.id } as GitRequest),
                approve: () => approvals.approve(Number(/type "approve (\d+)"/.exec(printed.filter((line) => line.includes('type "approve')).at(-1) ?? '')?.[1])),
            }
        },
        dispose() {
            for (const name of Object.keys(environment(root))) if (before[name] === undefined) delete process.env[name]
            Object.assign(process.env, before)
            rmSync(root, { recursive: true, force: true })
        },
    }
}
