/**
 * The Git session of an open folder: which source answers, the status on screen, the one operation
 * that can run, and the [[Git Bridge]]'s connection. Plain state and a change callback, so its
 * ordering is tested in Node (git-session-core.test.ts) and modelled (`spec/git-session`).
 *
 * The rules of the ordering:
 *
 * - An answer is shown only if it was asked for after the last one shown, and after the last write
 *   finished. A slow status from before a commit never replaces the one after it.
 * - One status is read at a time, and one more waits for it, however many are asked for.
 * - One operation runs at a time. Another asked for meanwhile is refused. Only the operation itself
 *   says it has finished: the Git Bridge can stop and come back while one still waits.
 * - Before an operation that moves files in the folder, unsaved edits are saved, and a file whose
 *   save is in conflict stops it.
 */
import { type GitErrorCode, type GitOp, type GitRequest, type GitStatus, type Refusal, type ServedFolder, type FolderProbe, GIT_BRIDGE_MAX_PATHS, sameProbe } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { ANOTHER_RUNS, BRIDGE_NOT_CONNECTED, describeFailure, notSaved, notSent, partDone } from './errors'
import { type ConnectOutcome, GitBridgeFailure, type BridgeConnection, BridgeGone } from './bridge/connection'
import type { BridgeMemory } from './bridge/bridge-memory'
import { servedLabel } from './model'
import { type GitReadSource, ReaderError, type ReaderRefusal } from './source'

/** What the Git Bridge is to this folder. */
export type BridgeState =
    /** Not connected, and not asked to be. */
    | { kind: 'off' }
    | { kind: 'connecting' }
    /** Serving this folder. `label` says which of its folders this is. */
    | { kind: 'connected'; hooks: boolean; label: string }
    /** Connected, and none of its folders is this one. */
    | { kind: 'not-served' }
    /** More than one of its folders looks like this one. */
    | { kind: 'choose'; folders: readonly ServedFolder[] }
    /** It was connected, and stopped. */
    | { kind: 'stopped' }

export type ConnectProblem = 'unreachable' | Refusal

export interface GitSessionState {
    /**
     * `reading` until the first answer. `none` where there is no repository. `out-of-reach` where the
     * browser finds none and the Git Bridge has not said there is none: the folder can be inside one.
     */
    phase: 'reading' | 'none' | 'out-of-reach' | 'unavailable' | 'ready'
    /** Why the browser cannot read it, in `unavailable`. */
    unavailable: ReaderRefusal | null
    status: GitStatus | null
    bridge: BridgeState
    /** Why the last try to connect did not. */
    problem: ConnectProblem | null
    /** The operation running. */
    running: GitOp | null
    /** What the last operation was refused with. */
    error: string | null
    /** Why the repository could not be read, until it is. */
    readError: string | null
    /** Goes up whenever the history may have changed. */
    epoch: number
}

export const NOTHING_READ: GitSessionState = { phase: 'reading', unavailable: null, status: null, bridge: { kind: 'off' }, problem: null, running: null, error: null, readError: null, epoch: 0 }

/** A write, less the folder, which the session fills in. */
export type GitAction = GitRequest extends infer R ? (R extends GitRequest ? Omit<R, 'folder'> : never) : never

/** Why an operation did not go through: the words for it, and the Git Bridge's code when it gave one. */
export interface GitFailure {
    words: string
    code: GitErrorCode | null
}

export interface GitSessionHost {
    /** What the folder is kept under on this device. */
    id: string
    probe(): Promise<FolderProbe>
    /** What the file at `path`, from the top of the folder, holds, or null when it is not there: how the Git Bridge's mark is read. */
    readMark(path: string): Promise<string | null>
    /** Save what is unsaved. Resolves with the reason an operation that moves files must not start, or null. */
    settle(): Promise<string | null>
    /** The folder's files may have changed: look at them again. */
    changed(): void
}

export interface GitSessionOptions {
    host: GitSessionHost
    /** The browser's reader, or null where the folder cannot be read that way. */
    reader: GitReadSource | null
    memory: BridgeMemory
    connect(port: number, by: { token: string } | { code: string }): Promise<ConnectOutcome>
    onChange(state: GitSessionState): void
    now?: () => number
}

export interface GitSession {
    readonly state: GitSessionState
    start(): void
    /** Read the status again. With `history`, whatever shows the history reads it again too. */
    refresh(options?: { history?: boolean }): Promise<void>
    /** Connect again with the token kept, if there is one and no line serves the folder. Quiet when it fails. */
    reconnect(): Promise<void>
    pair(code: string, port: number): Promise<void>
    chooseFolder(id: string): void
    disconnect(): void
    /** Run an operation. Resolves with whether it was done. Why it was not is in the state. */
    run(action: GitAction): Promise<boolean>
    /** Run an operation for a dialog, which shows why it was not done itself. Resolves with that, or null. */
    ask(action: GitAction): Promise<GitFailure | null>
    /** The branches there are to switch to. Rejects when they could not be read. */
    branches(): Promise<{ current: string | null; names: string[] }>
    dismissError(): void
    /** The port the Git Bridge was last reached on. */
    port(): number
    /** Where the views read history, commits and files from. */
    source(): GitReadSource
    dispose(): void
}

/** The operations that change files in the folder, so that unsaved edits come first. */
const MOVES_FILES = new Set<GitOp>(['discard', 'switch', 'create-branch', 'pull', 'continue', 'abort', 'stage', 'commit', 'amend'])
/** The operations that change no commit and no branch, so the history is as it was. */
const LEAVES_HISTORY = new Set<GitOp>(['stage', 'unstage', 'discard'])
/** Paths in groups the protocol takes in one request. */
function inGroups(paths: readonly string[]): string[][] {
    return Array.from({ length: Math.ceil(paths.length / GIT_BRIDGE_MAX_PATHS) }, (_, at) => paths.slice(at * GIT_BRIDGE_MAX_PATHS, (at + 1) * GIT_BRIDGE_MAX_PATHS))
}

/** One request for each group of paths the protocol takes at once. */
function requestsOf(action: GitAction, id: string): GitRequest[] {
    if (action.op === 'stage' || action.op === 'unstage') return inGroups(action.paths).map((paths) => ({ op: action.op, paths, folder: id }))
    if (action.op !== 'discard') return [{ ...action, folder: id } as GitRequest]
    const [tracked, untracked] = [inGroups(action.tracked), inGroups(action.untracked)]
    return Array.from({ length: Math.max(tracked.length, untracked.length) }, (_, at): GitRequest => ({ op: 'discard', tracked: tracked[at] ?? [], untracked: untracked[at] ?? [], folder: id }))
}

/** How many paths a request names. */
function pathsIn(request: GitRequest): number {
    if (request.op === 'discard') return request.tracked.length + request.untracked.length
    return request.op === 'stage' || request.op === 'unstage' ? request.paths.length : 0
}
const pathsInAll = (requests: readonly GitRequest[]) => requests.reduce((sum, each) => sum + pathsIn(each), 0)

/** What a status shows of the commits and the branches, to compare with another's. */
function historyOf({ head, branch, upstream }: GitStatus): string {
    return JSON.stringify([head, branch, upstream && [upstream.name, upstream.ahead, upstream.behind, upstream.gone]])
}

/** How long after one quiet try to connect the next may come. */
const RETRY_MS = 5_000

export function createGitSession(options: GitSessionOptions): GitSession {
    const { host, reader, memory, now = Date.now } = options
    let state = NOTHING_READ
    let connection: BridgeConnection | null = null
    let folder: string | null = null
    let disposed = false
    /** Reads are numbered as they are asked for. */
    let asked = 0
    /** The newest read on screen, and the newest asked for when a write last finished: older ones are dropped. */
    let shown = 0
    /** The history may have changed, and the next status shown says so. */
    let historyMoved = false
    let lastTry = -Infinity
    /** Goes up with each connection tried, so an answer to an older one is dropped. */
    let attempt = 0
    let trying = false
    /** A Git Bridge was connected since the folder was opened. */
    let met = false
    /** The Git Bridge said the folder is in no repository, and has not shown one since. */
    let saidNone = false

    function set(change: Partial<GitSessionState>): void {
        if (disposed) return
        state = { ...state, ...change }
        // That the browser found none is no more than that once a Git Bridge could know better.
        if (state.phase === 'none' || state.phase === 'out-of-reach') state.phase = nothingFound()
        options.onChange(state)
    }

    const nothingFound = () => (!saidNone && (met || memory.inside(host.id)) ? 'out-of-reach' : 'none')

    const bridgeSource = (line: BridgeConnection, id: string): GitReadSource => ({
        status: () => line.request({ op: 'status', folder: id, ignored: true }),
        log: (limit) => line.request({ op: 'log', folder: id, limit }),
        commitDetails: (oid, parent) => line.request({ op: 'commit-details', folder: id, oid, parent }),
        blob: (rev, path) => line.request({ op: 'blob', folder: id, rev: rev as 'HEAD', path }),
    })
    const none: GitReadSource = {
        status: () => Promise.reject(new ReaderError('none')),
        log: () => Promise.reject(new ReaderError('none')),
        commitDetails: () => Promise.reject(new ReaderError('none')),
        blob: () => Promise.reject(new ReaderError('none')),
    }
    const fromFolder = reader ?? none
    const source = (): GitReadSource => (connection && folder !== null ? bridgeSource(connection, folder) : fromFolder)

    // --- reading the status ---------------------------------------------------------------------

    /** Show a status. `stillWrong` is why the Git Bridge would not answer, when the browser did instead. */
    function show(read: number, status: GitStatus, stillWrong: string | null = null): void {
        if (read <= shown) return
        shown = read
        const moved = historyMoved || state.status === null || historyOf(state.status) !== historyOf(status)
        historyMoved = false
        set({ phase: 'ready', unavailable: null, status, readError: stillWrong, epoch: state.epoch + (moved ? 1 : 0) })
    }

    function showRefusal(read: number, reason: ReaderRefusal, readError: string | null = null): void {
        if (read <= shown) return
        shown = read
        set(reason === 'none' ? { phase: nothingFound(), unavailable: null, status: null, readError } : { phase: 'unavailable', unavailable: reason, status: null, readError })
    }

    /** The Git Bridge would not answer. What the browser can read is shown meanwhile, with why. */
    async function showFromFolder(read: number, words: string): Promise<void> {
        try {
            show(read, await fromFolder.status(), words)
        } catch (error) {
            // What was last read stays on screen, rather than nothing.
            if (state.status === null) showRefusal(read, error instanceof ReaderError ? error.reason : 'unreadable', words)
            else if (read > shown) set({ readError: words })
        }
    }

    async function readFailed(read: number, error: unknown): Promise<void> {
        // Its line closed, which starts a read of its own.
        if (error instanceof BridgeGone) return
        if (error instanceof ReaderError) return showRefusal(read, error.reason)
        if (read <= shown) return
        if (!(error instanceof GitBridgeFailure)) return showRefusal(read, 'unreadable', describeFailure('status', error))
        if (error.error.code !== 'no-repository') return showFromFolder(read, describeFailure('status', error))
        saidNone = true
        memory.setInside(host.id, false)
        showRefusal(read, 'none')
    }

    async function read(): Promise<void> {
        const mine = ++asked
        const line = connection !== null && folder !== null ? connection : null
        try {
            const status = await source().status()
            if (line !== null && line === connection) {
                saidNone = false
                memory.setInside(host.id, status.prefix !== '')
            }
            show(mine, status)
        } catch (error) {
            await readFailed(mine, error)
        }
    }

    let reading: Promise<void> | null = null
    let waiting: Promise<void> | null = null
    /** The Git Bridge answers now: a read of the folder, which can be slow, is not waited for. */
    function newSource(): void {
        reading = waiting = null
    }

    function refresh({ history = false } = {}): Promise<void> {
        if (disposed) return Promise.resolve()
        historyMoved ||= history
        if (reading === null) {
            const mine: Promise<void> = read().finally(() => {
                if (reading === mine) reading = null
            })
            reading = mine
            return mine
        }
        if (waiting !== null) return waiting
        const next: Promise<void> = reading.then(() => {
            if (waiting !== next) return
            waiting = null
            return refresh()
        })
        waiting = next
        return next
    }

    // --- the Git Bridge -------------------------------------------------------------------------

    function drop(): BridgeConnection | null {
        const line = connection
        connection = null
        folder = null
        return line
    }

    function take(line: BridgeConnection): void {
        connection = line
        folder = null
        met = true
        line.onClose(() => {
            if (connection !== line) return
            drop()
            set({ bridge: { kind: 'stopped' }, readError: null })
            void refresh()
        })
    }

    function serve(served: ServedFolder, among: readonly ServedFolder[]): void {
        folder = served.id
        newSource()
        historyMoved = true
        set({ bridge: { kind: 'connected', hooks: served.hooks, label: servedLabel(served, among) }, error: null, readError: null })
        void refresh()
    }

    /**
     * Whether the served folder is the one open here and not a copy that looks the same: the Git
     * Bridge writes a mark into it, and the folder open here must hold it. Null when no mark could be
     * written or read, which proves nothing either way.
     */
    async function holdsMark(line: BridgeConnection, folder: ServedFolder): Promise<boolean | null> {
        try {
            const { path, value } = await line.request({ op: 'mark', folder: folder.id })
            return (await host.readMark(path)) === value
        } catch (error) {
            console.warn(`[git] the Git Bridge's mark for ${folder.name} could not be written or read`, error)
            return null
        } finally {
            // Gone before anything reads the folder's status, which would list it.
            await line.request({ op: 'unmark', folder: folder.id }).catch(() => {})
        }
    }

    async function match(line: BridgeConnection): Promise<void> {
        const probe = await host.probe()
        if (connection !== line) return
        const alike = line.folders.filter((each) => sameProbe(each.probe, probe))
        if (alike.length === 0) return set({ bridge: { kind: 'not-served' } })
        const held: Array<boolean | null> = []
        for (const folder of alike) held.push(await holdsMark(line, folder))
        if (connection !== line) return
        const proven = alike.find((_, at) => held[at] === true)
        if (proven) return serve(proven, line.folders)
        const unproven = alike.filter((_, at) => held[at] === null)
        if (unproven.length === 0) return set({ bridge: { kind: 'not-served' } })
        // No mark either way: the person says which, and is not asked again.
        const chosen = unproven.find((each) => each.id === memory.chosen(host.id))
        if (chosen) return serve(chosen, line.folders)
        set({ bridge: { kind: 'choose', folders: unproven } })
    }

    /** A try that did not connect. Quiet when the Git Bridge is simply not running and nobody asked. */
    function notConnected(outcome: Exclude<ConnectOutcome, { kind: 'open' }>, by: { token: string } | { code: string }, before: BridgeState, quiet: boolean): void {
        const reason = outcome.kind === 'refused' ? outcome.reason : 'unreachable'
        const bridge: BridgeState = before.kind === 'stopped' ? before : { kind: 'off' }
        if (reason !== 'token') return set({ bridge, problem: quiet && reason === 'unreachable' ? null : reason })
        // Another tab paired meanwhile: its token is the one to try next.
        if ('token' in by && memory.token() !== by.token) return set({ bridge, problem: null })
        // The token is not one the Git Bridge gave: it was unpaired there, and a new code is needed.
        memory.forget()
        set({ bridge, problem: 'token' })
    }

    async function connected(line: BridgeConnection): Promise<void> {
        const old = connection
        take(line)
        old?.close()
        try {
            await match(line)
        } catch (error) {
            console.error('[git] the folder could not be compared with the Git Bridge\'s folders', error)
            if (connection === line) set({ bridge: { kind: 'not-served' } })
        }
    }

    async function connectBy(port: number, by: { token: string } | { code: string }, quiet: boolean): Promise<void> {
        const mine = ++attempt
        lastTry = now()
        trying = true
        const before = state.bridge
        // A quiet try leaves what is said of the Git Bridge on screen until there is something else to say.
        const said = quiet && (before.kind === 'stopped' || before.kind === 'not-served')
        set({ bridge: said ? before : { kind: 'connecting' }, problem: null })
        const outcome = await options.connect(port, by)
        const overtaken = disposed || mine !== attempt
        if (!overtaken) trying = false
        if (outcome.kind !== 'open') return overtaken ? undefined : notConnected(outcome, by, before, quiet)
        if (overtaken) return outcome.connection.close()
        if (outcome.token !== null) memory.keep(outcome.token, port)
        await connected(outcome.connection)
    }

    async function reconnect(): Promise<void> {
        const token = memory.token()
        if (disposed || token === null || trying || now() - lastTry < RETRY_MS) return
        if (connection !== null) {
            // The folder changed while it was compared, or the Git Bridge has this folder now.
            if (state.bridge.kind !== 'not-served') return
            drop()?.close()
        }
        await connectBy(memory.port(), { token }, true)
    }

    // --- operations -----------------------------------------------------------------------------

    /** Why unsaved edits stop an operation, or null. */
    async function unsettled(op: GitOp): Promise<string | null> {
        if (!MOVES_FILES.has(op)) return null
        try {
            return await host.settle()
        } catch (error) {
            console.error('[git] edits could not be saved before an operation', error)
            return notSaved(op)
        }
    }

    /** Save what is unsaved, then send the operation. Resolves with why it did not go through, or null. */
    async function carryOut(line: BridgeConnection, id: string, action: GitAction): Promise<GitFailure | null> {
        const stopped = await unsettled(action.op)
        if (stopped !== null) return { words: stopped, code: null }
        if (connection !== line) return { words: notSent(action.op), code: null }
        const requests = requestsOf(action, id)
        for (const [at, request] of requests.entries()) {
            try {
                await line.request(request)
            } catch (error) {
                const { done, doing } = at === 0 ? { done: '', doing: undefined } : partDone(action.op, pathsInAll(requests.slice(0, at)), pathsInAll(requests))
                return { words: `${done}${describeFailure(action.op, error, doing)}`, code: error instanceof GitBridgeFailure ? error.error.code : null }
            }
        }
        return null
    }

    async function perform(action: GitAction, keepError: boolean): Promise<GitFailure | null> {
        if (connection === null || folder === null) return { words: BRIDGE_NOT_CONNECTED, code: null }
        if (state.running !== null) return { words: ANOTHER_RUNS, code: null }
        set({ running: action.op, error: null })
        const failure = await carryOut(connection, folder, action)
        if (disposed) return failure
        // A read asked for before now may be of the repository as it was.
        shown = Math.max(shown, asked)
        set({ running: null, error: keepError ? (failure?.words ?? null) : null })
        host.changed()
        await refresh({ history: !LEAVES_HISTORY.has(action.op) })
        return failure
    }

    return {
        get state() {
            return state
        },
        start() {
            void refresh()
            void reconnect()
        },
        refresh,
        reconnect,
        pair: (code, port) => connectBy(port, { code }, false),
        chooseFolder(id) {
            const folders = connection?.folders ?? []
            const served = folders.find((each) => each.id === id)
            if (!served) return
            memory.choose(host.id, id)
            serve(served, folders)
        },
        disconnect() {
            attempt++
            trying = false
            memory.forget()
            drop()?.close()
            set({ bridge: { kind: 'off' }, problem: null, error: null, readError: null })
            void refresh()
        },
        run: async (action) => (await perform(action, true)) === null,
        ask: (action) => perform(action, false),
        branches() {
            if (connection === null || folder === null) return Promise.reject(new BridgeGone('The Git Bridge is not connected.'))
            return connection.request({ op: 'branches', folder })
        },
        dismissError: () => set({ error: null }),
        port: () => memory.port(),
        source,
        dispose() {
            disposed = true
            attempt++
            drop()?.close()
        },
    }
}
