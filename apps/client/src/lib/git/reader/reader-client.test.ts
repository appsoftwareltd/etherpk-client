import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ReaderError } from '../source'
import { type ReaderWorker, createReaderClient } from './reader-client'
import type { ReaderRequest, ReaderResponse } from './reader-worker'

const HANDLE = { name: 'notes' } as FileSystemDirectoryHandle

/** Workers that keep what they were told, and answer when a test says so. */
function workers() {
    const all: Array<{ sent: ReaderRequest[]; ended: boolean; answer(response: ReaderResponse): void; fail(type?: string): void }> = []
    const start = (): ReaderWorker => {
        const listeners = new Map<string, EventListener>()
        const at = {
            sent: [] as ReaderRequest[],
            ended: false,
            answer: (response: ReaderResponse) => listeners.get('message')!({ data: response } as MessageEvent),
            fail: (type = 'error') => listeners.get(type)?.(new Event(type)),
        }
        all.push(at)
        return {
            postMessage: (message: ReaderRequest) => void at.sent.push(message),
            terminate: () => (at.ended = true),
            addEventListener: (type: string, listener: EventListener) => void listeners.set(type, listener),
        } as unknown as ReaderWorker
    }
    return { all, start }
}

const calls = (sent: ReaderRequest[]) => sent.flatMap((each) => (each.type === 'call' ? [each] : []))

describe('the page\'s side of the reader', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('starts one Worker, with the first call, and gives it the folder first', async () => {
        const { all, start } = workers()
        const client = createReaderClient(HANDLE, start)
        expect(all).toHaveLength(0)
        const read = [client.status(), client.log(5), client.commitDetails('c', null), client.blob('HEAD', 'a.md')]
        expect(all).toHaveLength(1)
        expect(all[0].sent[0]).toEqual({ type: 'open', handle: HANDLE })
        expect(calls(all[0].sent).map(({ method, args }) => [method, ...args])).toEqual([['status'], ['log', 5], ['commitDetails', 'c', null], ['blob', 'HEAD', 'a.md']])
        const ids = calls(all[0].sent).map((each) => each.id)
        // Each is settled by the answer with its own id, in whatever order they come.
        for (const id of [...ids].reverse()) all[0].answer({ id, ok: true, result: `answer ${id}` })
        expect(await Promise.all(read)).toEqual(ids.map((id) => `answer ${id}`))
    })

    it('fails with the reason the Worker gave', async () => {
        const { all, start } = workers()
        const read = createReaderClient(HANDLE, start).status()
        all[0].answer({ id: calls(all[0].sent)[0].id, ok: false, reason: 'worktree', message: 'a file' })
        await expect(read).rejects.toMatchObject({ reason: 'worktree', message: 'a file' })
    })

    it('ends a Worker that takes too long, with everything that waits on it, and starts another', async () => {
        const { all, start } = workers()
        const client = createReaderClient(HANDLE, start, 1_000)
        const read = [client.status(), client.log(5)].map((each) => each.catch((error: unknown) => error))
        vi.advanceTimersByTime(999)
        expect(all[0].ended).toBe(false)
        vi.advanceTimersByTime(1)
        expect(all[0].ended).toBe(true)
        for (const error of await Promise.all(read)) expect(error).toMatchObject({ reason: 'too-large' })
        const next = client.status()
        expect(all).toHaveLength(2)
        all[1].answer({ id: calls(all[1].sent)[0].id, ok: true, result: 'read' })
        expect(await next).toBe('read')
        // An answered call is not timed any longer.
        vi.advanceTimersByTime(10_000)
        expect(all[1].ended).toBe(false)
    })

    it.each(['error', 'messageerror'])('fails what waits when the Worker says %s, and an older Worker\'s fault ends nothing', async (type) => {
        const { all, start } = workers()
        const client = createReaderClient(HANDLE, start)
        const read = client.status()
        all[0].fail(type)
        await expect(read).rejects.toMatchObject({ reason: 'unreadable' })
        expect(all[0].ended).toBe(true)
        const next = client.status()
        all[0].fail(type)
        expect(all[1].ended).toBe(false)
        all[1].answer({ id: calls(all[1].sent)[0].id, ok: true, result: 'read' })
        expect(await next).toBe('read')
    })

    it('rejects what waits when it is closed, refuses every call after, and starts no Worker for one', async () => {
        const { all, start } = workers()
        const client = createReaderClient(HANDLE, start)
        const waiting = client.status()
        client.dispose()
        await expect(waiting).rejects.toBeInstanceOf(ReaderError)
        expect(all[0].ended).toBe(true)
        for (const call of [() => client.status(), () => client.log(1), () => client.commitDetails('c', null), () => client.blob('HEAD', 'a.md')]) {
            await expect(call()).rejects.toMatchObject({ reason: 'unreadable', message: 'The folder was closed.' })
        }
        expect(all).toHaveLength(1)
        const unused = createReaderClient(HANDLE, start)
        unused.dispose()
        await expect(unused.status()).rejects.toBeInstanceOf(ReaderError)
        expect(all).toHaveLength(1)
        expect(vi.getTimerCount()).toBe(0)
    })

    it('fails a call whose Worker could not be started, and times nothing for it', async () => {
        const client = createReaderClient(HANDLE, () => {
            throw new Error('no Worker')
        })
        await expect(client.status()).rejects.toMatchObject({ reason: 'unreadable', message: 'no Worker' })
        expect(vi.getTimerCount()).toBe(0)
    })
})
