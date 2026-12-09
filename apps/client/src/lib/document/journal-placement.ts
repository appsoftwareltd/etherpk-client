/**
 * Where a new [[Task]] or [[Flashcard]] is written (ADR 0170, ADR 0229): today's [[Journal Entry]],
 * under the entry's Block linking the item's [[Concept]], so it answers to that concept by
 * [[Block Concept]] and shows on that concept's board, Tasks View filter and Flashcards side bar.
 *
 * - An entry with a top-level bullet holding nothing but a link to the concept (by any of its names,
 *   in any case, as [[Backlink]]s pool them) gets the item as that bullet's last child.
 * - Otherwise the entry gets a new `- [[Concept]]` bullet at its end, the item under it, after one
 *   blank line, as [[Quick Notes]] are moved into an entry (`quick-notes-journal.ts`).
 * - With no concept, or with the day's own entry as the concept (its Blocks answer to it already),
 *   the item is a top-level bullet of its own.
 *
 * Tasks and Flashcards share this one rule, so the two kinds made for one concept on one day sit under
 * the same Block. `journalPlacement` is pure; `addToJournal` writes it, creating the day's entry when
 * there is none.
 */
import { type CaretBlock, replaceCaretBlock } from './caret-block'
import { canCreateDocuments, type DocumentCreatingStore, whenDocumentText } from './draft'
import { fencedBlocks, linesInFencedBlocks } from './fenced-code'
import { INDENT } from './indent-unit'
import { branchRange, bulletContent, isBulletLine, lineIndent } from './outliner'
import { journalSeparator } from './quick-notes-journal'
import { frontmatterLineOffset } from './reveal'
import type { DocumentStore, EditorDocument, TextChange } from './types'

/** A bullet's words that are one wikilink and nothing else: `[[Garden]]`. */
const LINK_ALONE = /^\[\[([^[\]|]+)\]\]$/

/** The change that writes the item, the item's first line's place in the body once written (0-based), and that line. */
export interface JournalPlacement extends TextChange {
    line: number
    text: string
}

/**
 * The change that writes `lines` (an item and what is nested under it, at the left margin) into the entry
 * `text`, under the bullet linking `concept`, or at the top level when `concept` is null.
 * `sameConcept` says whether a linked name is the concept: the caller pools names as the index does.
 */
export function journalPlacement(text: string, concept: string | null, sameConcept: (name: string) => boolean, lines: readonly string[]): JournalPlacement {
    const all = text.split('\n')
    const bodyStart = frontmatterLineOffset(text)
    const parent = concept === null ? null : conceptBullet(all, bodyStart, sameConcept)
    if (parent !== null) {
        const last = branchRange(all, parent).end
        const at = all.slice(0, last + 1).reduce((offset, line) => offset + line.length + 1, 0) - 1
        const insert = `\n${lines.map((line) => INDENT + line).join('\n')}`
        return { from: at, to: at, insert, line: last + 1 - bodyStart, text: INDENT + lines[0] }
    }
    const block = concept === null ? [...lines] : [`- [[${concept}]]`, ...lines.map((line) => INDENT + line)]
    const separator = journalSeparator(text)
    // The block's first line starts after the text and its separator; the item is the block's
    // first line, or its second, under the concept's bullet.
    const before = (text + separator).split('\n').length - 1
    return {
        from: text.length,
        to: text.length,
        insert: `${separator}${block.join('\n')}\n`,
        line: before + (concept === null ? 0 : 1) - bodyStart,
        text: concept === null ? lines[0] : INDENT + lines[0],
    }
}

/** The first top-level bullet in the body holding only a link to the concept, or null. */
function conceptBullet(lines: readonly string[], bodyStart: number, sameConcept: (name: string) => boolean): number | null {
    const inFence = linesInFencedBlocks(fencedBlocks(lines))
    for (let i = bodyStart; i < lines.length; i++) {
        const line = lines[i]
        if (inFence.has(i) || lineIndent(line) !== 0 || !isBulletLine(line)) continue
        const link = LINK_ALONE.exec(bulletContent(line).trim())
        if (link && sameConcept(link[1].trim())) return i
    }
    return null
}

export interface JournalAddition {
    /** The day's [[Journal Concept]]: today's, read by the caller as it writes. */
    day: string
    concept: string | null
    sameConcept: (name: string) => boolean
    /** The item and the lines nested under it, at the left margin (`newTaskLines`, a Flashcard's blocks). */
    lines: readonly string[]
}

/** Where the item was written: its document, its first line in the body (0-based), and that line as written. */
export interface AddedToJournal {
    document: string
    line: number
    text: string
}

/**
 * Write the item into the day's entry: the entry is created holding it when there is none, and
 * otherwise the item is written into it as one `external` change, so an editor open on the entry
 * shows it land. Create-or-adopt as Quick Notes do: a create refused because the entry exists (a peer,
 * another tab) falls through to the write.
 */
export async function addToJournal(store: DocumentStore, addition: JournalAddition): Promise<AddedToJournal> {
    if (!canCreateDocuments(store)) throw new Error('This graph cannot create a journal entry.')
    // The day's own entry as the concept: its Blocks answer to it, so no Block need link it.
    const task = addition.concept !== null && addition.sameConcept(addition.day) ? { ...addition, concept: null } : addition
    const written = (placement: JournalPlacement): AddedToJournal => ({ document: task.day, line: placement.line, text: placement.text })
    const fresh = journalPlacement('', task.concept, task.sameConcept, task.lines)
    if (await created(store, task.day, fresh.insert)) return written(fresh)
    return held(store, task.day, (document, existing) => {
        const placement = journalPlacement(existing, task.concept, task.sameConcept, task.lines)
        document.applyChange({ from: placement.from, to: placement.to, insert: placement.insert }, 'external')
        return written(placement)
    })
}

/**
 * Open `concept`'s document and its text, and hand both to `write`, which reads the text and makes
 * its one change. On a synced graph the document is held current from before it is read until the
 * write is made (`DocumentStore.holdCurrent`), so the text is the caught-up one and the change is not
 * made into a copy let go of meanwhile.
 */
async function held<T>(store: DocumentStore, concept: string, write: (document: EditorDocument, text: string) => T): Promise<T> {
    const release = store.holdCurrent ? await store.holdCurrent(concept) : undefined
    try {
        const document = store.open(concept)
        return write(document, await whenDocumentText(store, document, concept))
    } finally {
        release?.()
    }
}

/** Create the entry holding `body`, or false when the store refuses (the entry exists already). */
async function created(store: DocumentCreatingStore, day: string, body: string): Promise<boolean> {
    try {
        await store.createJournal(day, body)
        return true
    } catch {
        return false
    }
}

/** The Block an item is made from by a `/` command: its document, and the Block as it was read. */
export interface BlockPlace {
    document: string
    block: CaretBlock
}

/** Where an item made from a Block was written: in its place, or in today's journal when the Block had changed. */
export type InPlaceOrJournal = { where: 'in-place' | 'journal'; document: string; line: number }

/**
 * Write an item made from a Block (`/Create a Task`, `/Create a Flashcard`) in place of that Block,
 * as one `external` change. When the Block is no longer there as it was read (edited, deleted or
 * copied elsewhere while the dialog was open), the page is left as it is and the item goes to today's
 * journal under `journal.concept`, so neither the edit nor what was typed in the dialog is lost.
 */
export async function writeInPlaceOrJournal(
    store: DocumentStore,
    place: BlockPlace,
    lines: readonly string[],
    journal: Omit<JournalAddition, 'lines'>,
): Promise<InPlaceOrJournal> {
    const inPlace = await held(store, place.document, (document, text) => {
        const change = replaceCaretBlock(text, place.block, lines)
        if (!change) return null
        document.applyChange({ from: change.from, to: change.to, insert: change.insert }, 'external')
        return { where: 'in-place' as const, document: place.document, line: change.line }
    })
    if (inPlace) return inPlace
    const added = await addToJournal(store, { ...journal, lines })
    return { where: 'journal', document: added.document, line: added.line }
}
