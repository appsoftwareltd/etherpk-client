/**
 * One request, carried out: the checks first, then the commands (ADR 0202).
 *
 * The order is the rule. The folder must be in a repository, the repository's program settings must
 * be the ones the person approved, and no hook the operation would run may be there unless hooks
 * are on. Only then does anything run.
 *
 * A page can write the repository's settings at any moment, and the checks before a write start
 * processes of their own, as many as the request names folders. So the settings are looked at once
 * more just before each command, after every other check, and once after it. A change at either
 * look ends the folder's service until the Git Bridge is started again, so a page that tries to
 * change them between the look and the command has one try, not as many as it likes. Each command
 * is also given the program settings as they were at the last look (`pinnedPrograms`).
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { type GitOp, type GitRequest, type GitResult, type GitStatus, GIT_BLOB_LIMIT, blobOf, isWindowsSafePath, isWrite, parseLog, parseNameStatus, parseRefs, parseStatus, splitNested } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type NothingToRun, type RepositoryFacts, REFS_ARGS, UPSTREAM, apartArgs, blobArgs, blobAt, commitNamesArgs, detailsArgs, fetchOneCommand, lastInArgs, logWithHeadArgs, messageArgs, outsideToPushArgs, pullCommands, stagedNamesArgs, statusArgs, toPushArgs, upstreamArgs, writeCommands } from './argv'
import { OperationError, failure } from './errors'
import { type Folder, type GitOptions, type Repository, contextOf, repositoryOf } from './folders'
import { describeDifference } from './approvals'
import { type Difference, type Setting, type SettingsHook, isNo, type Snapshot, difference, forTerminal, hooksOf, pinnedPrograms, presentHooks, remoteNames, snapshot } from './guard'
import { isLimited, outsideCount, pathsOf, refusedByLimit, within } from './limit'
import { checkNested, checkStaged } from './nested'
import { rebaseFingerprint, runsNoProgram } from './rebase'
import { type GitCommand, type GitContext, GitFolderMissing, GitMissing, GitOutputTooLarge, GitTimeout, runGit } from './run-git'
import type { StoppedRebases } from './state'

export interface OperationOptions extends GitOptions {
    /** Whether the repository is as the person approved it. They are asked in the terminal when it is not. */
    approved(folder: Folder, now: Snapshot): boolean
    rebases: StoppedRebases
    log(line: string): void
    /** A line for the terminal. */
    print(line: string): void
}

const NO_REPOSITORY = 'This folder is not in a Git repository.'

async function text(context: GitContext, op: GitOp, command: GitCommand): Promise<string> {
    const outcome = await runGit(context, command)
    if (outcome.code !== 0) throw failure(op, outcome)
    return outcome.stdout.toString('utf8')
}

/**
 * The answer to a question whose "no" Git says with 1, or null for no. Any other failure is not an
 * answer, and is thrown: a question that was not answered must not be read as "no".
 */
async function ask(context: GitContext, ...args: string[]): Promise<string | null> {
    const outcome = await runGit(context, { args })
    if (outcome.code === 1) return null
    if (outcome.code !== 0) throw new OperationError('failed', outcome.stderr.trim())
    return outcome.stdout.toString('utf8').replace(/\r?\n$/, '')
}

const commitAt = (context: GitContext, rev: string) => ask(context, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`)

/** The branch checked out, or null with a commit checked out by itself. The whole name is asked for: a short one is longer when a tag has it too. */
async function branchOf(context: GitContext): Promise<string | null> {
    const ref = await ask(context, 'symbolic-ref', '--quiet', 'HEAD')
    return ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null
}

/** The merge or rebase that stopped and waits. */
function operationOf(gitDir: string): GitStatus['operation'] {
    const number = (path: string) => {
        try {
            return Number.parseInt(readFileSync(join(gitDir, path), 'utf8'), 10) || null
        } catch {
            return null
        }
    }
    const is = (path: string) => existsSync(join(gitDir, path))
    if (is('rebase-merge')) return { kind: 'rebase', step: number('rebase-merge/msgnum'), total: number('rebase-merge/end') }
    // `git am` keeps its state where a rebase that applies patches does.
    if (is('rebase-apply')) return { kind: is('rebase-apply/applying') ? 'am' : 'rebase', step: number('rebase-apply/next'), total: number('rebase-apply/last') }
    if (is('MERGE_HEAD')) return { kind: 'merge', step: null, total: null }
    if (is('CHERRY_PICK_HEAD')) return { kind: 'cherry-pick', step: null, total: null }
    if (is('REVERT_HEAD')) return { kind: 'revert', step: null, total: null }
    return null
}

/** A repository as a request sees it: the whole, or with `at` one folder's part of it (limit.ts). */
interface View {
    context: GitContext
    repository: Repository
    /** Every setting Git would use, the person's own among them. */
    settings: readonly Setting[]
    at: string | null
}

/** A count, or null when it cannot be had: that is no reason to have no status. */
async function count(context: GitContext, command: GitCommand): Promise<number | null> {
    const outcome = await runGit(context, command)
    return outcome.code === 0 ? Number(outcome.stdout.toString('utf8')) : null
}

/** What a push would send. A branch that is gone from the remote has nothing to count from, so what no remote has is counted. */
async function limitOf({ context, repository, settings, at }: View, { head, upstream }: Pick<GitStatus, 'head' | 'upstream'>): Promise<GitStatus['limit']> {
    if (at === null) return null
    const none = { repository: basename(repository.top), toPush: 0, outsideToPush: 0 }
    const follows = upstream !== null && !upstream.gone
    if (head === null || (upstream === null && remoteNames(settings).size === 0)) return none
    const [toPush, outsideToPush] = await Promise.all([count(context, { args: toPushArgs(follows) }), count(context, outsideToPushArgs(follows, at))])
    return { ...none, toPush, outsideToPush }
}

async function status(view: View, ignored: boolean): Promise<GitStatus> {
    const { context, repository, at } = view
    const parsed = parseStatus(await text(context, 'status', { args: statusArgs(ignored, at) }))
    const { changes, nested } = splitNested(parsed.changes)
    const all = { ...parsed, changes, nested }
    return { ...all, ...(at === null ? {} : within(all, at)), operation: operationOf(repository.gitDir), prefix: repository.prefix, limit: await limitOf(view, parsed) }
}

async function log({ context, at }: View, limit: number): Promise<GitResult<'log'>> {
    const head = await commitAt(context, 'HEAD')
    const branch = await branchOf(context)
    if (head === null) return { commits: [], refs: [], head: null, branch, more: false }
    const commits = parseLog(await text(context, 'log', { args: logWithHeadArgs(limit + 1, at) }))
    const refs = parseRefs(await text(context, 'log', { args: [...REFS_ARGS] }))
    const answer = { commits: commits.slice(0, limit), refs, head, branch, more: commits.length > limit }
    if (at === null) return answer
    // The last commit may not be in the folder's history. The branch checked out is shown at the newest that is.
    const last = (await text(context, 'log', { args: lastInArgs(at) })).trim() || null
    const moved = refs.flatMap((ref) => (ref.kind !== 'branch' || ref.name !== branch ? [ref] : last === null ? [] : [{ ...ref, oid: last }]))
    return { ...answer, refs: moved, head: last }
}

const namesIn = (list: string) => list.split('\0').filter((name) => name !== '')
const firstParentOf = (context: GitContext, oid: string) => commitAt(context, `${oid}^1`)

/** How many files outside the folder a commit changed. */
async function changedOutside(context: GitContext, op: GitOp, oid: string, at: string): Promise<number> {
    return outsideCount(namesIn(await text(context, op, { args: commitNamesArgs(oid, await firstParentOf(context, oid)) })), at)
}

/**
 * Refuses the details of what the folder's history does not hold. The history of a limited folder
 * joins commits that are not next to each other, so there the parent is any commit before this one.
 */
async function checkDetails({ context, at }: View, oid: string, parent: string | null): Promise<void> {
    if ((await commitAt(context, oid)) !== oid) throw new OperationError('bad-request')
    const parents = (await text(context, 'commit-details', { args: ['rev-parse', `${oid}^@`] })).split('\n').filter((line) => line !== '')
    if (at === null) {
        if (parent !== null && !parents.includes(parent)) throw new OperationError('bad-request')
        return
    }
    if (parent !== null && (await ask(context, 'merge-base', '--is-ancestor', parent, oid)) === null) throw new OperationError('bad-request')
    // A merge can join two lines that both touched the folder and change nothing in it itself. It is
    // the folder's when the history the folder has holds it.
    if (parents.length > 1) {
        if ((await text(context, 'commit-details', { args: lastInArgs(at, oid) })).trim() !== oid) throw new OperationError('limited')
        return
    }
    const own = parseNameStatus(await text(context, 'commit-details', { args: detailsArgs(oid, parents[0] ?? null, at) }))
    if (own.length === 0) throw new OperationError('limited')
}

async function details(view: View, request: GitRequest & { op: 'commit-details' }): Promise<GitResult<'commit-details'>> {
    const { context, at } = view
    const { op, oid, parent } = request
    await checkDetails(view, oid, parent)
    const files = parseNameStatus(await text(context, op, { args: detailsArgs(oid, parent, at) }))
    const message = (await text(context, op, { args: messageArgs(oid) })).trimEnd()
    return { oid, message, files, outside: at === null ? 0 : await changedOutside(context, op, oid, at) }
}

async function blob(context: GitContext, rev: string, path: string): Promise<GitResult<'blob'>> {
    // Nothing there at that commit: the file was added or removed since.
    const oid = await ask(context, 'rev-parse', '--verify', '--quiet', blobAt(rev, path))
    if (oid === null) return { kind: 'missing' }
    try {
        // A file that is there and cannot be read is not a file that is not there.
        const outcome = await runGit(context, { args: blobArgs(oid), maxBytes: GIT_BLOB_LIMIT + 1 })
        if (outcome.code !== 0) throw failure('blob', outcome)
        return blobOf(outcome.stdout)
    } catch (error) {
        if (error instanceof GitOutputTooLarge) return { kind: 'too-large' }
        throw error
    }
}

async function branches(context: GitContext): Promise<GitResult<'branches'>> {
    const refs = parseRefs(await text(context, 'branches', { args: [...REFS_ARGS] }))
    const local = refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name)
    // A remote's branch with none here: switching to it creates one that follows it.
    const remote = refs.filter((ref) => ref.kind === 'remote').map((ref) => ref.name.slice(ref.name.indexOf('/') + 1))
    return { current: await branchOf(context), names: [...new Set([...local, ...remote])].sort() }
}

const PUSH_DEFAULTS: Record<string, RepositoryFacts['pushDefault']> = { nothing: 'nothing', current: 'current', matching: 'current', upstream: 'upstream', tracking: 'upstream', simple: 'simple' }

/** What a write depends on. The remotes are the ones the settings name, so none is an address or an option. */
async function facts({ context, repository, settings }: View): Promise<RepositoryFacts> {
    const branch = await branchOf(context)
    const remotes = [...remoteNames(settings)].filter((name) => /^[A-Za-z0-9_][\w./-]*$/.test(name))
    // The last value of a setting wins, as Git has it.
    const value = (key: string) => settings.filter((setting) => setting.key === key).at(-1)?.value ?? null
    const ofBranch = (key: string) => (branch === null ? null : value(`branch.${branch}.${key}`))
    const remote = ofBranch('remote')
    const merge = ofBranch('merge')
    const choice = (text: string | null, words: Record<string, string>) => (text === null ? null : (words[text.toLowerCase()] ?? (isNo(text) ? 'no' : 'yes')))
    const pushRemote = ofBranch('pushremote') ?? value('remote.pushdefault')
    if (pushRemote !== null && !remotes.includes(pushRemote)) throw new OperationError('no-remote', `Git's settings push to ${pushRemote}, which is not a remote of this repository.`)
    return {
        hasCommits: (await commitAt(context, 'HEAD')) !== null,
        branch,
        followsMany: branch !== null && settings.filter((setting) => setting.key === `branch.${branch}.merge`).length > 1,
        upstream: remote !== null && (remote === '.' || remotes.includes(remote)) && merge?.startsWith('refs/heads/') ? { remote, branch: merge.slice('refs/heads/'.length) } : null,
        defaultRemote: remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null,
        pushRemote,
        pushDefault: PUSH_DEFAULTS[value('push.default')?.toLowerCase() ?? 'simple'] ?? 'simple',
        pullRebase: choice(ofBranch('rebase') ?? value('pull.rebase'), { merges: 'merges', m: 'merges' }) as RepositoryFacts['pullRebase'],
        pullFf: choice(value('pull.ff'), { only: 'only' }) as RepositoryFacts['pullFf'],
        pushRules: remotes.filter((name) => value(`remote.${name}.push`) !== null),
        operation: operationOf(repository.gitDir)?.kind ?? null,
    }
}

async function read(view: View, request: GitRequest): Promise<unknown> {
    switch (request.op) {
        case 'status':
            return status(view, request.ignored)
        case 'log':
            return log(view, request.limit)
        case 'commit-details':
            return details(view, request)
        case 'blob':
            return blob(view.context, request.rev, request.path)
        case 'branches':
            return branches(view.context)
        default:
            throw new OperationError('bad-request')
    }
}

/** Refuses a commit of a limited folder that would not be its own: something outside is staged, or was in the commit it replaces. */
async function checkCommit({ context, at }: View, op: GitOp, known: RepositoryFacts): Promise<void> {
    if (at === null || (op !== 'commit' && op !== 'amend')) return
    if (known.operation !== null) throw new OperationError('operation-limited')
    const staged = outsideCount(namesIn(await text(context, op, { args: stagedNamesArgs() })), at)
    if (staged > 0) throw new OperationError('staged-outside', '', [], staged)
    if (op === 'amend' && (await changedOutside(context, op, 'HEAD', at)) > 0) throw new OperationError('amend-outside')
}

/** Whether a setting is there and on. The last value wins, as Git has it. */
function isOn(settings: readonly Setting[], key: string): boolean {
    const last = settings.filter((setting) => setting.key === key).at(-1)
    return last !== undefined && !isNo(last.value)
}

/** Refuses to continue a rebase that the Git Bridge did not leave stopped as it is now (rebase.ts). */
function checkContinue({ repository, settings }: View, op: GitOp, known: RepositoryFacts, rebases: StoppedRebases): void {
    if (op !== 'continue' || known.operation !== 'rebase') return
    const now = rebaseFingerprint(repository.gitDir)
    if (now === null || rebases.stopped(repository.gitDir) !== now || !runsNoProgram(repository.gitDir, isOn(settings, 'commit.gpgsign'))) throw new OperationError('started-elsewhere')
}

/** Run something that can leave a rebase stopped, and keep the one it left, where it began it or went on with it. */
async function keepingStopped(view: View, op: GitOp, rebases: StoppedRebases, work: () => Promise<void>): Promise<void> {
    const { gitDir } = view.repository
    const before = rebaseFingerprint(gitDir)
    try {
        await work()
    } finally {
        const after = rebaseFingerprint(gitDir)
        const held = rebases.stopped(gitDir)
        const own = op === 'continue' || before === null ? after : before === after ? held : null
        if (own !== held) await rebases.setStopped(gitDir, own)
    }
}

async function runAll(view: View, op: GitOp, commands: GitCommand[] | NothingToRun): Promise<void> {
    if (!Array.isArray(commands)) throw new OperationError(commands.refused, commands.detail ?? '', commands.names ?? [])
    for (const command of commands) await text(view.context, op, command)
}

/** What a pull joins: the followed branch as this repository keeps it, or where it keeps none, the commit just fetched. */
async function followed(context: GitContext, { upstream }: RepositoryFacts): Promise<string> {
    if ((await runGit(context, { args: upstreamArgs() })).code === 0) return UPSTREAM
    if (upstream === null || upstream.remote === '.') throw new OperationError('no-upstream')
    // Left out of what the remote's settings fetch, or gone from it.
    const fetched = await runGit(context, fetchOneCommand(upstream))
    if (fetched.code !== 0) throw /couldn't find remote ref/.test(fetched.stderr) ? new OperationError('no-upstream') : failure('pull', fetched)
    return (await text(context, 'pull', { args: ['rev-parse', '--verify', 'FETCH_HEAD^{commit}'] })).trim()
}

/** How far the branch and what it is joined with are apart. Before the first commit there is nothing to count. */
async function apart(context: GitContext, hasCommits: boolean, to: string): Promise<{ ahead: number; behind: number }> {
    if (!hasCommits) return { ahead: 0, behind: 1 }
    const [ahead, behind] = (await text(context, 'pull', { args: apartArgs(to) })).trim().split(/\s+/).map(Number)
    return { ahead, behind }
}

/**
 * Fetch, then look again at what the person approved, then join. A fetch takes as long as the network
 * does, and `git pull` would join the histories with whatever the settings had come to be by then.
 */
async function pull(view: View, known: RepositoryFacts, justBefore: () => Promise<View>, rebases: StoppedRebases): Promise<void> {
    const fetch = writeCommands({ op: 'pull', folder: '' }, known)
    await runAll(await justBefore(), 'pull', fetch)
    const fetched = await justBefore()
    const settled = await facts(fetched)
    const to = await followed(fetched.context, settled)
    const { ahead, behind } = await apart(fetched.context, settled.hasCommits, to)
    const commands = pullCommands(settled, ahead, behind, to)
    const now = await justBefore()
    const join = () => runAll(now, 'pull', commands)
    // Only a rebase leaves one, so one that is there after a merge is not the Git Bridge's.
    if (Array.isArray(commands) && commands[0]?.args[0] === 'rebase') await keepingStopped(now, 'pull', rebases, join)
    else await join()
}

/**
 * A write: its checks, then the last look (`justBefore`), then its commands. Nothing that starts a
 * process comes between the last look and the command.
 */
async function write(view: View, request: GitRequest, rebases: StoppedRebases, justBefore: () => Promise<View>): Promise<null> {
    const { op } = request
    const known = await facts(view)
    await checkCommit(view, op, known)
    checkContinue(view, op, known, rebases)
    if (op === 'stage') await checkStaged(view.context, view.repository, request.paths)
    if (op === 'pull') return pull(view, known, justBefore, rebases).then(() => null)
    const commands = writeCommands(request as Parameters<typeof writeCommands>[0], known)
    const looked = await justBefore()
    const run = () => runAll(looked, op, commands)
    if (op === 'continue' || op === 'abort') await keepingStopped(looked, op, rebases, run)
    else await run()
    return null
}

/** Refuses when the repository's settings or hooks are not the ones the person approved, and says so in the terminal. */
async function checkApproved(folder: Folder, repository: Repository, options: OperationOptions): Promise<{ context: GitContext; now: Snapshot }> {
    const now = await snapshot(contextOf(folder, repository, options), repository, folder.hooks)
    if (!options.approved(folder, now)) throw new OperationError('not-approved')
    return { context: contextOf(folder, repository, options, now.settingsHooks.map(({ name }) => name)), now }
}

const willRun = (hooks: readonly SettingsHook[], runs: ReadonlySet<string>) => hooks.filter((hook) => hook.enabled && hook.events.some((event) => runs.has(event))).map(({ name }) => name)

/** Refuses when the operation would run a hook and hooks are off for the folder. */
async function checkHooks(context: GitContext, folder: Folder, op: GitOp, now: Snapshot): Promise<void> {
    if (folder.hooks) return
    const runs = new Set(hooksOf(op))
    if (runs.size === 0) return
    const found = [...(await presentHooks(context)).filter((name) => runs.has(name)), ...willRun(now.settingsHooks, runs)]
    if (found.length > 0) throw new OperationError('hooks-off', '', found)
}

export interface Operations {
    run(folder: Folder, request: GitRequest): Promise<unknown>
}

/** Carries requests out, one write at a time for each repository. */
export function createOperations(options: OperationOptions): Operations {
    const writing = new Map<string, Promise<unknown>>()

    /** Wait for the writes before this one. A failed one does not stop the next. */
    function inTurn<T>(repository: string, work: () => Promise<T>): Promise<T> {
        const turn = (writing.get(repository) ?? Promise.resolve()).then(work, work)
        const settled = turn.catch(() => {})
        writing.set(repository, settled)
        void settled.then(() => {
            if (writing.get(repository) === settled) writing.delete(repository)
        })
        return turn
    }

    /** Folders whose settings changed while a write was checked or ran, served no more until the Git Bridge starts again. */
    const withdrawn = new Set<string>()

    function withdraw(folder: Folder, what: Difference): OperationError {
        if (!withdrawn.has(folder.id)) {
            withdrawn.add(folder.id)
            options.print(`\nThe Git settings or hooks of ${forTerminal(folder.path)} changed while EtherPK was running Git there:`)
            for (const line of describeDifference(what)) options.print(line)
            options.print('The Git Bridge stopped serving the folder. Look at its Git settings and hooks, then start the Git Bridge again to serve it.')
        }
        return new OperationError('withdrawn')
    }

    async function carryOut(folder: Folder, request: GitRequest): Promise<unknown> {
        if (withdrawn.has(folder.id)) throw new OperationError('withdrawn')
        if (process.platform === 'win32' && !pathsOf(request).every(isWindowsSafePath)) throw new OperationError('bad-request')
        const repository = await repositoryOf(folder, options)
        if (repository === null) throw new OperationError('no-repository', NO_REPOSITORY)
        const at = isLimited(folder, repository) ? repository.prefix : null
        if (at !== null && refusedByLimit(request, at)) throw new OperationError('limited')
        const approved = async (): Promise<{ view: View; now: Snapshot }> => {
            const { context, now } = await checkApproved(folder, repository, options)
            return { view: { context, repository, settings: now.all, at }, now }
        }
        if (!isWrite(request.op)) return read((await approved()).view, request)
        // In the turn, so a write before this one cannot change what was checked.
        return inTurn(repository.commonDir, async () => {
            const { view, now: checked } = await approved()
            await checkHooks(view.context, folder, request.op, checked)
            // Neither goes into a repository inside this one.
            if (request.op !== 'fetch' && request.op !== 'push') await checkNested(view.context, repository)
            let looked = checked
            /** The last look before a command: the settings are as they were checked, and the command is given them. */
            const justBefore = async (): Promise<View> => {
                const now = await snapshot(contextOf(folder, repository, options), repository, folder.hooks)
                const changed = difference(checked.approval, now)
                if (changed !== null) throw withdraw(folder, changed)
                looked = now
                const context = contextOf(folder, repository, options, now.settingsHooks.map(({ name }) => name), pinnedPrograms(now.all))
                return { context, repository, settings: now.all, at }
            }
            try {
                return await write(view, request, options.rebases, justBefore)
            } finally {
                // A change while it ran ends the folder's service at once, and not at the next request.
                const after = await snapshot(contextOf(folder, repository, options), repository, folder.hooks).catch(() => null)
                const changed = after === null ? null : difference(looked.approval, after)
                if (changed !== null) withdraw(folder, changed)
            }
        })
    }

    /** A log that cannot be written must not say that what was done was not. */
    function note(line: string): void {
        try {
            options.log(line)
        } catch (error) {
            console.error(`etherpk-mcp git: the log could not be written: ${error instanceof Error ? error.message : String(error)}`)
        }
    }

    return {
        async run(folder, request) {
            let outcome = 'done'
            try {
                return await carryOut(folder, request)
            } catch (error) {
                const wire = toOperationError(error)
                outcome = wire.code
                throw wire
            } finally {
                if (isWrite(request.op)) note(`${new Date().toISOString()} ${request.op} ${forTerminal(folder.path)} ${outcome}`)
            }
        },
    }
}

export function toOperationError(error: unknown): OperationError {
    if (error instanceof OperationError) return error
    if (error instanceof GitTimeout) return new OperationError('timeout', error.message)
    if (error instanceof GitFolderMissing) return new OperationError('folder-missing')
    if (error instanceof GitMissing) return new OperationError('git-missing', error.message)
    return new OperationError('failed', error instanceof Error ? error.message : String(error))
}
