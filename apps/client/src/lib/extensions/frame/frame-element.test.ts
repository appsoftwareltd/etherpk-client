import { describe, expect, it } from 'vitest'

import { KEYS_A_SECOND_MAX, lineHeightRatio, readyKind, takesKey } from './frame-element'

const altJ = { type: 'key', key: 'j', code: 'KeyJ', alt: true, ctrl: false, meta: false, shift: false } as const
const typing = { frameHasKeyboard: true, pagePressed: true, keysThisSecond: 0 }

describe('a key a frame passes on to the page', () => {
    it('is taken as a chord from the frame that has the keyboard, in a page somebody has just pressed in', () => {
        expect(takesKey(altJ, typing)).toBe(true)
    })

    it('is not taken from a frame that does not have the keyboard: a frame nobody types in presses no chord', () => {
        expect(takesKey(altJ, { ...typing, frameHasKeyboard: false })).toBe(false)
    })

    it('is not taken when nobody has pressed anything in the page', () => {
        expect(takesKey(altJ, { ...typing, pagePressed: false })).toBe(false)
    })

    it('is not taken when it would type: a letter, Enter', () => {
        expect(takesKey({ ...altJ, alt: false }, typing)).toBe(false)
        expect(takesKey({ ...altJ, key: 'Enter', alt: false }, typing)).toBe(false)
    })

    it('is not taken past what a person presses in a second', () => {
        expect(takesKey(altJ, { ...typing, keysThisSecond: KEYS_A_SECOND_MAX })).toBe(false)
    })
})

describe('the page’s line height, as a frame is handed it', () => {
    it('is a number of the font’s size, so smaller text in a frame has closer lines as it does in the page', () => {
        expect(lineHeightRatio('24px', '16px')).toBe('1.5')
        expect(lineHeightRatio('20px', '14px')).toBe('1.429')
    })

    it('stays as the browser said it where it is not in pixels', () => {
        expect(lineHeightRatio('normal', '16px')).toBe('normal')
        expect(lineHeightRatio('1.5', '16px')).toBe('1.5')
    })
})

describe('a frame that says it is ready', () => {
    const first = {}
    const second = {}

    it('is handed the code the first time', () => {
        expect(readyKind(null, first)).toBe('first')
    })

    it('is not heard again from the same window: the extension said it, or sent its frame to another page', () => {
        expect(readyKind(first, first)).toBe('own')
    })

    it('was moved by the page when it speaks from a new window, which loaded the address the page set', () => {
        expect(readyKind(first, second)).toBe('moved')
    })
})
