import { describe, expect, it, vi } from 'vitest'

import type { FrameMessage } from '../frame-protocol'
import { createRuntimeBridge } from './runtime-bridge'

function bridge() {
    const posted: FrameMessage[] = []
    const reported: string[] = []
    const end = createRuntimeBridge(
        (message) => void posted.push(message),
        (text) => void reported.push(text),
    )
    return { end, posted, reported }
}

describe('the frame’s end of the messages', () => {
    it('posts a call and resolves with the Client’s answer, or rejects with its words', async () => {
        const { end, posted } = bridge()
        const read = end.call('documents.read', 'Garden')
        const erased = end.call('documents.erase', 'Garden')
        expect(posted).toEqual([
            { type: 'call', id: 0, method: 'documents.read', args: ['Garden'] },
            { type: 'call', id: 1, method: 'documents.erase', args: ['Garden'] },
        ])
        end.receive({ type: 'answer', id: 0, ok: true, value: ['- water the beans'] })
        end.receive({ type: 'answer', id: 1, ok: false, message: 'not part of the Extension API' })
        await expect(read).resolves.toEqual(['- water the beans'])
        await expect(erased).rejects.toThrow('not part of the Extension API')
    })

    it('sends a function as a callback, runs it when the Client invokes it, and answers what it returns', async () => {
        const { end, posted } = bridge()
        const sow = vi.fn((bed: unknown) => `sown in ${String(bed)}`)
        end.add('commands.register', 'garden.sow', sow)
        expect(posted[0]).toEqual({ type: 'call', id: 0, method: 'commands.register', args: [0, 'garden.sow', { $callback: 0 }] })
        end.receive({ type: 'invoke', id: 7, callback: 0, args: ['the first bed'] })
        await Promise.resolve()
        expect(posted.at(-1)).toEqual({ type: 'answer', id: 7, ok: true, value: 'sown in the first bed' })
    })

    it('answers a callback that throws, or one that rejects, with its words, and writes them in the frame’s console', async () => {
        const { end, posted, reported } = bridge()
        end.add('commands.register', 'garden.sow', () => {
            throw new Error('no beans')
        })
        end.add('commands.register', 'garden.reap', () => Promise.reject(new Error('too early')))
        end.receive({ type: 'invoke', id: 1, callback: 0, args: [] })
        end.receive({ type: 'invoke', id: 2, callback: 1, args: [] })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(posted.filter((message) => message.type === 'answer')).toEqual([
            { type: 'answer', id: 1, ok: false, message: 'no beans' },
            { type: 'answer', id: 2, ok: false, message: 'too early' },
        ])
        expect(reported).toEqual(['[extension] a function EtherPK called failed', '[extension] a function EtherPK called failed'])
    })

    it('takes a registration back once, and its callback with it', async () => {
        const { end, posted } = bridge()
        const undo = end.add('commands.register', 'garden.sow', () => 'sown')
        undo()
        undo()
        expect(posted.filter((message) => message.type === 'call' && message.method === 'registrations.drop')).toEqual([{ type: 'call', id: 1, method: 'registrations.drop', args: [0] }])
        end.receive({ type: 'invoke', id: 3, callback: 0, args: [] })
        expect(posted.at(-1)).toEqual({ type: 'answer', id: 3, ok: false, message: 'That callback was taken back.' })
    })

    it('says so in the console when the Client refuses what was added, and drops nothing for it later', async () => {
        const { end, posted, reported } = bridge()
        const undo = end.add('commands.register', 'sow', () => 'sown')
        end.receive({ type: 'answer', id: 0, ok: false, message: 'Command "sow" must start with "garden."' })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(reported).toEqual(['[extension] context.commands.register was refused'])
        undo()
        expect(posted.filter((message) => message.type === 'call')).toHaveLength(1)
    })

    it('holds the copies the Client hands over and pushes, and tells whoever listens', () => {
        const { end } = bridge()
        end.setCopies({ theme: { dark: false }, settings: { rows: '3' } })
        expect(end.copy('theme')).toEqual({ dark: false })
        const heard: unknown[] = []
        const stop = end.onCopy('theme', (value) => heard.push(value))
        end.receive({ type: 'push', key: 'theme', value: { dark: true } })
        expect(end.copy('theme')).toEqual({ dark: true })
        stop()
        end.receive({ type: 'push', key: 'theme', value: { dark: false } })
        expect(heard).toEqual([{ dark: true }])
    })

    it('rejects a call whose arguments cannot be posted', async () => {
        const end = createRuntimeBridge(() => {
            throw new Error('could not be cloned')
        })
        await expect(end.call('storage.set', 'bed', 1)).rejects.toThrow('cannot be sent to EtherPK')
    })

    it('refuses a call holding what EtherPK does not take, which the Client would drop unanswered', async () => {
        const { end, posted } = bridge()
        await expect(end.call('records.set', 'sown', new Date(0))).rejects.toThrow('context.records.set was given something EtherPK does not take')
        await expect(end.call('storage.set', 'beds', new Set(['north']))).rejects.toThrow('not a Date, a Map, a Set')
        expect(() => end.add('commands.register', 'garden.sow', () => {}, new Map())).not.toThrow()
        expect(posted).toEqual([])
    })

    it('answers as nothing, and says so, a callback that returns what EtherPK does not take', async () => {
        const { end, posted, reported } = bridge()
        end.add('commands.register', 'garden.sow', () => new Map([['beans', 1]]))
        end.receive({ type: 'invoke', id: 1, callback: 0, args: [] })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(posted.at(-1)).toEqual({ type: 'answer', id: 1, ok: true, value: undefined })
        expect(reported.at(-1)).toContain('answered with something EtherPK does not take')
    })
})
