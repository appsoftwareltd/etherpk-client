import { describe, expect, it } from 'vitest'

import { FILE_RENAME_HINTS, fileRenameAnswer, fileRenameHint } from './library-file-rename'

describe('what a typed name asks of a file', () => {
    it('renames to the name typed, with the extension the file has', () => {
        expect(fileRenameAnswer('seed-list.pdf', 'Seed Orders 2027')).toEqual({ kind: 'rename', name: 'Seed Orders 2027.pdf' })
    })

    it('leaves the spaces around the name out', () => {
        expect(fileRenameAnswer('seed-list.pdf', '  Seed Orders  ')).toEqual({ kind: 'rename', name: 'Seed Orders.pdf' })
    })

    it('keeps a dot typed in the name as part of the name', () => {
        expect(fileRenameAnswer('bean-rows.png', 'bean-rows.v2')).toEqual({ kind: 'rename', name: 'bean-rows.v2.png' })
    })

    it('renames a file that has no extension to the name alone', () => {
        expect(fileRenameAnswer('README', 'Notes')).toEqual({ kind: 'rename', name: 'Notes' })
    })

    it('asks for nothing when the name is the one the file has', () => {
        expect(fileRenameAnswer('seed-list.pdf', 'seed-list')).toEqual({ kind: 'unchanged' })
        expect(fileRenameAnswer('seed-list.pdf', ' seed-list ')).toEqual({ kind: 'unchanged' })
    })

    it('refuses a name of no characters', () => {
        expect(fileRenameAnswer('seed-list.pdf', '')).toEqual({ kind: 'empty' })
        expect(fileRenameAnswer('seed-list.pdf', '   ')).toEqual({ kind: 'empty' })
    })
})

describe('the line under the name field', () => {
    it('says the links are updated when a document links to the file', () => {
        expect(fileRenameHint(2)).toBe(FILE_RENAME_HINTS.linked)
    })

    it('says no document links to the file when none does', () => {
        expect(fileRenameHint(0)).toBe(FILE_RENAME_HINTS.unlinked)
    })

    it('does not say that no document links to the file while that is not known', () => {
        expect(fileRenameHint(null)).toBe(FILE_RENAME_HINTS.linked)
    })
})
