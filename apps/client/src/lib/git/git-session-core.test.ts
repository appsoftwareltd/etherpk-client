import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FolderProbe, GitBridgeError, GitRequest, GitStatus, ServedFolder } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type GitAction, type GitSessionState, createGitSession } from './git-session-core'
import { type ConnectOutcome, GitBridgeFailure, type BridgeConnection, BridgeGone } from './bridge/connection'
import { createBridgeMemory } from './bridge/bridge-memory'
import { type GitReadSource, ReaderError } from './source'

const PROBE: FolderProbe = { names: 'n', files: { 'a.md': 'h' } }
const served = (id: string, probe = PROBE, hooks = false): ServedFolder => ({ id, name: id, hooks, probe, parent: null, number: 1 })
const status = (head: string): GitStatus => ({ branch: 'main', head, upstream: null, changes: [], ignored: [], nested: [], operation: null, prefix: '', limit: null, truncated: false })
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

interface Asked {
    request: GitRequest
    resolve(result: unknown): void
    reject(error: Error): void
}

/** A Git Bridge whose answers the test gives, one at a time. */
function fakeBridge(folders: ServedFolder[], markFails = false) {
    const asked: Asked[] = []
    const closers: Array<() => void> = []
    let closed = false
    /** As the line does: what waits is rejected, and then whoever listens is told. */
    const end = (disconnected: boolean) => {
        if (closed) return
        closed = true
        for (const each of asked.splice(0)) each.reject(new BridgeGone('closed', disconnected))
        for (const each of closers) each()
    }
    /** The marks it wrote, by folder, and what was asked of it about them. */
    const marks: string[] = []
    const connection: BridgeConnection = {
        folders,
        request: (request) => {
            if (closed) return Promise.reject(new BridgeGone('closed')) as never
            // A mark is answered at once: the value says which served folder it was written into.
            if (request.op === 'mark' || request.op === 'unmark') {
                marks.push(`${request.op} ${request.folder}`)
                if (markFails) return Promise.reject(new GitBridgeFailure({ code: 'failed', detail: 'read-only', names: [], count: null })) as never
                return Promise.resolve(request.op === 'mark' ? { path: '.etherpk-folder-check', value: `mark-of-${request.folder}` } : null) as never
            }
            return new Promise((resolve, reject) => asked.push({ request, resolve: resolve as (result: unknown) => void, reject })) as never
        },
        onClose: (listener) => void closers.push(listener),
        close: () => end(true),
    }
    return {
        connection,
        asked,
        marks,
        isClosed: () => closed,
        stop: () => end(false),
        ops: () => asked.map((each) => each.request.op),
        take(op: string): Asked {
            const at = asked.findIndex((each) => each.request.op === op)
            if (at < 0) throw new Error(`no ${op} was asked for: ${asked.map((each) => each.request.op).join()}`)
            return asked.splice(at, 1)[0]
        },
    }
}

function setup(options: { folders?: ServedFolder[]; token?: string | null; reader?: Partial<GitReadSource> | null; outcome?: () => ConnectOutcome | Promise<ConnectOutcome>; settle?: () => Promise<string | null>; probe?: () => Promise<FolderProbe>; readMark?: (path: string) => Promise<string | null>; markFails?: boolean } = {}) {
    const lines = [fakeBridge(options.folders ?? [served('here')], options.markFails)]
    const bridge = lines[0]
    let connections = 0
    const store = new Map<string, string>()
    const memory = createBridgeMemory({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) })
    if (options.token !== null) memory.keep(options.token ?? 'token', 47_180)
    const states: GitSessionState[] = []
    const changed: number[] = []
    let clock = 0
    const connects: unknown[] = []
    const session = createGitSession({
        // The folder open here is the served folder `here`, unless a test says another.
        host: { id: 'here', probe: options.probe ?? (async () => PROBE), readMark: options.readMark ?? (async () => 'mark-of-here'), settle: options.settle ?? (async () => null), changed: () => void changed.push(1) },
        reader: options.reader === null ? null : ({ status: async () => status('from-reader'), ...options.reader } as GitReadSource),
        memory,
        connect: async (port, by) => {
            connects.push({ port, ...by })
            if (options.outcome) return options.outcome()
            // The Git Bridge back again is a new line.
            if (connections > 0) lines.push(fakeBridge(options.folders ?? [served('here')], options.markFails))
            return { kind: 'open', connection: lines[connections++].connection, token: 'code' in by ? 'fresh' : null }
        },
        onChange: (state) => void states.push(state),
        now: () => clock,
    })
    return { session, bridge, lines, memory, states, changed, connects, pass: (ms: number) => (clock += ms) }
}
async function connected(options: Parameters<typeof setup>[0] = {}) {
    const at = setup(options)
    at.session.start()
    await turn()
    at.bridge.take('status').resolve(status('first'))
    await turn()
    return at
}

describe('which source answers', () => {
    it('is the browser\'s reader with nothing paired, and operations cannot run', async () => {
        const { session, connects } = setup({ token: null })
        session.start()
        await turn()
        expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'from-reader' }, bridge: { kind: 'off' } })
        expect(connects).toEqual([])
        expect(await session.run({ op: 'commit', message: 'x' })).toBe(false)
        expect(await session.ask({ op: 'commit', message: 'x' })).toEqual({ words: 'EtherPK is no longer connected to the Git Bridge. Connect the Git Bridge, then try again.', code: null })
    })

    it('is the Git Bridge once it serves the folder', async () => {
        const { session } = await connected({ folders: [served('other', { names: 'z', files: {} }), served('here', PROBE, true)] })
        expect(session.state).toMatchObject({ status: { head: 'first' }, bridge: { kind: 'connected', hooks: true, label: 'here' } })
    })

    it('goes back to the reader when the Git Bridge stops, and says so', async () => {
        const { session, bridge, pass } = await connected()
        const running = session.run({ op: 'fetch' })
        await turn()
        bridge.stop()
        expect(await running).toBe(false)
        await turn()
        expect(session.state).toMatchObject({ bridge: { kind: 'stopped' }, running: null, status: { head: 'from-reader' } })
        expect(session.state.error).toContain('stopped before it answered')
        pass(10_000)
        await session.reconnect()
        expect(session.state.bridge.kind).toBe('connected')
    })

    it('says there is no repository, or why the browser cannot read it', async () => {
        for (const [reason, expected] of [['none', { phase: 'none' }], ['worktree', { phase: 'unavailable', unavailable: 'worktree' }]] as const) {
            const { session } = setup({ token: null, reader: { status: () => Promise.reject(new ReaderError(reason)) } })
            session.start()
            await turn()
            expect(session.state).toMatchObject(expected)
        }
        const { session, bridge } = setup({ reader: { status: () => Promise.reject(new ReaderError('worktree')) } })
        session.start()
        await turn()
        bridge.take('status').reject(new GitBridgeFailure({ code: 'no-repository', detail: '', names: [], count: null }))
        await turn()
        expect(session.state).toMatchObject({ phase: 'none', error: null })
    })

    it('shows what the browser can read while the Git Bridge waits for an approval', async () => {
        const { session, bridge } = setup()
        session.start()
        await turn()
        bridge.take('status').reject(new GitBridgeFailure({ code: 'not-approved', detail: '', names: [], count: null }))
        await turn()
        expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'from-reader' }, error: null })
        expect(session.state.readError).toContain('To allow the change, type approve and the number')
    })
})

describe('matching the folder', () => {
    it('serves a folder that looks the same only when the mark the Git Bridge writes there is in the folder open here', async () => {
        const copy = setup({ readMark: async () => null })
        copy.session.start()
        await turn()
        expect(copy.session.state.bridge).toEqual({ kind: 'not-served' })
        expect(copy.bridge.marks).toEqual(['mark here', 'unmark here'])
        // Nothing is asked of a folder that is not this one.
        expect(copy.bridge.ops()).toEqual([])

        const { session, bridge } = setup({ folders: [served('one'), served('two')], readMark: async (path) => (path === '.etherpk-folder-check' ? 'mark-of-two' : null) })
        session.start()
        await turn()
        expect(session.state.bridge).toMatchObject({ kind: 'connected', label: 'two' })
        expect(bridge.take('status').request).toMatchObject({ folder: 'two' })
    })

    it('asks when two look alike and the mark cannot be written, and remembers the answer', async () => {
        const { session, bridge, memory } = setup({ folders: [served('one'), served('two')], markFails: true })
        session.start()
        await turn()
        expect(session.state.bridge).toMatchObject({ kind: 'choose', folders: [{ id: 'one' }, { id: 'two' }] })
        session.chooseFolder('two')
        expect(bridge.take('status').request).toMatchObject({ folder: 'two' })
        expect(memory.chosen('here')).toBe('two')
        session.chooseFolder('not one of them')
        expect(session.state.bridge.kind).toBe('connected')
    })

    it('asks about one folder that looks the same when the mark cannot be written', async () => {
        const { session } = setup({ markFails: true })
        session.start()
        await turn()
        expect(session.state.bridge).toMatchObject({ kind: 'choose', folders: [{ id: 'here' }] })
    })

    it('says when none is this folder', async () => {
        const { session } = setup({ folders: [served('other', { names: 'n', files: { 'a.md': 'different' } })] })
        session.start()
        await turn()
        expect(session.state.bridge).toEqual({ kind: 'not-served' })
    })
})

describe('pairing', () => {
    it('keeps the token a code was swapped for', async () => {
        const { session, memory, connects } = setup({ token: null })
        await session.pair('ABCD-EFGH', 5_000)
        expect(connects).toEqual([{ port: 5_000, code: 'ABCD-EFGH' }])
        expect([memory.token(), memory.port()]).toEqual(['fresh', 5_000])
    })

    it('says why it did not, quietly for a Git Bridge that is simply not running', async () => {
        const wrong = setup({ token: null, outcome: () => ({ kind: 'refused', reason: 'code' }) })
        await wrong.session.pair('x', 5_000)
        expect(wrong.session.state).toMatchObject({ bridge: { kind: 'off' }, problem: 'code' })
        const away = setup({ outcome: () => ({ kind: 'unreachable' }) })
        await away.session.reconnect()
        expect(away.session.state).toMatchObject({ bridge: { kind: 'off' }, problem: null })
        await away.session.pair('x', 5_000)
        expect(away.session.state.problem).toBe('unreachable')
    })

    it('forgets a token the Git Bridge no longer knows', async () => {
        const { session, memory } = setup({ outcome: () => ({ kind: 'refused', reason: 'token' }) })
        await session.reconnect()
        expect(memory.token()).toBeNull()
        expect(session.state.problem).toBe('token')
    })

    it('does not try again and again', async () => {
        const { session, connects, pass } = setup({ outcome: () => ({ kind: 'unreachable' }) })
        for (let i = 0; i < 5; i++) await session.reconnect()
        expect(connects).toHaveLength(1)
        pass(6_000)
        await session.reconnect()
        expect(connects).toHaveLength(2)
    })

    it('takes no answer to a try that Disconnect ended', async () => {
        let answer!: (outcome: ConnectOutcome) => void
        const bridge = fakeBridge([served('here')])
        const session = createGitSession({
            host: { id: 'here', probe: async () => PROBE, readMark: async () => 'mark-of-here', settle: async () => null, changed: () => {} },
            reader: { status: async () => status('from-reader') } as unknown as GitReadSource,
            memory: createBridgeMemory(undefined),
            connect: () => new Promise((resolve) => (answer = resolve)),
            onChange: () => {},
        })
        const pairing = session.pair('x', 5_000)
        session.disconnect()
        answer({ kind: 'open', connection: bridge.connection, token: 't' })
        await pairing
        expect([session.state.bridge.kind, bridge.isClosed()]).toEqual(['off', true])
    })

    it('is not ended by an older line closing late', async () => {
        const first = fakeBridge([served('here')])
        const second = fakeBridge([served('here')])
        const lines = [first, second]
        const session = createGitSession({
            host: { id: 'here', probe: async () => PROBE, readMark: async () => 'mark-of-here', settle: async () => null, changed: () => {} },
            reader: null,
            memory: createBridgeMemory(undefined),
            connect: async () => ({ kind: 'open', connection: lines.shift()!.connection, token: 't' }),
            onChange: () => {},
        })
        await session.pair('x', 5_000)
        await session.pair('y', 5_000)
        first.stop()
        expect(session.state.bridge.kind).toBe('connected')
    })

    it('on Disconnect forgets the token, closes the line and runs nothing more', async () => {
        const { session, memory, bridge } = await connected()
        session.disconnect()
        expect([memory.token(), bridge.isClosed(), session.state.bridge.kind]).toEqual([null, true, 'off'])
        expect(await session.run({ op: 'push' })).toBe(false)
    })
})

describe('operations', () => {
    it('run one at a time', async () => {
        const { session, bridge } = await connected()
        const first = session.run({ op: 'commit', message: 'One' })
        expect(await session.run({ op: 'commit', message: 'Two' })).toBe(false)
        await turn()
        bridge.take('commit').resolve(null)
        await turn()
        bridge.take('status').resolve(status('after'))
        expect(await first).toBe(true)
        expect(bridge.asked).toEqual([])
        expect(session.state).toMatchObject({ running: null, status: { head: 'after' } })
    })

    it('save what is unsaved first, and stop for a save in conflict', async () => {
        const { session, bridge, changed } = await connected({ settle: async () => 'Finish the conflict in notes.md before switching branch.' })
        expect(await Promise.race([session.run({ op: 'switch', branch: 'side' }), turn().then(async () => (bridge.take('status').resolve(status('same')), turn().then(() => 'x')))])).not.toBe(true)
        expect(bridge.asked.filter((each) => each.request.op === 'switch')).toEqual([])
        expect(session.state.error).toBe('Finish the conflict in notes.md before switching branch.')
        expect(changed).toHaveLength(1)
    })

    it('say why they were refused, and read the status again', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'push' })
        await turn()
        bridge.take('push').reject(new GitBridgeFailure({ code: 'push-refused', detail: '', names: [], count: null }))
        await turn()
        bridge.take('status').resolve(status('same'))
        expect(await running).toBe(false)
        expect(session.state.error).toContain('Pull first, then push')
        session.dismissError()
        expect(session.state.error).toBeNull()
    })

    it('send more paths than one message takes as more than one', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'stage', paths: Array.from({ length: 4_500 }, (_, i) => `f${i}`) })
        const sizes: number[] = []
        for (let i = 0; i < 3; i++) {
            await turn()
            const asked = bridge.take('stage')
            sizes.push((asked.request as { paths: string[] }).paths.length)
            asked.resolve(null)
        }
        await turn()
        bridge.take('status').resolve(status('x'))
        expect(await running).toBe(true)
        expect(sizes).toEqual([2_000, 2_000, 500])
    })

    it('send a long discard as more than one, and any other as one', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'discard', tracked: Array.from({ length: 2_001 }, (_, i) => `t${i}`), untracked: ['u'] })
        const sizes: Array<[number, number]> = []
        for (let i = 0; i < 2; i++) {
            await turn()
            const asked = bridge.take('discard')
            const request = asked.request as { tracked: string[]; untracked: string[] }
            sizes.push([request.tracked.length, request.untracked.length])
            asked.resolve(null)
        }
        await turn()
        bridge.take('status').resolve(status('x'))
        expect(await running).toBe(true)
        expect(sizes).toEqual([[2_000, 1], [1, 0]])
    })
})

const failure = (code: GitBridgeError['code'], extra: Partial<GitBridgeError> = {}) => new GitBridgeFailure({ code, detail: '', names: [], count: null, ...extra })
const inside = (head: string): GitStatus => ({ ...status(head), prefix: 'guide/' })
const noReader = { status: () => Promise.reject(new ReaderError('none')) }
afterEach(() => vi.restoreAllMocks())

describe('a folder the browser finds no repository in', () => {
    it('is in none, as far as is known, until a Git Bridge could know better', async () => {
        const { session } = setup({ token: null, reader: noReader })
        session.start()
        await turn()
        expect(session.state.phase).toBe('none')
    })

    it('is out of reach when the Git Bridge would not answer, and says why', async () => {
        for (const code of ['not-approved', 'git-missing', 'other-repository', 'folder-missing', 'timeout'] as const) {
            const { session, bridge } = setup({ reader: noReader })
            session.start()
            await turn()
            bridge.take('status').reject(failure(code))
            await turn()
            expect(session.state, code).toMatchObject({ phase: 'out-of-reach', bridge: { kind: 'connected' }, error: null })
            expect(session.state.readError, code).toMatch(/\.$/)
        }
    })

    it('is out of reach when the Git Bridge had its repository and stopped, and when it was disconnected', async () => {
        for (const end of ['stop', 'disconnect'] as const) {
            const { session, bridge } = setup({ reader: noReader })
            session.start()
            await turn()
            bridge.take('status').resolve(inside('first'))
            await turn()
            expect(session.state).toMatchObject({ phase: 'ready', status: { prefix: 'guide/' } })
            if (end === 'stop') bridge.stop()
            else session.disconnect()
            await turn()
            expect(session.state).toMatchObject({ phase: 'out-of-reach', status: null, bridge: { kind: end === 'stop' ? 'stopped' : 'off' } })
        }
    })

    it('is out of reach while the Git Bridge asks which folder it is, or has others', async () => {
        for (const folders of [[served('one'), served('two')], [served('other', { names: 'z', files: {} })]]) {
            const { session } = setup({ reader: noReader, folders })
            session.start()
            await turn()
            expect(session.state.phase).toBe('out-of-reach')
        }
    })

    it('is remembered to be inside one for the next visit, and forgotten when the Git Bridge says there is none', async () => {
        const first = setup({ reader: noReader })
        first.session.start()
        await turn()
        first.bridge.take('status').resolve(inside('first'))
        await turn()
        expect(first.memory.inside('here')).toBe(true)

        const next = setup({ reader: noReader, outcome: () => ({ kind: 'unreachable' }) })
        next.memory.setInside('here', true)
        next.session.start()
        await turn()
        expect(next.session.state.phase).toBe('out-of-reach')

        const none = setup({ reader: noReader })
        none.memory.setInside('here', true)
        none.session.start()
        await turn()
        none.bridge.take('status').reject(failure('no-repository'))
        await turn()
        expect([none.session.state.phase, none.memory.inside('here')]).toEqual(['none', false])
        // It knew: the browser's answer after it stops is the same one.
        none.bridge.stop()
        await turn()
        expect(none.session.state.phase).toBe('none')
    })

    it('that the browser could not read for another reason says that, with why the Git Bridge would not', async () => {
        const { session, bridge } = setup({ reader: { status: () => Promise.reject(new ReaderError('worktree')) } })
        session.start()
        await turn()
        bridge.take('status').reject(failure('not-approved'))
        await turn()
        expect(session.state).toMatchObject({ phase: 'unavailable', unavailable: 'worktree' })
        expect(session.state.readError).toContain('type approve')
    })
})

describe('why the repository could not be read', () => {
    it('goes once it is read again, and leaves what an operation was refused with', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'push' })
        await turn()
        bridge.take('push').reject(failure('push-refused'))
        await turn()
        bridge.take('status').reject(failure('not-approved'))
        await running
        expect(session.state.readError).toContain('type approve')
        expect(session.state.error).toContain('Pull first')
        void session.refresh()
        await turn()
        bridge.take('status').resolve(status('second'))
        await turn()
        expect(session.state).toMatchObject({ readError: null, status: { head: 'second' } })
        expect(session.state.error).toContain('Pull first')
    })

    it('shows with what the browser reads, over a status the Git Bridge gave before', async () => {
        const { session, bridge } = await connected()
        void session.refresh()
        await turn()
        bridge.take('status').reject(failure('not-approved'))
        await turn()
        expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'from-reader' } })
        expect(session.state.readError).toContain('type approve')
    })

    it('shows over the last status, where the browser can read nothing', async () => {
        const { session, bridge } = await connected({ reader: noReader })
        void session.refresh()
        await turn()
        bridge.take('status').reject(failure('lock'))
        await turn()
        expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'first' }, readError: 'Another program is using this repository. Try again when that program has finished.' })
    })

    it('is told in words, with the rest in the console, when it is nothing that was expected', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { session } = setup({ token: null, reader: { status: () => Promise.reject(new TypeError('x is not a function')) } })
        session.start()
        await turn()
        expect(session.state).toMatchObject({ phase: 'unavailable', readError: 'The repository could not be read. Reload EtherPK, then check what was done.' })
        expect(logged).toHaveBeenCalled()
    })

    it('is not taken from a read that was overtaken', async () => {
        for (const code of ['no-repository', 'not-approved'] as const) {
            const { session, bridge } = await connected({ reader: noReader })
            void session.refresh()
            await turn()
            const slow = bridge.take('status')
            const running = session.run({ op: 'fetch' })
            await turn()
            bridge.take('fetch').resolve(null)
            await turn()
            slow.reject(failure(code))
            await turn()
            expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'first' }, readError: null })
            bridge.take('status').resolve(status('second'))
            await running
        }
    })

    it('is not looked for in the folder for a read that was overtaken, and not taken from a look that was', async () => {
        let looks = 0
        let refuse!: (error: Error) => void
        const reader = { status: () => (looks++, new Promise<GitStatus>((_, reject) => (refuse = reject))) }
        const { session, bridge } = setup({ reader })
        session.start()
        await turn()
        bridge.take('status').resolve(status('first'))
        await turn()
        const before = looks
        void session.refresh()
        await turn()
        bridge.take('status').reject(failure('not-approved'))
        await turn()
        expect(looks - before).toBe(1)
        const running = session.run({ op: 'fetch' })
        await turn()
        bridge.take('fetch').resolve(null)
        await turn()
        refuse(new ReaderError('none'))
        await turn()
        expect(session.state.readError).toBeNull()
        bridge.take('status').resolve(status('second'))
        await running

        void session.refresh()
        await turn()
        const slow = bridge.take('status')
        const again = session.run({ op: 'fetch' })
        await turn()
        bridge.take('fetch').resolve(null)
        await turn()
        slow.reject(failure('not-approved'))
        await turn()
        expect(looks - before).toBe(1)
        bridge.take('status').resolve(status('third'))
        await again
    })

    it('in the folder is not taken from a read the Git Bridge overtook', async () => {
        let refuse!: (error: Error) => void
        const { session, bridge } = setup({ reader: { status: () => new Promise((_, reject) => (refuse = reject)) } })
        session.start()
        await turn()
        bridge.take('status').resolve(status('first'))
        await turn()
        refuse(new ReaderError('none'))
        await turn()
        expect(session.state).toMatchObject({ phase: 'ready', status: { head: 'first' } })
    })
})

describe('reading', () => {
    it('is one at a time, with one more waiting, however many are asked for', async () => {
        const { session, bridge } = await connected()
        let answered = 0
        const all = Promise.all(Array.from({ length: 30 }, () => session.refresh().then(() => answered++)))
        await turn()
        expect(bridge.ops()).toEqual(['status'])
        bridge.take('status').resolve(status('a'))
        await turn()
        expect(bridge.ops()).toEqual(['status'])
        // All but the first asked while one was being read, which may be of the repository before they asked.
        expect(answered).toBe(1)
        bridge.take('status').resolve(status('b'))
        await all
        expect([bridge.ops(), session.state.status?.head]).toEqual([[], 'b'])
    })

    it('from the Git Bridge does not wait for a slow read of the folder', async () => {
        const { session, bridge } = setup({ reader: { status: () => new Promise(() => {}) } })
        session.start()
        await turn()
        expect(bridge.ops()).toEqual(['status'])
        bridge.take('status').resolve(status('first'))
        await turn()
        expect(session.state.status?.head).toBe('first')
    })

    it('stops when the folder is closed', async () => {
        let reads = 0
        const { session } = setup({ token: null, reader: { status: async () => (reads++, status('x')) } })
        session.start()
        await turn()
        session.dispose()
        await session.refresh()
        await session.refresh({ history: true })
        expect(reads).toBe(1)
    })
})

describe('the history may have changed', () => {
    const epochAfter = async (next: GitStatus, act: (at: Awaited<ReturnType<typeof connected>>) => void = (at) => void at.session.refresh()) => {
        const at = await connected()
        const before = at.session.state.epoch
        act(at)
        await turn()
        at.bridge.take('status').resolve(next)
        await turn()
        return at.session.state.epoch - before
    }
    const followed = (change: Partial<NonNullable<GitStatus['upstream']>>): GitStatus => ({ ...status('first'), upstream: { name: 'origin/main', ahead: 0, behind: 0, gone: false, ...change } })

    it('when what is checked out moved, or the branch it follows did', async () => {
        expect(await epochAfter(status('first'))).toBe(0)
        expect(await epochAfter(status('second'))).toBe(1)
        expect(await epochAfter({ ...status('first'), branch: 'side' })).toBe(1)
        expect(await epochAfter(followed({}))).toBe(1)
        const at = await connected()
        const heads = [followed({}), followed({ gone: true }), followed({ gone: true, name: 'origin/side' }), followed({ behind: 2 }), followed({ behind: 2, ahead: 1 }), followed({ behind: null, ahead: null, gone: true })]
        for (const [index, next] of heads.entries()) {
            const before = at.session.state.epoch
            void at.session.refresh()
            await turn()
            at.bridge.take('status').resolve(next)
            await turn()
            expect(at.session.state.epoch - before, String(index)).toBe(1)
        }
    })

    it('when the person asks, though the status is the same', async () => {
        expect(await epochAfter(status('first'), (at) => void at.session.refresh({ history: true }))).toBe(1)
    })

    it('once for an operation that can have changed it, and not for one that cannot', async () => {
        const operate = async (action: GitAction, head: string) => {
            const at = await connected()
            const before = at.session.state.epoch
            const running = at.session.run(action)
            await turn()
            at.bridge.take(action.op).resolve(null)
            await turn()
            at.bridge.take('status').resolve(status(head))
            await running
            return at.session.state.epoch - before
        }
        expect(await operate({ op: 'stage', paths: ['a'] }, 'first')).toBe(0)
        expect(await operate({ op: 'unstage', paths: ['a'] }, 'first')).toBe(0)
        expect(await operate({ op: 'discard', tracked: ['a'], untracked: [] }, 'first')).toBe(0)
        expect(await operate({ op: 'fetch' }, 'first')).toBe(1)
        expect(await operate({ op: 'commit', message: 'x' }, 'second')).toBe(1)
    })
})

describe('an operation', () => {
    it('is kept running, and the next refused, until it ends itself, though the Git Bridge stops and is back', async () => {
        let settled!: (stopped: string | null) => void
        const { session, bridge, lines, pass } = await connected({ settle: () => new Promise((resolve) => (settled = resolve)) })
        const committing = session.run({ op: 'commit', message: 'x' })
        await turn()
        bridge.stop()
        await turn()
        expect(session.state).toMatchObject({ running: 'commit', bridge: { kind: 'stopped' } })
        pass(10_000)
        await session.reconnect()
        expect(session.state.bridge.kind).toBe('connected')
        expect(await session.run({ op: 'push' })).toBe(false)
        expect(await session.ask({ op: 'push' })).toEqual({ words: 'Another Git operation is running. Try again when that operation has finished.', code: null })
        settled(null)
        await turn()
        // It was for the line that is gone, so it is sent nowhere.
        expect(lines[1].ops().filter((op) => op !== 'status')).toEqual([])
        expect(session.state.running).toBeNull()
        for (let left = 3; left > 0; left--) {
            for (const each of lines[1].asked.splice(0)) each.resolve(status('after'))
            await turn()
        }
        expect(await committing).toBe(false)
        expect(session.state.error).toBe('The commit was not created, because EtherPK is no longer connected to the Git Bridge. Connect the Git Bridge, then try again.')
    })

    it('that was disconnected is worded as that, not as the Git Bridge stopping', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'commit', message: 'x' })
        await turn()
        expect(bridge.ops()).toEqual(['commit'])
        session.disconnect()
        expect(await running).toBe(false)
        expect(session.state).toMatchObject({
            running: null,
            error: 'EtherPK disconnected before the Git Bridge answered. The Git Bridge can still finish the operation, so check the changes and the commit history before you try again.',
        })
    })

    it('in a closed folder calls the workspace no more, reads no more and sends no more', async () => {
        let reads = 0
        let settled!: (stopped: string | null) => void
        const { session, bridge, changed, states } = await connected({ reader: { status: async () => (reads++, status('x')) }, settle: () => new Promise((resolve) => (settled = resolve)) })
        const before = reads
        const running = session.run({ op: 'commit', message: 'x' })
        await turn()
        session.dispose()
        const said = states.length
        expect(bridge.isClosed()).toBe(true)
        settled(null)
        await running
        await turn()
        expect([reads - before, changed, states.length - said]).toEqual([0, [], 0])
    })

    it('saves what is unsaved before it moves files, and only then', async () => {
        const moving: GitAction[] = [
            { op: 'stage', paths: ['a'] },
            { op: 'discard', tracked: ['a'], untracked: [] },
            { op: 'commit', message: 'x' },
            { op: 'amend', message: null },
            { op: 'switch', branch: 'side' },
            { op: 'create-branch', branch: 'side' },
            { op: 'pull' },
            { op: 'continue' },
            { op: 'abort' },
        ]
        for (const action of [...moving, { op: 'fetch' }, { op: 'push' }, { op: 'unstage', paths: ['a'] }] as GitAction[]) {
            let settles = 0
            const { session, bridge } = await connected({ settle: async () => (settles++, null) })
            void session.run(action)
            await turn()
            expect(bridge.ops(), action.op).toEqual([action.op])
            expect(settles, action.op).toBe(moving.includes(action) ? 1 : 0)
        }
    })

    it('says in words that edits could not be saved, with the rest in the console', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { session, bridge } = await connected({ settle: () => Promise.reject(new DOMException('x', 'NotAllowedError')) })
        const running = session.run({ op: 'pull' })
        await turn()
        bridge.take('status').resolve(status('first'))
        expect(await running).toBe(false)
        expect(session.state.error).toBe('Nothing was pulled, because your edits could not be saved. Check that EtherPK can write to the folder, then try again.')
        expect(logged).toHaveBeenCalled()
    })

    it('of many paths says how many were done when the rest were not', async () => {
        const many = (count: number) => Array.from({ length: count }, (_, at) => `f${at}`)
        for (const [action, words] of [
            [{ op: 'stage', paths: many(3_000) }, '2,000 of 3,000 paths were staged. The others were not staged, because Git took too long. Try again from a terminal.'],
            [{ op: 'unstage', paths: many(2_001) }, '2,000 of 2,001 paths were unstaged. The others were not unstaged, because Git took too long. Try again from a terminal.'],
            [{ op: 'discard', tracked: many(2_500), untracked: ['u'] }, '2,001 of 2,501 paths were discarded. The others were not discarded, because Git took too long. Try again from a terminal.'],
        ] as Array<[GitAction, string]>) {
            const { session, bridge } = await connected()
            const running = session.run(action)
            await turn()
            bridge.take(action.op).resolve(null)
            await turn()
            bridge.take(action.op).reject(failure('timeout'))
            await turn()
            bridge.take('status').resolve(status('x'))
            expect(await running).toBe(false)
            expect(session.state.error).toBe(words)
        }
    })

    it('of many paths that was not started says only that', async () => {
        const { session, bridge } = await connected()
        const running = session.run({ op: 'stage', paths: Array.from({ length: 3_000 }, (_, at) => `f${at}`) })
        await turn()
        bridge.take('stage').reject(failure('timeout'))
        await turn()
        bridge.take('status').resolve(status('x'))
        expect(await running).toBe(false)
        expect(session.state.error).toBe('The changes were not staged, because Git took too long. Try again from a terminal.')
    })

    it('asked for by a dialog answers the dialog with why, and says nothing on the view', async () => {
        const { session, bridge } = await connected()
        const asking = session.ask({ op: 'create-branch', branch: 'side' })
        await turn()
        bridge.take('create-branch').reject(failure('branch-exists'))
        await turn()
        bridge.take('status').resolve(status('first'))
        expect(await asking).toEqual({ words: 'A branch of that name already exists. Choose another name, or switch to that branch.', code: 'branch-exists' })
        expect(session.state.error).toBeNull()
    })
})

describe('a line that does not match', () => {
    it('is tried again when the window is come back to, and quietly', async () => {
        let probes = 0
        const { session, lines, states, pass } = setup({ probe: async () => (probes++ === 0 ? { names: 'changing', files: {} } : PROBE) })
        session.start()
        await turn()
        expect(session.state.bridge.kind).toBe('not-served')
        await session.reconnect()
        expect(lines).toHaveLength(1)
        pass(6_000)
        const before = states.length
        await session.reconnect()
        await turn()
        expect([session.state.bridge.kind, lines[0].isClosed(), lines[1].isClosed()]).toEqual(['connected', true, false])
        expect(states.slice(before).map((each) => each.bridge.kind)).not.toContain('connecting')
    })

    it('is closed before it is tried again, so none is left open when the Git Bridge is gone', async () => {
        let up = true
        const bridge = fakeBridge([])
        const { session, pass } = setup({ outcome: () => (up ? { kind: 'open', connection: bridge.connection, token: null } : { kind: 'unreachable' }) })
        session.start()
        await turn()
        up = false
        pass(6_000)
        await session.reconnect()
        expect([session.state.bridge.kind, bridge.isClosed()]).toEqual(['off', true])
    })

    it('is not tried again while it serves the folder or asks which it is', async () => {
        // Two that look alike are asked about where no mark can be written.
        for (const [folders, markFails] of [[[served('here')], false], [[served('one'), served('two')], true]] as const) {
            const { session, lines, pass } = setup({ folders: [...folders], markFails })
            session.start()
            await turn()
            pass(60_000)
            await session.reconnect()
            expect(lines).toHaveLength(1)
            expect(lines[0].isClosed()).toBe(false)
        }
    })

    it('takes no match that comes after the line closed', async () => {
        let answer!: (probe: FolderProbe) => void
        const { session, bridge } = setup({ probe: () => new Promise((resolve) => (answer = resolve)) })
        session.start()
        await turn()
        bridge.stop()
        answer(PROBE)
        await turn()
        expect(session.state.bridge.kind).toBe('stopped')
    })

    it('does not say the Git Bridge stopped when a new line takes the place of an old one', async () => {
        const { session, states, lines } = setup({ token: null })
        await session.pair('x', 5_000)
        await session.pair('y', 5_000)
        await turn()
        expect(states.map((each) => each.bridge.kind)).not.toContain('stopped')
        expect(lines.map((each) => each.isClosed())).toEqual([true, false])
    })
})

describe('a token', () => {
    it('that was refused is not forgotten when another tab kept a newer one', async () => {
        const refused: ConnectOutcome = { kind: 'refused', reason: 'token' }
        let answer!: (outcome: ConnectOutcome) => void
        const { session, memory } = setup({ token: 'old', outcome: () => new Promise((resolve) => (answer = resolve)) })
        const connecting = session.reconnect()
        memory.keep('new', 47_180)
        answer(refused)
        await connecting
        expect([memory.token(), session.state.problem]).toEqual(['new', null])
    })
})

describe('the order of answers', () => {
    it('never puts a status from before a write over the one after it', async () => {
        const { session, bridge } = await connected()
        void session.refresh()
        await turn()
        const slow = bridge.take('status')
        const running = session.run({ op: 'commit', message: 'x' })
        await turn()
        bridge.take('commit').resolve(null)
        await turn()
        slow.resolve(status('before the commit'))
        await turn()
        expect(session.state.status?.head).toBe('first')
        bridge.take('status').resolve(status('after the commit'))
        await running
        expect(session.state.status?.head).toBe('after the commit')
    })

    it('ends with the newest answer, whatever order they come in', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(fc.constantFrom('read', 'write', 'answer-first', 'answer-last', 'finish'), { maxLength: 25 }), async (steps) => {
                const { session, bridge, states } = await connected()
                /** The repository: a write moves it on, and a status says what it was when it was asked for. */
                let version = 0
                const seen = new Map<Asked, number>()
                const note = () => bridge.asked.forEach((each) => each.request.op === 'status' && !seen.has(each) && seen.set(each, version))
                const answer = (asked: Asked | undefined) => {
                    if (!asked) return
                    bridge.asked.splice(bridge.asked.indexOf(asked), 1)
                    asked.resolve(status(`v${seen.get(asked)}`))
                }
                const reads = () => bridge.asked.filter((each) => each.request.op === 'status')
                const finish = () => {
                    const write = bridge.asked.find((each) => each.request.op === 'fetch')
                    if (!write) return
                    bridge.asked.splice(bridge.asked.indexOf(write), 1)
                    version++
                    write.resolve(null)
                }
                for (const step of steps) {
                    if (step === 'read') void session.refresh()
                    else if (step === 'write') void session.run({ op: 'fetch' })
                    else if (step === 'answer-first') answer(reads()[0])
                    else if (step === 'answer-last') answer(reads().at(-1))
                    else finish()
                    await turn()
                    note()
                    // However many are wanted, one is read at a time.
                    expect(reads().length).toBeLessThanOrEqual(1)
                }
                finish()
                await turn()
                note()
                // The newest first: the hardest order. One can be waiting for another.
                for (let left = 3; left > 0; left--) {
                    for (const asked of reads().reverse()) answer(asked)
                    await turn()
                    note()
                }
                expect(reads()).toEqual([])
                const heads = states.flatMap((each) => (each.status?.head?.startsWith('v') ? [Number(each.status.head.slice(1))] : []))
                // What is on screen never goes back, and ends on the repository as it is.
                expect([...heads].sort((a, b) => a - b)).toEqual(heads)
                if (version > 0) expect(session.state.status?.head).toBe(`v${version}`)
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 100), seed: 20_261_123 },
        )
    })
})
