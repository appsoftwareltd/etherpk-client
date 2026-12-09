/**
 * The Flashcard Editor (ADR 0224): one Flashcard edited in place, its Question and its Answer each
 * in the Client's document editor on the document itself (`context.dialogs.editBlock`). The
 * Question is the Flashcard's bullet as written, drawn as its text alone (no bullet, and the marker
 * kept in the document but hidden, then moved to the end of the line when the editor closes), and
 * the lines that continue it; the Answer is every Block nested under it, an empty one for an Unfinished Flashcard,
 * which typing there starts. Every edit is saved as it is typed, so the scan that follows brings
 * the Review tab and the side bar up to date.
 *
 * Opened from the Review tab's Edit (and its E key) and from the marker's menu, Edit Flashcard. A
 * paragraph Flashcard has nothing nested under it to edit, so its document opens instead.
 */
import type { BlockEditorClosed, BlockEditorOptions } from '@appsoftwareltd/etherpk-extension-api'

import { FLASHCARD_MARKER } from '../cards/scan'

/** What the editor shows of the Flashcard on `line` of `document`. */
export function flashcardEditor(document: string, line: number): BlockEditorOptions {
    return {
        title: 'Edit Flashcard',
        document,
        line,
        note: `Changes are saved in ${document} as you type.`,
        fields: [
            // The marker is kept in the document and not shown: it cannot be pressed here, and the
            // field takes no children. The Client moves it to the end of the line on close.
            { id: 'question', label: 'Question', part: 'own', hiddenLink: FLASHCARD_MARKER },
            { id: 'answer', label: 'Answer', part: 'nested', addFile: true, placeholder: 'Write the answer', hint: 'Highlighted words in the question are hidden in turn, and the answer shows with the hidden words.' },
        ],
    }
}

/**
 * Said when the Review's Flashcard is not in its page as the page reads now: its Question's words
 * were changed since the last scan, which finds it again a moment later.
 */
export const FLASHCARD_MOVED = 'The Flashcard was not found in its page, which changed a moment ago. Try again in a moment.'

/** Said when the Flashcard's page could not be read to find it; the console has the reason. */
export const PAGE_NOT_OPENED = "The Flashcard's page could not be opened. Try again in a moment."

/**
 * What opening a Flashcard needs: a way to open a document at a line, the notice, and where the
 * Flashcard is now (`FlashcardsModel.placeNow`). `openAt` opens it as following a link does: the
 * document's tab where it is open, in any Pane, or else a tab in the Pane in front, with the caret
 * on the line.
 */
export interface FlashcardOpenDeps {
    openAt(document: string, line: number): void
    notify(message: string): void
    placeNow(ids: readonly string[]): Promise<{ document: string; line: number } | null>
}

/** What opening the editor needs as well: the Client's dialog. */
export interface FlashcardEditorDeps extends FlashcardOpenDeps {
    editBlock(options: BlockEditorOptions): Promise<BlockEditorClosed | undefined>
}

/**
 * Where a Flashcard is: its document and its Block's body line. With `ids`, the place is the last
 * scan's, as the Review holds it, and a line typed above it since may have moved it: it is found
 * again in the page as it is now. Without, it is the editor's own line, which is current (the
 * marker's menu).
 */
export interface FlashcardLine {
    document: string
    line: number
    ids?: readonly string[]
}

/** A Flashcard's place, and whether its Block is a bullet, which the editor edits. */
export interface FlashcardPlace extends FlashcardLine {
    bullet: boolean
}

/**
 * How long Edit and Show in document wait for the page's text before going to the last scan's line.
 * A page open in a tab answers at once, from the text it holds, and that is the page an edit the scan
 * has not read yet is in. A page not open in a tab is read from storage, which a slow disk stretches
 * past this and a stuck read never finishes: with no edit made here waiting for the scan, its line
 * is the one the scan read, and the Flashcard Editor shows its own loading state and its own "taking
 * a long time" for it (2026-12-08), which waiting here would hold back.
 */
export const PLACE_READ_MS = 150

/**
 * Where `place` is now; null, said to the person, when no line of its page reads as its Question
 * now. The last scan's line when the page's text does not come within {@link PLACE_READ_MS}.
 */
async function current(deps: FlashcardOpenDeps, place: FlashcardLine): Promise<{ document: string; line: number } | null> {
    const scanned = { document: place.document, line: place.line }
    if (place.ids === undefined) return scanned
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), PLACE_READ_MS)))
    try {
        const now = await Promise.race([deps.placeNow(place.ids), late])
        if (now === 'late') return scanned
        if (now === null) deps.notify(FLASHCARD_MOVED)
        return now
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Show in document: the Flashcard's page at its line as it is now, as a link click opens it. Its
 * place in the Review is the last scan's, and a line typed above it since the scan moved it
 * (2026-12-09).
 */
export async function showFlashcard(deps: FlashcardOpenDeps, place: FlashcardLine): Promise<void> {
    try {
        const now = await current(deps, place)
        if (now) deps.openAt(now.document, now.line)
    } catch (error) {
        console.error('[flashcards] the Flashcard\'s page could not be opened', error)
        deps.notify(PAGE_NOT_OPENED)
    }
}

/**
 * Edit the Flashcard at `place`. Open in document opens its document where the Flashcard is by
 * then, as a link click would: its tab is brought forward where it is open, and only a document
 * with no tab opens one, in the Pane in front. Opening it beside the Review tab moved a tab already
 * open into a Pane split off to the right (the owner's report, 2026-12-09). A paragraph opens its
 * document at once, the same way.
 */
export async function editFlashcard(deps: FlashcardEditorDeps, place: FlashcardPlace): Promise<void> {
    if (!place.bullet) {
        await showFlashcard(deps, place)
        return
    }
    try {
        // Where the Review's Flashcard is now: the editor opens on whatever Block is on the line it
        // is given, and the last scan's line held another one once a line was typed above it (2026-12-09).
        const now = await current(deps, place)
        if (!now) return
        const closed = await deps.editBlock(flashcardEditor(now.document, now.line))
        if (closed) deps.openAt(now.document, closed.openAt)
    } catch (error) {
        console.error('[flashcards] the Flashcard Editor could not open', error)
        deps.notify('The Flashcard Editor could not open. Open the Flashcard in its document to edit it.')
    }
}
