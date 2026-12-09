import { describe, expect, it } from 'vitest'

import { generalFields, readGeneralFields, sameGeneral, type GeneralSaved } from './general-settings'

const SAVED: GeneralSaved = {
    name: 'Garden',
    settings: { defaultMaxImageDisplaySize: '640', recentDocumentCount: 8, favourites: ['Kitchen'], toolbarColor: '#fcd34d' },
}

describe('the General tab of Settings', () => {
    it('reads back what it shows: an untouched tab saves nothing new', () => {
        const read = readGeneralFields(generalFields(SAVED), SAVED)
        expect(read.errors).toEqual({})
        expect(sameGeneral(read.saved, SAVED)).toBe(true)
    })

    it('keeps the keys it does not edit, such as the favourites', () => {
        const read = readGeneralFields({ ...generalFields(SAVED), codeLanguage: 'python' }, SAVED)
        expect(read.saved.settings.favourites).toEqual(['Kitchen'])
        expect(read.saved.settings.defaultCodeLanguage).toBe('python')
    })

    it('refuses a field that holds no value at that field, keeps what was saved for it, and applies the rest', () => {
        const read = readGeneralFields({ ...generalFields(SAVED), displaySize: 'huge', toolbarColor: '#1E90FF' }, SAVED)
        expect(Object.keys(read.errors)).toEqual(['displaySize'])
        expect(read.saved.settings.defaultMaxImageDisplaySize).toBe('640')
        expect(read.saved.settings.toolbarColor).toBe('#1e90ff')
    })

    it('refuses a blank name and keeps the name the graph had', () => {
        const read = readGeneralFields({ ...generalFields(SAVED), name: '   ' }, SAVED)
        expect(read.errors.name).toBe('Give the graph a name.')
        expect(read.saved.name).toBe('Garden')
    })

    it('saves a canonical size, and a blank field returns a setting to its default', () => {
        const read = readGeneralFields({ ...generalFields(SAVED), displaySize: '640X480', codeLanguage: '  ', toolbarColor: null }, SAVED)
        expect(read.saved.settings.defaultMaxImageDisplaySize).toBe('640x480')
        expect('defaultCodeLanguage' in read.saved.settings).toBe(false)
        expect('toolbarColor' in read.saved.settings).toBe(false)
    })

    it('refuses a recent count outside its range, or none at all', () => {
        expect(readGeneralFields({ ...generalFields(SAVED), recentCount: 0 }, SAVED).errors.recentCount).toMatch(/Recent documents/)
        expect(readGeneralFields({ ...generalFields(SAVED), recentCount: '' }, SAVED).errors.recentCount).toMatch(/Recent documents/)
    })

    it('compares settings by what they hold, whatever order their keys are in', () => {
        const reordered: GeneralSaved = { name: 'Garden', settings: { toolbarColor: '#fcd34d', favourites: ['Kitchen'], recentDocumentCount: 8, defaultMaxImageDisplaySize: '640' } }
        expect(sameGeneral(reordered, SAVED)).toBe(true)
        expect(sameGeneral({ ...SAVED, name: 'Kitchen' }, SAVED)).toBe(false)
    })
})
