import { describe, expect, it, vi } from 'vitest'

import { takeLibraryFileRequest } from './library-file-request'
import type { LibraryLayout } from './library-open'
import { openGraphFile } from './open-graph-file'

function layout(): LibraryLayout & { opened: string[] } {
    const opened: string[] = []
    return {
        opened,
        openView: (view) => void opened.push(`${view.kind}:${view.target}`),
        closeView: () => {},
        focusView: () => {},
        serialize: () => ({ model: { regions: {} } }),
    }
}

describe('openGraphFile', () => {
    it('opens a file a viewer can show in its own tab, and asks nothing of the Library', () => {
        const open = vi.fn()
        const shown = layout()
        openGraphFile(shown, '../assets/seed-list.pdf', { canOpen: () => true, open })
        expect(open).toHaveBeenCalledWith('../assets/seed-list.pdf')
        expect(shown.opened).toEqual([])
        expect(takeLibraryFileRequest()).toBeNull()
    })

    it('opens the Library on Files with the file in front when no viewer can show it', () => {
        const open = vi.fn()
        const shown = layout()
        openGraphFile(shown, '../assets/pond-notes.txt', { canOpen: () => false, open })
        expect(open).not.toHaveBeenCalled()
        expect(shown.opened).toEqual(['library:files'])
        expect(takeLibraryFileRequest()).toBe('../assets/pond-notes.txt')
    })
})
