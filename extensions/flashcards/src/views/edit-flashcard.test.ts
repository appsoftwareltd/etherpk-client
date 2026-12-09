import { describe, expect, it, vi } from 'vitest'

import { editFlashcard, FLASHCARD_MOVED, flashcardEditor, PLACE_READ_MS, showFlashcard } from './edit-flashcard'

// The Flashcard Editor (ADR 0224): a Flashcard's Question and Answer, each in an editor on the
// document itself, opened from the Review tab's Edit (and its E key) and the marker's menu.

function deps(closed: { openAt: number } | undefined = undefined, now: { document: string; line: number } | null = null) {
    return { editBlock: vi.fn(async () => closed), openAt: vi.fn(), notify: vi.fn(), placeNow: vi.fn(async () => now) }
}

describe('the Flashcard Editor', () => {
    it("shows the Question as the Block's own lines with the marker hidden, and the Answer as every Block under it, saved as typed", () => {
        expect(flashcardEditor('Garden', 4)).toEqual({
            title: 'Edit Flashcard',
            document: 'Garden',
            line: 4,
            note: 'Changes are saved in Garden as you type.',
            fields: [
                { id: 'question', label: 'Question', part: 'own', hiddenLink: 'Flashcard' },
                { id: 'answer', label: 'Answer', part: 'nested', addFile: true, placeholder: 'Write the answer', hint: 'Highlighted words in the question are hidden in turn, and the answer shows with the hidden words.' },
            ],
        })
    })

    it("opens on the Flashcard's bullet, and opens nothing more when it is closed", async () => {
        const at = deps()
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true })
        expect(at.editBlock).toHaveBeenCalledWith(flashcardEditor('Garden', 4))
        expect(at.openAt).not.toHaveBeenCalled()
    })

    // Opened as a link click opens it: the document's tab where it is open, or a tab in the active
    // Pane. Never beside the Review, which split a Pane off or moved a tab already open (2026-12-09).
    it('opens the document where the Flashcard is now, by the open rule alone, when Open in document is pressed', async () => {
        const at = deps({ openAt: 6 })
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true })
        expect(at.openAt).toHaveBeenCalledWith('Garden', 6)
    })

    it('opens a paragraph Flashcard in its document, since nothing is nested under a paragraph to edit', async () => {
        const at = deps()
        await editFlashcard(at, { document: 'Garden', line: 2, bullet: false })
        expect(at.editBlock).not.toHaveBeenCalled()
        expect(at.openAt).toHaveBeenCalledWith('Garden', 2)
    })

    it('says so in plain words when the editor cannot open, and the console has the reason', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const at = { ...deps(), editBlock: vi.fn(async () => Promise.reject(new Error('no store'))) }
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true })
        expect(at.notify).toHaveBeenCalledWith('The Flashcard Editor could not open. Open the Flashcard in its document to edit it.')
        expect(error).toHaveBeenCalledOnce()
        error.mockRestore()
    })

    // Found by the random UI run (2026-12-09): the Review's place is the last scan's, and a line typed
    // above the Flashcard since moved it, so Edit opened the editor on another Block. The Review names
    // the Flashcard by its ids, and it is found again in its page as it is now.
    it('opens the Flashcard the Review names where its page holds it now, which may be lower down since the last scan', async () => {
        const at = deps(undefined, { document: 'Garden', line: 5 })
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true, ids: ['beans'] })
        expect(at.placeNow).toHaveBeenCalledWith(['beans'])
        expect(at.editBlock).toHaveBeenCalledWith(flashcardEditor('Garden', 5))
    })

    it('opens nothing, and says why, when the Flashcard the Review names is not in its page as it reads now', async () => {
        const at = deps(undefined, null)
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true, ids: ['beans'] })
        expect(at.editBlock).not.toHaveBeenCalled()
        expect(at.openAt).not.toHaveBeenCalled()
        expect(at.notify).toHaveBeenCalledWith(FLASHCARD_MOVED)
    })

    // The page's text may take a while to read, or never come, for a page not open in a tab: a page
    // with no edit here waiting for the scan. The dialog then opens at once on the scan's line, as
    // before, and shows its own loading state and its own "taking a long time" (2026-12-08).
    it("opens on the last scan's line when the page's text does not come in time", async () => {
        vi.useFakeTimers()
        try {
            const at = { ...deps(), placeNow: vi.fn(() => new Promise<never>(() => {})) }
            const opening = editFlashcard(at, { document: 'Garden', line: 4, bullet: true, ids: ['beans'] })
            await vi.advanceTimersByTimeAsync(PLACE_READ_MS - 1)
            expect(at.editBlock).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)
            await opening
            expect(at.editBlock).toHaveBeenCalledWith(flashcardEditor('Garden', 4))
            expect(at.notify).not.toHaveBeenCalled()
        } finally {
            vi.useRealTimers()
        }
    })

    it("takes the marker's own line as it is: the editor's line is never stale", async () => {
        const at = deps(undefined, null)
        await editFlashcard(at, { document: 'Garden', line: 4, bullet: true })
        expect(at.placeNow).not.toHaveBeenCalled()
        expect(at.editBlock).toHaveBeenCalledWith(flashcardEditor('Garden', 4))
    })
})

describe('Show in document', () => {
    it('opens the page where it holds the Flashcard now, or says why it opens nothing', async () => {
        const moved = deps(undefined, { document: 'Garden', line: 7 })
        await showFlashcard(moved, { document: 'Garden', line: 4, ids: ['beans'] })
        expect(moved.openAt).toHaveBeenCalledWith('Garden', 7)
        const gone = deps(undefined, null)
        await showFlashcard(gone, { document: 'Garden', line: 4, ids: ['beans'] })
        expect(gone.openAt).not.toHaveBeenCalled()
        expect(gone.notify).toHaveBeenCalledWith(FLASHCARD_MOVED)
    })
})
