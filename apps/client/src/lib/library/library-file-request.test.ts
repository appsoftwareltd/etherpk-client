import { describe, expect, it, vi } from 'vitest'

import { onLibraryFileRequest, requestLibraryFile, takeLibraryFileRequest } from './library-file-request'

describe('a file asked of the Library', () => {
    it('waits for the Files tab, and is taken once', () => {
        requestLibraryFile('../assets/pond-notes.txt')
        expect(takeLibraryFileRequest()).toBe('../assets/pond-notes.txt')
        expect(takeLibraryFileRequest()).toBeNull()
    })

    it('tells a tab that is already up, until it stops listening', () => {
        const heard = vi.fn()
        const stop = onLibraryFileRequest(heard)
        requestLibraryFile('../assets/a.txt')
        expect(heard).toHaveBeenCalledTimes(1)
        stop()
        requestLibraryFile('../assets/b.txt')
        expect(heard).toHaveBeenCalledTimes(1)
        expect(takeLibraryFileRequest()).toBe('../assets/b.txt')
    })
})
