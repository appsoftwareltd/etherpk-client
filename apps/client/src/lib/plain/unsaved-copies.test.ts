import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { COPY_DELAY_MS, createUnsavedCopies, idbUnsavedCopyBackend, isProtectedText, memoryUnsavedCopyBackend } from './unsaved-copies'

const CIPHER = '```etherpk-cipher\nAAAA\n```\n'

describe('copies of unsaved edits', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('keeps a copy a moment after an edit, and removes it once the file has none', async () => {
        const backend = memoryUnsavedCopyBackend()
        const copies = createUnsavedCopies('garden', backend)
        copies.note('beans.md', { text: 'beans and peas', base: 'beans' })
        expect(await backend.list('garden')).toEqual([])
        await vi.advanceTimersByTimeAsync(COPY_DELAY_MS)
        expect(await copies.list()).toEqual([{ path: 'beans.md', text: 'beans and peas', base: 'beans' }])
        copies.note('beans.md', null)
        await copies.flush()
        expect(await copies.list()).toEqual([])
    })

    it('never copies a protected document, saved or unsaved', async () => {
        const backend = memoryUnsavedCopyBackend()
        const copies = createUnsavedCopies('garden', backend)
        copies.note('locked.md', { text: `${CIPHER}x`, base: CIPHER })
        copies.note('typed.md', { text: CIPHER, base: 'beans' })
        await copies.flush()
        expect(await copies.list()).toEqual([])
        expect(isProtectedText('Notes\n\n```etherpk-cipher\nAAAA\n```\n')).toBe(false)
    })

    it('follows a move, and clears every copy of the folder alone', async () => {
        const backend = memoryUnsavedCopyBackend()
        const copies = createUnsavedCopies('garden', backend)
        const other = createUnsavedCopies('kitchen', backend)
        copies.note('beds/beans.md', { text: 'b', base: 'a' })
        other.note('soup.md', { text: 'b', base: 'a' })
        await copies.flush()
        await other.flush()
        copies.moved('beds', 'raised')
        expect((await copies.list()).map((copy) => copy.path)).toEqual(['raised/beans.md'])
        await copies.clear()
        expect(await copies.list()).toEqual([])
        expect(await other.list()).toHaveLength(1)
    })
})

describe('copies in IndexedDB', () => {
    it('are kept by folder and path, and a folder is cleared alone', async () => {
        const backend = idbUnsavedCopyBackend()
        await backend.put('garden', { path: 'beans.md', text: 'b', base: 'a' })
        await backend.put('garden', { path: 'beans.md', text: 'c', base: 'a' })
        await backend.put('kitchen', { path: 'soup.md', text: 'b', base: 'a' })
        expect(await backend.list('garden')).toEqual([{ path: 'beans.md', text: 'c', base: 'a' }])
        await backend.removeFolder('garden')
        expect(await backend.list('garden')).toEqual([])
        expect(await backend.list('kitchen')).toHaveLength(1)
        await backend.remove('kitchen', 'soup.md')
        expect(await backend.list('kitchen')).toEqual([])
    })
})
