import { describe, expect, it } from 'vitest'

import { SAVE_AS_YOU_TYPE_SETTING, saveAsYouType, setSaveAsYouType } from './save-as-you-type'

describe('Save as you type', () => {
    it('is off unless the person turned it on, and turning it off clears the setting', () => {
        const kept = new Map<string, string>()
        const settings = { get: (key: string) => kept.get(key), set: (key: string, value: string | null) => void (value === null ? kept.delete(key) : kept.set(key, value)) }
        expect(saveAsYouType(settings)).toBe(false)
        setSaveAsYouType(settings, true)
        expect(saveAsYouType(settings)).toBe(true)
        setSaveAsYouType(settings, false)
        expect(kept.has(SAVE_AS_YOU_TYPE_SETTING)).toBe(false)
        kept.set(SAVE_AS_YOU_TYPE_SETTING, 'yes')
        expect(saveAsYouType(settings)).toBe(false)
    })
})
