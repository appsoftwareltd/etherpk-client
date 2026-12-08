import { describe, expect, it } from 'vitest'

import { addedFileNote, assetsNote, withAddedFileNote } from './file-notes'

describe('what is said about a Protected Document_s files', () => {
    it('says on a synced graph that the files are encrypted for the graph and any member can open them', () => {
        expect(assetsNote('server')).toBe(
            'Images and files attached to this document are not protected by your passphrase: they are encrypted for the graph, so any member can open them, and a link to one from any other document shows it.',
        )
        expect(addedFileNote('server')).toBe('Files are not protected with this document: any member of the graph can open them.')
    })

    it('says on a folder graph that the files are ordinary files in the folder', () => {
        expect(assetsNote('filesystem')).toContain('saved as ordinary files in the graph folder')
        expect(addedFileNote('filesystem')).toBe('Files are not protected with this document: they are ordinary files in the graph folder.')
    })

    it('never names a store it does not know', () => {
        for (const note of [assetsNote(null), addedFileNote(null)]) {
            expect(note).not.toMatch(/folder|member|passphrase/)
            expect(note).toContain('not protected')
        }
    })

    it('puts the short note after the outcome, as two sentences', () => {
        expect(withAddedFileNote('1 asset uploaded', 'server')).toBe('1 asset uploaded. Files are not protected with this document: any member of the graph can open them.')
        expect(withAddedFileNote('Added to the graph, after the link in Garden.', 'filesystem')).toBe(
            'Added to the graph, after the link in Garden. Files are not protected with this document: they are ordinary files in the graph folder.',
        )
        expect(withAddedFileNote('', 'server')).toBe(addedFileNote('server'))
    })
})
