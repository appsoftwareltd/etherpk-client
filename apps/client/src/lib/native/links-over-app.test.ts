import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * An account page opened from a Native App: on Android it opens in a browser tab over the app (a
 * Custom Tab), which returns to the app when closed, so the shell is asked for that; every other
 * shell, and every other link, goes to the system browser as before.
 */

const shell = vi.hoisted(() => ({ platform: 'android' as string | null, call: vi.fn(() => Promise.resolve(undefined)) }))

vi.mock('$app/navigation', () => ({ goto: vi.fn() }))
vi.mock('#lib/activity/notices.js', () => ({ showNotice: vi.fn() }))
vi.mock('./bridge.js', () => ({
    nativeBridge: () => (shell.platform ? { call: shell.call } : null),
    nativePlatform: () => shell.platform,
}))

import { linkOpening, openExternal } from './links'

beforeEach(() => {
    shell.call.mockClear()
})

describe('opening an address from a Native App', () => {
    it('asks Android to open an account page over the app', () => {
        shell.platform = 'android'
        openExternal('https://sync.example.com/account', { overApp: true })
        expect(shell.call).toHaveBeenCalledWith('shell.openExternal', { url: 'https://sync.example.com/account', overApp: true })
    })

    it('sends any other link to the system browser', () => {
        shell.platform = 'android'
        openExternal('https://example.com/garden')
        expect(shell.call).toHaveBeenCalledWith('shell.openExternal', { url: 'https://example.com/garden' })
    })

    it('sends an account page to the system browser where the shell has no tab over the app', () => {
        shell.platform = 'windows'
        openExternal('https://sync.example.com/account', { overApp: true })
        expect(shell.call).toHaveBeenCalledWith('shell.openExternal', { url: 'https://sync.example.com/account' })
    })
})

describe('how a link to another site opens, for the words its mark reads', () => {
    it('is the browser in a Native App, whatever the link asks', () => {
        shell.platform = 'android'
        expect(linkOpening('new-tab')).toBe('browser')
        expect(linkOpening('same-tab')).toBe('browser')
    })

    it('is what the link asks for in a browser', () => {
        shell.platform = null
        expect(linkOpening('new-tab')).toBe('new-tab')
        expect(linkOpening('same-tab')).toBe('same-tab')
    })
})
