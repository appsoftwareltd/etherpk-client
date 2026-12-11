import { describe, expect, it } from 'vitest'

import { defaultAppFailureWords, defaultAppWords, MAKE_DEFAULT, madeDefaultWords } from './default-app-words'

describe('the setting for opening markdown files', () => {
    it('offers the button until markdown files open in EtherPK', () => {
        expect(defaultAppWords('linux', true, 'other')?.action).toBe(MAKE_DEFAULT)
        expect(defaultAppWords('windows', true, 'unknown')?.action).toBe(MAKE_DEFAULT)
        expect(defaultAppWords('windows', true, null)?.action).toBe(MAKE_DEFAULT)
        expect(defaultAppWords('linux', true, 'default')).toEqual({ text: 'Markdown files open in EtherPK on this device.', action: null })
    })

    it('explains Always on Android, and is not there where the shell cannot set it', () => {
        expect(defaultAppWords('android', false, null)).toMatchObject({ action: null, text: expect.stringContaining('then choose Always') })
        expect(defaultAppWords('macos', false, null)).toBe(null)
    })

    it('says what a press did, and what to do when it could not', () => {
        expect(madeDefaultWords('done')).toBe('Markdown files open in EtherPK on this device.')
        expect(madeDefaultWords('settings')).toContain('Windows Settings is open at EtherPK')
        expect(defaultAppFailureWords('linux')).toContain('Open With')
        expect(defaultAppFailureWords('windows')).toContain('Always use this app')
    })
})
