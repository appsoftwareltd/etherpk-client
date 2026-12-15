import { checkedFramePage, isFramePolicy } from '@appsoftwareltd/etherpk-native-bridge/extension-frame-pages'
import { describe, expect, it } from 'vitest'

import { framePageOf } from './native-frame-pages'
import type { FramedEntry } from './framed-extension'

const entry = (hosts: string[]) =>
    ({
        id: 'video',
        base: '/extensions/video/fd0d62364514ff9ba649fdbe08cca87f/',
        source: 'loaded',
        package: { manifest: { id: 'video', displayName: 'Videos', hosts, isolation: 'frames' } },
    }) as unknown as FramedEntry

describe('framePageOf', () => {
    it('writes a page every shell keeps: the Client’s own policy, for the release the base names', async () => {
        const page = await framePageOf(entry(['https://www.youtube.com', 'https://i.ytimg.com']), 'https://installed.app.etherpk.com')
        expect(page.id).toBe('video')
        expect(page.key).toBe('fd0d62364514ff9ba649fdbe08cca87f')
        expect(isFramePolicy(page.policy)).toBe(true)
        expect(checkedFramePage(page)).not.toBeNull()
        expect(page.policy).toContain('connect-src https://www.youtube.com https://i.ytimg.com')
        expect(page.page.startsWith('<!doctype html>')).toBe(true)
    })

    it('runs the app’s own Frame Runtime, allowed by its hash', async () => {
        const { hash, script } = await import('virtual:etherpk-extension-frame')
        const page = await framePageOf(entry([]), 'https://installed.app.etherpk.com')
        expect(page.page).toContain(script)
        expect(page.policy).toContain(`script-src 'sha256-${hash}' blob:`)
        expect(page.policy).toContain("connect-src 'none'")
    })

    it('leaves out a declared host that is the app’s own origin', async () => {
        const page = await framePageOf(entry(['https://installed.app.etherpk.com', 'https://vimeo.com']), 'https://installed.app.etherpk.com')
        expect(page.policy).toContain('connect-src https://vimeo.com')
        expect(page.policy).not.toContain('https://installed.app.etherpk.com')
    })

    it('refuses an entry whose files are not a release’s', async () => {
        await expect(framePageOf({ ...entry([]), base: '/somewhere/else/' } as FramedEntry, 'https://installed.app.etherpk.com')).rejects.toThrow()
    })
})
