import { describe, expect, it, vi } from 'vitest'

import { CALLS_MAX, type FrameBridgeOptions, type FrameMethods, argsProblem, createFrameBridge } from './frame-bridge'
import type { FrameInit, PageMessage } from './frame-protocol'

const INIT: FrameInit = { role: { kind: 'extension' }, extension: { id: 'orchard', displayName: 'Orchard', version: '1.0.0', viewKinds: [] }, graphId: 'g', clientVersion: '1.0.0', dev: false, code: 'export function activate() {}', styles: [], copies: {} }

/** A bridge over `methods`, with what it posted and how it failed. */
function bridgeOver(methods: FrameMethods, overrides: Partial<FrameBridgeOptions> = {}) {
    const posted: PageMessage[] = []
    const failures: string[] = []
    const started = vi.fn()
    const bridge = createFrameBridge({ name: 'Orchard', permissions: [], methods, post: (message) => void posted.push(message), init: () => INIT, onStarted: started, onFailed: (message) => void failures.push(message), ...overrides })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    return { bridge, posted, failures, started, settle }
}

/** A bridge that has handed its frame the code. */
async function handedBridge(methods: FrameMethods, overrides: Partial<FrameBridgeOptions> = {}) {
    const made = bridgeOver(methods, overrides)
    made.bridge.receive({ type: 'ready' })
    await made.settle()
    made.posted.length = 0
    return made
}

describe('an extension frame’s bridge', () => {
    it('hands the frame what to run when it says it is ready, and only once', async () => {
        const { bridge, posted, settle } = bridgeOver({})
        expect(bridge.handed()).toBe(false)
        bridge.receive({ type: 'ready' })
        bridge.receive({ type: 'ready' })
        await settle()
        expect(posted).toEqual([{ type: 'init', init: INIT }])
        expect(bridge.handed()).toBe(true)
    })

    it('hands a page that loaded again in a new window the code again, and takes back what the old page added', async () => {
        const undone = vi.fn()
        const { bridge, posted, settle } = await handedBridge({ 'garden.add': { args: [], adds: true, run: (_args, tools) => tools.keep(undone) } })
        bridge.receive({ type: 'call', id: 1, method: 'garden.add', args: [7] })
        await settle()
        posted.length = 0
        bridge.handAgain()
        await settle()
        expect(undone).toHaveBeenCalledTimes(1)
        expect(posted).toEqual([{ type: 'init', init: INIT }])
        // The new page counts from the start: the number the old page used is free.
        bridge.receive({ type: 'call', id: 1, method: 'garden.add', args: [7] })
        await settle()
        expect(posted.at(-1)).toMatchObject({ type: 'answer', id: 1, ok: true })
    })

    it('sends the new page no answer to a call the old page made, which would land on a call of its own', async () => {
        let finish: (value: unknown) => void = () => {}
        let fail: (error: Error) => void = () => {}
        const { bridge, posted, settle } = await handedBridge({
            'index.slow': { args: [], run: () => new Promise((resolve) => (finish = resolve)) },
            'index.failing': { args: [], run: () => new Promise((_resolve, reject) => (fail = reject)) },
        })
        bridge.receive({ type: 'call', id: 0, method: 'index.slow', args: [] })
        bridge.receive({ type: 'call', id: 1, method: 'index.failing', args: [] })
        bridge.handAgain()
        await settle()
        posted.length = 0
        finish('the old page’s answer')
        fail(new Error('the old page’s refusal'))
        await settle()
        expect(posted).toEqual([])
    })

    it('runs no callback the old page gave once the new page is handed its code', async () => {
        let kept: ((...args: unknown[]) => Promise<unknown>) | undefined
        const { bridge, posted, settle } = await handedBridge({ 'dialogs.later': { args: ['callback'], run: (args) => void (kept = args[0] as typeof kept) } })
        bridge.receive({ type: 'call', id: 0, method: 'dialogs.later', args: [{ $callback: 0 }] })
        await settle()
        bridge.handAgain()
        await settle()
        posted.length = 0
        await expect(kept?.('Orchard')).rejects.toThrow('Orchard has stopped.')
        expect(posted).toEqual([])
    })

    it('hands a page its code once though it loads again while the code is still being read', async () => {
        let give: (init: FrameInit) => void = () => {}
        const { bridge, posted, settle } = bridgeOver({}, { init: () => new Promise<FrameInit>((resolve) => (give = resolve)) })
        bridge.receive({ type: 'ready' })
        await settle()
        const first = give
        bridge.handAgain()
        await settle()
        first(INIT)
        give(INIT)
        await settle()
        expect(posted).toEqual([{ type: 'init', init: INIT }])
    })

    it('hands no code again for a second "ready", which a frame can say itself', async () => {
        const undone = vi.fn()
        const { bridge, posted, settle } = await handedBridge({ 'garden.add': { args: [], adds: true, run: (_args, tools) => tools.keep(undone) } })
        bridge.receive({ type: 'call', id: 1, method: 'garden.add', args: [7] })
        await settle()
        posted.length = 0
        bridge.receive({ type: 'ready' })
        await settle()
        expect(posted).toEqual([])
        expect(undone).not.toHaveBeenCalled()
    })

    it('hears nothing but "ready" from a frame it has handed no code', async () => {
        const run = vi.fn()
        const { bridge, posted, started, failures } = bridgeOver({ 'storage.set': { args: ['text', 'data'], run } })
        bridge.receive({ type: 'call', id: 1, method: 'storage.set', args: ['bed', 1] })
        bridge.receive({ type: 'started' })
        bridge.receive({ type: 'failed', message: 'weeds' })
        expect(run).not.toHaveBeenCalled()
        expect(started).not.toHaveBeenCalled()
        expect(failures).toEqual([])
        expect(posted).toEqual([])
    })

    it('answers a call with what the method answers, at once or later', async () => {
        const { bridge, posted, settle } = await handedBridge({
            'concepts.count': { args: [], run: () => 3 },
            'documents.read': { args: ['text'], run: (args) => Promise.resolve({ concept: args[0], lines: ['- water the beans'] }) },
        })
        bridge.receive({ type: 'call', id: 1, method: 'concepts.count', args: [] })
        bridge.receive({ type: 'call', id: 2, method: 'documents.read', args: ['Garden'] })
        await settle()
        expect(posted).toEqual([
            { type: 'answer', id: 1, ok: true, value: 3 },
            { type: 'answer', id: 2, ok: true, value: { concept: 'Garden', lines: ['- water the beans'] } },
        ])
    })

    it('refuses a method the table does not hold, one from a prototype among them', async () => {
        const { bridge, posted } = await handedBridge({})
        bridge.receive({ type: 'call', id: 1, method: 'documents.erase', args: [] })
        bridge.receive({ type: 'call', id: 2, method: 'constructor', args: [] })
        expect(posted.map((message) => (message.type === 'answer' ? message.ok : null))).toEqual([false, false])
        expect(posted[0]).toMatchObject({ message: 'context.documents.erase is not part of the Extension API an extension in frames can use.' })
    })

    it('refuses arguments of the wrong kind, and more arguments than the method takes', async () => {
        const run = vi.fn()
        const { bridge, posted } = await handedBridge({ 'storage.set': { args: ['text', 'data'], run } })
        bridge.receive({ type: 'call', id: 1, method: 'storage.set', args: [7, 'x'] })
        bridge.receive({ type: 'call', id: 2, method: 'storage.set', args: ['bed', 1, 2] })
        expect(run).not.toHaveBeenCalled()
        expect(posted).toEqual([
            { type: 'answer', id: 1, ok: false, message: 'context.storage.set needs a text as argument 1.' },
            { type: 'answer', id: 2, ok: false, message: 'context.storage.set takes 2 arguments, and was given 3.' },
        ])
    })

    it('refuses a method whose permission the manifest does not name, and runs it when the manifest does', async () => {
        const methods: FrameMethods = { 'documents.read': { args: ['text'], permission: 'documents.read', run: () => 'text' } }
        const without = await handedBridge(methods)
        without.bridge.receive({ type: 'call', id: 1, method: 'documents.read', args: ['Garden'] })
        expect(without.posted).toEqual([{ type: 'answer', id: 1, ok: false, message: 'context.documents.read needs the permission "documents.read", which the manifest of Orchard does not name.' }])

        const named = await handedBridge(methods, { permissions: ['documents.read'] })
        named.bridge.receive({ type: 'call', id: 1, method: 'documents.read', args: ['Garden'] })
        expect(named.posted).toEqual([{ type: 'answer', id: 1, ok: true, value: 'text' }])
    })

    it('answers what a method throws as text, and the frame is not stopped', async () => {
        const { bridge, posted, failures } = await handedBridge({
            'commands.register': {
                args: ['text'],
                run: () => {
                    throw new Error('Command "sow" must start with "orchard."')
                },
            },
        })
        bridge.receive({ type: 'call', id: 1, method: 'commands.register', args: ['sow'] })
        expect(posted).toEqual([{ type: 'answer', id: 1, ok: false, message: 'Command "sow" must start with "orchard."' }])
        expect(failures).toEqual([])
    })

    it('runs a callback of the frame’s by its number, and resolves with the frame’s answer', async () => {
        let handler: ((arg: unknown) => Promise<unknown>) | undefined
        const { bridge, posted } = await handedBridge({ 'commands.register': { args: ['text', 'callback'], adds: true, run: (args, tools) => (tools.keep(() => {}), void (handler = args[1] as typeof handler)) } })
        bridge.receive({ type: 'call', id: 1, method: 'commands.register', args: [0, 'orchard.prune', { $callback: 5 }] })
        const result = handler!('the first row')
        expect(posted.at(-1)).toEqual({ type: 'invoke', id: 0, callback: 5, args: ['the first row'] })
        bridge.receive({ type: 'answer', id: 0, ok: true, value: 'pruned' })
        await expect(result).resolves.toBe('pruned')
    })

    it('hands a callback what can be copied: a function the Client calls it with is left out, and an object holding one is sent as its data', async () => {
        let handler: ((...args: unknown[]) => Promise<unknown>) | undefined
        const { bridge, posted } = await handedBridge({ 'events.on': { args: ['text', 'callback'], adds: true, run: (args, tools) => (tools.keep(() => {}), void (handler = args[1] as typeof handler)) } })
        bridge.receive({ type: 'call', id: 1, method: 'events.on', args: [0, 'theme:changed', { $callback: 1 }] })
        void handler!({ dark: true }, () => 'a function', new Set(['garden']), { kind: 'document-tab', concept: 'Garden', close: () => 1, line: { text: '- beans', element: new (class Node {})() } })
        // A value that holds a function is sent as its data: a menu's target, less the Client's own functions.
        expect(posted.at(-1)).toEqual({ type: 'invoke', id: 0, callback: 1, args: [{ dark: true }, undefined, new Set(['garden']), { kind: 'document-tab', concept: 'Garden', line: { text: '- beans' } }] })
    })

    it('rejects a callback the frame fails, one it never answers, and every one still out when the frame stops', async () => {
        vi.useFakeTimers()
        try {
            const { bridge } = bridgeOver({})
            bridge.receive({ type: 'ready' })
            const failed = bridge.invoke(1, [])
            bridge.receive({ type: 'answer', id: 0, ok: false, message: 'no beans' })
            await expect(failed).rejects.toThrow('no beans')

            const slow = bridge.invoke(1, [], { timeoutMs: 1000 })
            const rejected = expect(slow).rejects.toThrow('Orchard did not answer in time.')
            await vi.advanceTimersByTimeAsync(1001)
            await rejected

            const stopped = bridge.invoke(1, [])
            const gone = expect(stopped).rejects.toThrow('Orchard stopped before it answered.')
            bridge.close()
            await gone
            await expect(bridge.invoke(1, [])).rejects.toThrow('Orchard has stopped.')
        } finally {
            vi.useRealTimers()
        }
    })

    it('takes a registration back when the frame drops it, and every one left when the frame stops', async () => {
        const undone: string[] = []
        const { bridge, posted } = await handedBridge({ 'commands.register': { args: ['text'], adds: true, run: (args, tools) => tools.keep(() => void undone.push(args[0] as string)) } })
        bridge.receive({ type: 'call', id: 1, method: 'commands.register', args: [10, 'orchard.prune'] })
        bridge.receive({ type: 'call', id: 2, method: 'commands.register', args: [11, 'orchard.graft'] })
        bridge.receive({ type: 'call', id: 3, method: 'commands.register', args: [12, 'orchard.pick'] })
        bridge.receive({ type: 'call', id: 4, method: 'registrations.drop', args: [11] })
        expect(undone).toEqual(['orchard.graft'])
        // Dropped twice, or a number never used: nothing more is undone.
        bridge.receive({ type: 'call', id: 5, method: 'registrations.drop', args: [11] })
        bridge.receive({ type: 'call', id: 6, method: 'registrations.drop', args: [99] })
        expect(undone).toEqual(['orchard.graft'])
        bridge.close()
        expect(undone).toEqual(['orchard.graft', 'orchard.pick', 'orchard.prune'])
        bridge.close()
        expect(undone).toHaveLength(3)
        expect(posted.filter((message) => message.type === 'answer' && !message.ok)).toEqual([])
    })

    it('refuses a registration with no number, or a number in use', async () => {
        const { bridge, posted } = await handedBridge({ 'commands.register': { args: ['text'], adds: true, run: (_args, tools) => tools.keep(() => {}) } })
        bridge.receive({ type: 'call', id: 1, method: 'commands.register', args: ['orchard.prune'] })
        bridge.receive({ type: 'call', id: 2, method: 'commands.register', args: [4, 'orchard.prune'] })
        bridge.receive({ type: 'call', id: 3, method: 'commands.register', args: [4, 'orchard.graft'] })
        expect(posted.map((message) => (message.type === 'answer' ? message.ok : null))).toEqual([false, true, false])
    })

    it('stops a frame that says its code failed, and one that calls too often', async () => {
        const one = await handedBridge({})
        one.bridge.receive({ type: 'failed', message: 'activate threw' })
        expect(one.failures).toEqual(['activate threw'])
        one.bridge.receive({ type: 'call', id: 1, method: 'x.y', args: [] })
        expect(one.posted).toEqual([])

        const run = vi.fn()
        const busy = await handedBridge({ 'storage.set': { args: ['text', 'data'], run } }, { now: () => 1000 })
        for (let n = 0; n <= CALLS_MAX; n++) busy.bridge.receive({ type: 'call', id: n, method: 'storage.set', args: ['bed', n] })
        expect(run).toHaveBeenCalledTimes(CALLS_MAX)
        expect(busy.failures).toEqual(['Orchard called EtherPK too often and was stopped.'])
    })

    it('answers nothing where a method’s answer cannot be sent to a frame', async () => {
        const posted: PageMessage[] = []
        const { bridge } = await handedBridge(
            { 'commands.execute': { args: ['text'], run: () => () => 'a function' } },
            {
                post: (message) => {
                    if (message.type === 'answer' && message.ok && typeof message.value === 'function') throw new DOMException('could not be cloned', 'DataCloneError')
                    posted.push(message)
                },
            },
        )
        bridge.receive({ type: 'call', id: 1, method: 'commands.execute', args: ['orchard.prune'] })
        expect(posted.at(-1)).toEqual({ type: 'answer', id: 1, ok: true, value: undefined })
    })

    it('pushes a copied value once the frame has its code, and nothing before or after', async () => {
        const { bridge, posted, settle } = bridgeOver({})
        bridge.push('theme', { dark: true })
        bridge.receive({ type: 'ready' })
        await settle()
        bridge.push('theme', { dark: false })
        bridge.close()
        bridge.push('theme', { dark: true })
        expect(posted.filter((message) => message.type === 'push')).toEqual([{ type: 'push', key: 'theme', value: { dark: false } }])
    })

    it('fails when what the frame runs cannot be read', async () => {
        const { bridge, failures, settle } = bridgeOver({}, { init: () => Promise.reject(new Error('The bundle of Orchard could not be fetched.')) })
        bridge.receive({ type: 'ready' })
        await settle()
        expect(failures).toEqual(['The bundle of Orchard could not be fetched.'])
    })
})

describe('the kinds of a method’s arguments', () => {
    it.each([
        [['text'], ['x'], null],
        [['text'], [], 'needs a text as argument 1'],
        [['text?'], [], null],
        [['text?'], [null], null],
        [['text?'], [3], 'needs a text as argument 1'],
        [['number'], [Number.NaN], 'needs a number as argument 1'],
        [['object'], [[]], 'needs an object as argument 1'],
        [['object'], [new Uint8Array(1)], 'needs an object as argument 1'],
        [['list'], [[1]], null],
        [['callback'], [() => 1], null],
        [['callback'], [{ $callback: 1 }], 'needs a callback as argument 1'],
        [['data'], [], null],
        [['boolean'], ['true'], 'needs a boolean as argument 1'],
        [[], [1], 'takes 0 arguments, and was given 1'],
    ] as const)('%j against %j: %s', (spec, args, problem) => {
        expect(argsProblem(spec, args)).toBe(problem)
    })
})
