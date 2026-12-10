import { describe, expect, it, vi } from 'vitest'

import { AssetRefusedError, HttpFailure } from './synced/server-asset-store'
import { explainUploadFailure, uploadFailureMessage } from './upload-failure'

describe('what a person is told when a file could not be uploaded', () => {
    it('names the file and the plan limit that refused it', () => {
        expect(uploadFailureMessage(new AssetRefusedError('asset_size_limit'), ['garden.png'])).toBe(
            "garden.png was not uploaded, because it is larger than your plan's limit for a single file.",
        )
        expect(uploadFailureMessage(new AssetRefusedError('owned_storage_limit'), ['a.png', 'b.png'])).toBe(
            'Not every file was uploaded, because your account has no storage left.',
        )
    })

    it('says the Sync Server refused the file, and what to do, never the status code', () => {
        const told = uploadFailureMessage(new HttpFailure(400, 'asset begin failed: 400'), ['garden.png'])
        expect(told).toBe('The Sync Server refused to store garden.png. Try again in a moment. If it is refused again, the server needs attention.')
        expect(told).not.toMatch(/400|asset begin/)
        expect(uploadFailureMessage(new HttpFailure(400, 'asset begin failed: 400'), ['a.png', 'b.png'])).toBe(
            'The Sync Server refused to store the files. Try again in a moment. If they are refused again, the server needs attention.',
        )
    })

    it('says a file too large for the server is too large', () => {
        expect(uploadFailureMessage(new HttpFailure(413, 'chunk 1 upload failed: 413'), ['film.webm'])).toBe(
            'film.webm was not uploaded, because the Sync Server does not accept a file this large.',
        )
    })

    it('passes on a sentence the app wrote for the person', () => {
        expect(uploadFailureMessage(new Error('This document is locked.'), ['a.png'])).toBe('This document is locked.')
    })

    it('never passes on what the JavaScript engine wrote: an unexpected error is said plainly, its detail left to the console', () => {
        // A regular expression too large to compile once reached the toast word for word, with the
        // whole image source in it (2026-11-02).
        for (const fault of [new SyntaxError('Invalid regular expression: /^\\s*(?:-\\s)/: Regular expression too large'), new TypeError('x is undefined'), new RangeError('Invalid array length')]) {
            const one = uploadFailureMessage(fault, ['garden.png'])
            expect(one).toBe('garden.png was not uploaded, because of an unexpected error. Try again. If it fails again, the details are in the browser console.')
            expect(one).not.toContain(fault.message)
            expect(uploadFailureMessage(fault, ['a.png', 'b.png'])).toBe(
                'Not every file was uploaded, because of an unexpected error. Try again. If it fails again, the details are in the browser console.',
            )
        }
    })

    it('logs the detail for a developer, and hands back an error carrying the plain words', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const cause = new HttpFailure(400, 'asset begin failed: 400')
        const told = explainUploadFailure(cause, ['garden.png'])
        expect(told.message).toBe(uploadFailureMessage(cause, ['garden.png']))
        expect(told.cause).toBe(cause)
        expect(warn).toHaveBeenCalledWith('[upload] a file could not be uploaded', cause)
        warn.mockRestore()
    })

    it('leaves a cancellation as it is, so it still reads as one', () => {
        const abort = new DOMException('stopped', 'AbortError')
        expect(explainUploadFailure(abort, ['a.png'])).toBe(abort)
    })
})
