import { describe, expect, it, vi } from 'vitest'

import { createReleaseFiles, memoryTextStore } from './release-files'

const BASE = '/extensions/video/fd0d62364514ff9ba649fdbe08cca87f/'

function server(files: Record<string, string>) {
    const asked: string[] = []
    const fetcher = vi.fn(async (url: string) => {
        asked.push(url)
        const path = url.replace('https://app.example.test', '')
        return path in files ? new Response(files[path]) : Response.json({ message: 'That release is no longer listed.' }, { status: 410 })
    })
    return { asked, fetcher: fetcher as unknown as typeof fetch }
}

describe('createReleaseFiles', () => {
    it('fetches a file from the Release Store once, and reads it from the device after that, offline too', async () => {
        const { asked, fetcher } = server({ [`${BASE}dist/main.js`]: 'export function activate() {}' })
        const files = createReleaseFiles({ origin: 'https://app.example.test', fetch: fetcher, store: memoryTextStore() })
        expect(await files.text(`${BASE}dist/main.js`)).toBe('export function activate() {}')
        expect(await files.text(`${BASE}dist/main.js`)).toBe('export function activate() {}')
        expect(asked).toEqual([`https://app.example.test${BASE}dist/main.js`])
    })

    it('says why the Release Store refused a file, and keeps nothing of it', async () => {
        const { fetcher } = server({})
        const store = memoryTextStore()
        const files = createReleaseFiles({ origin: 'https://app.example.test', fetch: fetcher, store })
        await expect(files.text(`${BASE}dist/main.js`)).rejects.toThrow('That release is no longer listed.')
        expect(await store.get(`${BASE}dist/main.js`)).toBeUndefined()
    })

    it('says the Release Store could not be reached when a file is not on the device and the device is offline', async () => {
        const files = createReleaseFiles({ origin: 'https://app.example.test', fetch: (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch, store: memoryTextStore() })
        await expect(files.text(`${BASE}dist/main.js`)).rejects.toThrow(/could not be reached/)
    })

    it('forgets a release’s files and no other release’s', async () => {
        const other = '/extensions/video/0123456789abcdef0123456789abcdef/'
        const { asked, fetcher } = server({ [`${BASE}dist/main.js`]: 'one', [`${other}dist/main.js`]: 'two' })
        const files = createReleaseFiles({ origin: 'https://app.example.test', fetch: fetcher, store: memoryTextStore() })
        await files.text(`${BASE}dist/main.js`)
        await files.text(`${other}dist/main.js`)
        await files.forget('video', 'fd0d62364514ff9ba649fdbe08cca87f')
        await files.text(`${other}dist/main.js`)
        await files.text(`${BASE}dist/main.js`)
        expect(asked.filter((url) => url.includes(other))).toHaveLength(1)
        expect(asked.filter((url) => url.includes(BASE))).toHaveLength(2)
    })

    it('reads only release files: any other address is refused before anything is asked', async () => {
        const { asked, fetcher } = server({})
        const files = createReleaseFiles({ origin: 'https://app.example.test', fetch: fetcher, store: memoryTextStore() })
        for (const path of ['/api/extensions/directory', '/extensions/video/x/../../../secret', 'https://elsewhere.example/extensions/a/b/c.js', '/extensions/video/']) {
            await expect(files.text(path), path).rejects.toThrow(/not a file of a release/)
        }
        expect(asked).toEqual([])
    })
})
