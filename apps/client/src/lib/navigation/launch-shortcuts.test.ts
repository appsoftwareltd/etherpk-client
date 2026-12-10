import { describe, expect, it } from 'vitest'

import { noteAddress, noteAtFrom, workspaceLaunchFrom } from './launch-shortcuts'

describe('the launch that opens a Quick Note in its journal entry (ADR 0230)', () => {
    it('is a document address that asks the workspace to show one line, named by its number and fingerprint', () => {
        expect(noteAddress('/graph/folder/garden/d/2026-12-10', { line: 3, fingerprint: 'a1b2c3d4e5f6' })).toBe(
            '/graph/folder/garden/d/2026-12-10?launch=note&at=3-a1b2c3d4e5f6',
        )
        expect(workspaceLaunchFrom('?launch=note&at=3-a1b2c3d4e5f6')).toBe('note')
        expect(noteAtFrom('?launch=note&at=3-a1b2c3d4e5f6')).toEqual({ line: 3, fingerprint: 'a1b2c3d4e5f6' })
    })

    it('names the line alone when its fingerprint could not be worked out', () => {
        expect(noteAddress('/graph/sync/g1/d/2026-12-10', { line: 0, fingerprint: null })).toBe('/graph/sync/g1/d/2026-12-10?launch=note&at=0')
        expect(noteAtFrom('?launch=note&at=0')).toEqual({ line: 0, fingerprint: null })
    })

    it('reads nothing from an address that names no line, or a malformed one', () => {
        for (const search of ['', '?launch=note', '?launch=note&at=x', '?launch=note&at=-1', '?launch=note&at=2-zz']) expect(noteAtFrom(search)).toBeNull()
    })
})
