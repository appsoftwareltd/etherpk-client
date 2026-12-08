import { describe, expect, it } from 'vitest'

import { PANEL_SHARE, oneOf, panelShareOf, readLibraryChoices, rememberLibraryChoice } from './library-choices'

function memory(initial: Record<string, string> = {}) {
    const held = new Map(Object.entries(initial))
    return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) }
}

describe('what the Library remembers on a device', () => {
    it('keeps each choice beside the others', () => {
        const store = memory()
        rememberLibraryChoice('documentSort', 'kind', store)
        rememberLibraryChoice('fileLayout', 'grid', store)
        expect(readLibraryChoices(store)).toEqual({ documentSort: 'kind', fileLayout: 'grid' })
    })

    it('reads nothing from storage that holds something else', () => {
        expect(readLibraryChoices(memory({ 'etherpk.library.choices': 'not json' }))).toEqual({})
        expect(readLibraryChoices(memory({ 'etherpk.library.choices': '[1,2]' }))).toEqual({})
        expect(readLibraryChoices(memory({ 'etherpk.library.choices': '{"documentSort":7,"fileSort":"size"}' }))).toEqual({ fileSort: 'size' })
    })

    it('works with no storage, and with storage that refuses', () => {
        expect(readLibraryChoices(undefined)).toEqual({})
        const refusing = { getItem: () => null, setItem: () => { throw new Error('quota') } }
        expect(() => rememberLibraryChoice('fileSort', 'name', refusing)).not.toThrow()
    })

    it('takes a remembered value only when it is one the build knows', () => {
        expect(oneOf('kind', ['name', 'kind'], 'name')).toBe('kind')
        expect(oneOf('edited', ['name', 'kind'], 'name')).toBe('name')
        expect(oneOf(undefined, ['name', 'kind'], 'name')).toBe('name')
    })
})

describe("the share of the Files tab the file's panel takes", () => {
    it('is the remembered share, kept within the bounds that leave the list room', () => {
        expect(panelShareOf('52')).toBe(52)
        expect(panelShareOf('5')).toBe(PANEL_SHARE.min)
        expect(panelShareOf('99')).toBe(PANEL_SHARE.max)
        expect(panelShareOf('51.6')).toBe(52)
    })

    it('is the default where nothing, or nothing readable, is kept', () => {
        expect(panelShareOf(undefined)).toBe(PANEL_SHARE.default)
        expect(panelShareOf('wide')).toBe(PANEL_SHARE.default)
        // Wider than the 320px of a 900px tab it had before.
        expect(PANEL_SHARE.default).toBeGreaterThan(36)
    })

    it('is kept beside the other choices', () => {
        const store = memory()
        rememberLibraryChoice('filePanelShare', '48', store)
        expect(panelShareOf(readLibraryChoices(store).filePanelShare)).toBe(48)
    })
})
