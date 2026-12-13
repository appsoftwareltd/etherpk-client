import { describe, expect, it } from 'vitest'

import { FRAME_ARGS_MAX, FRAME_FAILURE_MAX, fromFrame, isChord, isFrameCallback, isFrameData, marked, readFrameMessage, withCallbacks, withoutCallbacks } from './frame-protocol'

const say = (message: Record<string, unknown>) => ({ etherpkFrame: 1, ...message })

describe('a message from an extension’s frame', () => {
    it('is a frame’s only when it arrives with no origin', () => {
        expect(fromFrame('null')).toBe(true)
        expect(fromFrame('https://notes.example.com')).toBe(false)
        expect(fromFrame('')).toBe(false)
    })

    it.each([
        [say({ type: 'ready' }), { type: 'ready' }],
        [say({ type: 'started', extra: 1 }), { type: 'started' }],
        [say({ type: 'failed', message: 'no beans' }), { type: 'failed', message: 'no beans' }],
        [say({ type: 'call', id: 3, method: 'commands.register', args: ['garden.sow', { $callback: 1 }] }), { type: 'call', id: 3, method: 'commands.register', args: ['garden.sow', { $callback: 1 }] }],
        [say({ type: 'answer', id: 4, ok: true, value: { rows: [1, 2] } }), { type: 'answer', id: 4, ok: true, value: { rows: [1, 2] } }],
        [say({ type: 'answer', id: 4, ok: false, message: 'weeds' }), { type: 'answer', id: 4, ok: false, message: 'weeds' }],
    ])('reads %j', (raw, read) => {
        expect(readFrameMessage(raw)).toEqual(read)
    })

    it.each([
        ['nothing', null],
        ['text', 'ready'],
        ['no mark', { type: 'ready' }],
        ['another mark', { etherpkFrame: 2, type: 'ready' }],
        ['a type of the page’s', say({ type: 'init', init: {} })],
        ['a type from a prototype', say({ type: 'toString' })],
        ['a call with no id', say({ type: 'call', method: 'commands.has', args: [] })],
        ['a call with a negative id', say({ type: 'call', id: -1, method: 'commands.has', args: [] })],
        ['a call with a fraction for an id', say({ type: 'call', id: 1.5, method: 'commands.has', args: [] })],
        ['a call whose method is not a name', say({ type: 'call', id: 1, method: '__proto__', args: [] })],
        ['a call whose method has a bracket', say({ type: 'call', id: 1, method: 'commands["has"]', args: [] })],
        ['a call whose method is too long', say({ type: 'call', id: 1, method: `a.${'b'.repeat(90)}`, args: [] })],
        ['a call whose arguments are not a list', say({ type: 'call', id: 1, method: 'commands.has', args: 'x' })],
        ['a call with too many arguments', say({ type: 'call', id: 1, method: 'commands.has', args: Array.from({ length: FRAME_ARGS_MAX + 1 }, () => 1) })],
        ['a call carrying a Map', say({ type: 'call', id: 1, method: 'storage.set', args: [new Map()] })],
        ['a call carrying a Date', say({ type: 'call', id: 1, method: 'storage.set', args: [{ at: new Date(0) }] })],
        ['an answer with no verdict', say({ type: 'answer', id: 1, value: 1 })],
        ['a failure with no text', say({ type: 'failed' })],
    ])('refuses %s', (_name, raw) => {
        expect(readFrameMessage(raw)).toBeNull()
    })

    it('refuses a message that throws while it is read', () => {
        const raw = say({ type: 'call', id: 1, method: 'storage.set' })
        Object.defineProperty(raw, 'args', {
            get() {
                throw new Error('weeds')
            },
            enumerable: true,
        })
        expect(readFrameMessage(raw)).toBeNull()
    })

    it('keeps a failure as one short line of text', () => {
        const read = readFrameMessage(say({ type: 'failed', message: `one\ntwo\u0000${'x'.repeat(2000)}` }))
        const text = read?.type === 'failed' ? read.message : ''
        expect(text.startsWith('one two x')).toBe(true)
        expect(text.length).toBeLessThanOrEqual(FRAME_FAILURE_MAX)
    })

    it('takes text, numbers, lists, plain objects and bytes as data, and nothing with a prototype of its own', () => {
        expect(isFrameData({ a: [1, 'two', true, null, undefined, { b: new Uint8Array(2) }], c: new ArrayBuffer(1) })).toBe(true)
        expect(isFrameData(Object.create(null))).toBe(true)
        expect(isFrameData(new Map())).toBe(false)
        expect(isFrameData({ at: new Date(0) })).toBe(false)
        expect(isFrameData([() => 1])).toBe(false)
        expect(isFrameData(Symbol('x'))).toBe(false)
        class Bed {}
        expect(isFrameData(new Bed())).toBe(false)
    })

    it('refuses data that nests without end, without walking it for ever', () => {
        let deep: unknown = 1
        for (let n = 0; n < 100; n++) deep = [deep]
        expect(isFrameData(deep)).toBe(false)
    })
})

describe('a key a frame passes on', () => {
    it('is read with its modifiers, each true only when the frame said true', () => {
        expect(readFrameMessage(say({ type: 'key', key: 'j', code: 'KeyJ', alt: true, ctrl: 'yes', shift: 1 }))).toEqual({ type: 'key', key: 'j', code: 'KeyJ', alt: true, ctrl: false, meta: false, shift: false })
        expect(readFrameMessage(say({ type: 'key', key: '', code: 'KeyJ' }))).toBeNull()
        expect(readFrameMessage(say({ type: 'key', key: 'x'.repeat(33), code: 'KeyJ' }))).toBeNull()
        expect(readFrameMessage(say({ type: 'key', key: 'j' }))).toBeNull()
    })

    it('is a chord with Alt, Control or Command, or Escape or a function key alone, and never a key that types', () => {
        const key = (name: string, held: Partial<{ alt: boolean; ctrl: boolean; meta: boolean }> = {}) => ({ key: name, alt: false, ctrl: false, meta: false, ...held })
        expect(isChord(key('j', { alt: true }))).toBe(true)
        expect(isChord(key('k', { ctrl: true }))).toBe(true)
        expect(isChord(key('k', { meta: true }))).toBe(true)
        expect(isChord(key('Escape'))).toBe(true)
        expect(isChord(key('F2'))).toBe(true)
        expect(isChord(key('j'))).toBe(false)
        expect(isChord(key('Enter'))).toBe(false)
        expect(isChord(key('F'))).toBe(false)
    })
})

describe('a function among a call’s arguments', () => {
    it('crosses as a callback, and comes back as a function that runs it', async () => {
        const kept: ((...args: unknown[]) => unknown)[] = []
        const sow = (bed: unknown) => `sown in ${String(bed)}`
        const sent = withCallbacks(['garden.sow', { run: sow, title: 'Sow' }, [sow]], (callback) => kept.push(callback) - 1)
        expect(sent).toEqual(['garden.sow', { run: { $callback: 0 }, title: 'Sow' }, [{ $callback: 1 }]])
        expect(isFrameData(sent)).toBe(true)

        const back = withoutCallbacks(sent, (callback) => (...args) => Promise.resolve(kept[callback](...args))) as [string, { run(bed: string): Promise<string>; title: string }, unknown[]]
        expect(back[1].title).toBe('Sow')
        await expect(back[1].run('the first bed')).resolves.toBe('sown in the first bed')
    })

    it('is a callback only as an object with that one key and a whole number', () => {
        expect(isFrameCallback({ $callback: 2 })).toBe(true)
        expect(isFrameCallback({ $callback: 2, more: 1 })).toBe(false)
        expect(isFrameCallback({ $callback: -1 })).toBe(false)
        expect(isFrameCallback({ $callback: '2' })).toBe(false)
        expect(isFrameCallback(null)).toBe(false)
    })

    it('leaves bytes as they are', () => {
        const bytes = new Uint8Array([1, 2, 3])
        expect(withoutCallbacks(withCallbacks([bytes], () => 0), () => () => Promise.resolve())[0]).toBe(bytes)
    })
})

describe('a message either side posts', () => {
    it('carries the mark', () => {
        expect(marked({ type: 'ready' })).toEqual({ etherpkFrame: 1, type: 'ready' })
    })
})
