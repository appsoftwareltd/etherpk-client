/**
 * The reader in a Worker: a status reads thousands of files and hashes some of them, and a
 * repository made to be slow must not hold the page (ADR 0202).
 */
import './buffer-global'
import type { GitReadSource } from '../source'
import { ReaderError } from '../source'
import { createReader } from './reader'
import { handleFiles } from './repo-files'

export type ReaderRequest = { type: 'open'; handle: FileSystemDirectoryHandle } | { type: 'call'; id: number; method: keyof GitReadSource; args: unknown[] }
export type ReaderResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; reason: ReaderError['reason']; message: string }

let reader: GitReadSource | null = null
const post = (response: ReaderResponse) => (self as unknown as Worker).postMessage(response)

self.addEventListener('message', (event: MessageEvent<ReaderRequest>) => {
    const request = event.data
    if (request.type === 'open') {
        reader = createReader(handleFiles(request.handle))
        return
    }
    void (async () => {
        try {
            const method = reader?.[request.method] as ((...args: unknown[]) => Promise<unknown>) | undefined
            if (!method) throw new ReaderError('unreadable', 'the reader is not open')
            post({ id: request.id, ok: true, result: await method(...request.args) })
        } catch (error) {
            const { reason, message } = error instanceof ReaderError ? error : new ReaderError('unreadable', String(error))
            post({ id: request.id, ok: false, reason, message })
        }
    })()
})
