/**
 * The page's side of the reader's Worker. The Worker, and the library it loads, start with the first
 * call. Once closed, a client refuses every call and starts no Worker.
 */
import { type GitReadSource, ReaderError } from '../source'
import type { ReaderRequest, ReaderResponse } from './reader-worker'

export interface ReaderClient extends GitReadSource {
    dispose(): void
}

export type ReaderWorker = Pick<Worker, 'postMessage' | 'terminate' | 'addEventListener'>

const startWorker = (): ReaderWorker => new Worker(new URL('./reader-worker.ts', import.meta.url), { type: 'module' })

/** Longer than any read of a repository within the caps takes. A Worker past it is ended. */
const TIMEOUT_MS = 60_000

export function createReaderClient(handle: FileSystemDirectoryHandle, start: () => ReaderWorker = startWorker, timeoutMs = TIMEOUT_MS): ReaderClient {
    let worker: ReaderWorker | null = null
    let disposed = false
    let next = 0
    const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>()

    function settle(id: number) {
        const held = waiting.get(id)
        if (held) clearTimeout(held.timer)
        waiting.delete(id)
        return held
    }

    /** End the Worker, and everything that waits on it. The next call starts another. */
    function end(error: Error): void {
        worker?.terminate()
        worker = null
        for (const id of [...waiting.keys()]) settle(id)?.reject(error)
    }

    function running(): ReaderWorker {
        if (worker) return worker
        const started = start()
        worker = started
        started.addEventListener('message', ((event: MessageEvent<ReaderResponse>) => {
            const held = settle(event.data.id)
            if (event.data.ok) held?.resolve(event.data.result)
            else held?.reject(new ReaderError(event.data.reason, event.data.message))
        }) as EventListener)
        // A message the page could not take in would leave its call waiting.
        for (const type of ['error', 'messageerror']) {
            started.addEventListener(type, () => {
                if (worker === started) end(new ReaderError('unreadable', 'The reader stopped.'))
            })
        }
        started.postMessage({ type: 'open', handle } satisfies ReaderRequest)
        return started
    }

    const closed = () => new ReaderError('unreadable', 'The folder was closed.')

    function call<T>(method: keyof GitReadSource, ...args: unknown[]): Promise<T> {
        if (disposed) return Promise.reject(closed())
        return new Promise<T>((resolve, reject) => {
            const id = next++
            const timer = setTimeout(() => end(new ReaderError('too-large', 'Reading the repository took too long.')), timeoutMs)
            waiting.set(id, { resolve: resolve as (result: unknown) => void, reject, timer })
            try {
                running().postMessage({ type: 'call', id, method, args } satisfies ReaderRequest)
            } catch (error) {
                end(new ReaderError('unreadable', error instanceof Error ? error.message : String(error)))
            }
        })
    }

    return {
        status: () => call('status'),
        log: (limit) => call('log', limit),
        commitDetails: (oid, parent) => call('commitDetails', oid, parent),
        blob: (rev, path) => call('blob', rev, path),
        dispose() {
            disposed = true
            end(closed())
        },
    }
}
