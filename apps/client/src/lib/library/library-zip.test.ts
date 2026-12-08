import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { zipEntryNames, zipFiles } from './library-zip'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('zipEntryNames', () => {
    it('keeps a name that is free and numbers one that is taken, before the extension', () => {
        expect(zipEntryNames(['plan.pdf', 'beans.png', 'plan.pdf', 'plan.pdf'])).toEqual(['plan.pdf', 'beans.png', 'plan (2).pdf', 'plan (3).pdf'])
    })

    it('treats names that differ only by case as the same', () => {
        expect(zipEntryNames(['Plan.pdf', 'plan.PDF'])).toEqual(['Plan.pdf', 'plan (2).pdf'])
    })

    it('does not hand a numbered name to two files', () => {
        expect(zipEntryNames(['plan.pdf', 'plan (2).pdf', 'plan.pdf'])).toEqual(['plan.pdf', 'plan (2).pdf', 'plan (3).pdf'])
    })

    it('numbers a name with no extension, names a file with no name, and keeps every entry out of a folder', () => {
        expect(zipEntryNames(['README', 'README', '', 'a/b\\c.txt'])).toEqual(['README', 'README (2)', 'file', 'a-b-c.txt'])
    })
})

describe('zipFiles', () => {
    it('holds each file as it was given, under a name of its own', async () => {
        const blob = zipFiles([
            { name: 'pond-notes.txt', bytes: bytes('liner 4 by 6') },
            { name: 'pond-notes.txt', bytes: bytes('second liner') },
        ])
        expect(blob.type).toBe('application/zip')
        const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()))
        expect(Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, strFromU8(data)]))).toEqual({
            'pond-notes.txt': 'liner 4 by 6',
            'pond-notes (2).txt': 'second liner',
        })
    })
})
