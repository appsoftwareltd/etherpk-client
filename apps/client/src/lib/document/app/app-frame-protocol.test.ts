import { describe, expect, it } from 'vitest'

import { APP_HEIGHT_MAX, APP_HEIGHT_MIN } from './app-block'
import { APP_ERROR_MAX, APP_FRAME_ORIGIN, appDocumentMessage, fromAppFrame, readAppFrameMessage } from './app-frame-protocol'

describe('a message from an App Frame', () => {
    it.each([
        [{ etherpkApp: 1, type: 'ready' }, { type: 'ready' }],
        [{ etherpkApp: 1, type: 'started' }, { type: 'started' }],
        [{ etherpkApp: 1, type: 'height', height: 240.4 }, { type: 'height', height: 240 }],
        [{ etherpkApp: 1, type: 'error', message: 'beans is not defined' }, { type: 'error', message: 'beans is not defined' }],
    ])('reads %j', (raw, message) => {
        expect(readAppFrameMessage(raw)).toEqual(message)
    })

    it.each([
        ['nothing', null],
        ['text', 'ready'],
        ['a message with no mark', { type: 'ready' }],
        ['another page’s mark', { etherpkApp: 2, type: 'ready' }],
        ['a type it does not know', { etherpkApp: 1, type: 'document', html: '<p>' }],
        ['a type named after an object’s own part', { etherpkApp: 1, type: 'constructor' }],
        ['a height that is not a number', { etherpkApp: 1, type: 'height', height: '240' }],
        ['a height that is not finite', { etherpkApp: 1, type: 'height', height: Number.POSITIVE_INFINITY }],
        ['an error that is not text', { etherpkApp: 1, type: 'error', message: { toString: () => 'x' } }],
    ])('passes over %s', (_what, raw) => {
        expect(readAppFrameMessage(raw)).toBeNull()
    })

    it('holds a height to what a frame may be', () => {
        expect(readAppFrameMessage({ etherpkApp: 1, type: 'height', height: 1 })).toEqual({ type: 'height', height: APP_HEIGHT_MIN })
        expect(readAppFrameMessage({ etherpkApp: 1, type: 'height', height: 1e9 })).toEqual({ type: 'height', height: APP_HEIGHT_MAX })
        expect(readAppFrameMessage({ etherpkApp: 1, type: 'height', height: -50 })).toEqual({ type: 'height', height: APP_HEIGHT_MIN })
    })

    it('keeps an error as one short line of text', () => {
        const read = readAppFrameMessage({ etherpkApp: 1, type: 'error', message: `one\ntwo\u0000${'x'.repeat(1000)}` })
        expect(read?.type).toBe('error')
        const text = read?.type === 'error' ? read.message : ''
        expect(text.startsWith('one two x')).toBe(true)
        expect(text).toHaveLength(APP_ERROR_MAX)
    })

    it('comes from an App Frame only when it arrives with no origin', () => {
        expect(APP_FRAME_ORIGIN).toBe('null')
        expect(fromAppFrame('null')).toBe(true)
        // The page in the frame came without its sandbox: it speaks from the Client's own origin.
        expect(fromAppFrame('https://notes.example.com')).toBe(false)
        expect(fromAppFrame('')).toBe(false)
    })

    it('hands a frame its document under the same mark', () => {
        expect(appDocumentMessage('<p>Beans</p>')).toEqual({ etherpkApp: 1, type: 'document', html: '<p>Beans</p>' })
    })
})
