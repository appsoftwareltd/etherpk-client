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
 * - A [[Quick Note]] (ADR 0230) `join`s the outline the entry ends with: a note a moment after the
 *   last is the next bullet, with no blank line between, so a day of quick notes reads as one list.
 *   An entry that ends with anything else (a paragraph, a heading, a code block, a blank line) gets
 *   the blank line, as a task does.
 *
 * Tasks and Flashcards share this one rule, so the two kinds made for one concept on one day sit under
 * the same Block. `journalPlacement` is pure; `addToJournal` writes it, creating the day's entry when
 * there is none.
 */
import { type CaretBlock, replaceCaretBlock } from './caret-block'
import { canCreateDocuments, type DocumentCreatingStore, whenDocumentText } from './draft'
import { fencedBlocks, linesInFencedBlocks } from './fenced-code'
import { INDENT } from './indent-unit'
import { parseWikilinks } from './wikilink/parser'
import { branchRange, bulletContent, isBulletLine, lineIndent } from './outliner'
import { journalSeparator } from './quick-notes-journal'
import { frontmatterLineOffset } from './reveal'
import { DocumentNotFoundError, type DocumentStore, type EditorDocument, type HoldCurrentOptions, type TextChange } from './types'

/**
 * The concept a block's words link to when they are one wikilink and nothing else: `Garden` for
 * `[[Garden]]`, and `[[Garden]] Tools` for the scoped concept `[[[[Garden]] Tools]]`, whose name
 * keeps its inner brackets. Null for anything else, a link with display text (`[[Garden|plot]]`)
 * among them.
 */
export function linkedAlone(words: string): string | null {
    const text = words.trim()
    const outer = parseWikilinks(text)[0]
    if (!outer || outer.start !== 0 || outer.end !== text.length - 1) return null
    const concept = outer.concept.trim()
    return concept === '' || concept.includes('|') ? null : concept
}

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
export function journalPlacement(
    text: string,
    concept: string | null,
    sameConcept: (name: string) => boolean,
    lines: readonly string[],
    options: { join?: boolean } = {},
): JournalPlacement {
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
    const separator = options.join && endsInOutline(all, bodyStart) ? (text.endsWith('\n') ? '' : '\n') : journalSeparator(text)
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

/**
 * Whether the body's last line belongs to an outline: no blank line ends it, and the line it hangs
 * from at the left margin is a bullet. A code block or a paragraph at the margin is no outline.
 */
function endsInOutline(lines: readonly string[], bodyStart: number): boolean {
    const end = lines.length > 0 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
    for (let i = end - 1; i >= bodyStart; i--) {
        if (lines[i].trim() === '') return false
        if (lineIndent(lines[i]) === 0) return isBulletLine(lines[i])
    }
    return false
}

/** The first top-level bullet in the body holding only a link to the concept, or null. */
function conceptBullet(lines: readonly string[], bodyStart: number, sameConcept: (name: string) => boolean): number | null {
    const inFence = linesInFencedBlocks(fencedBlocks(lines))
    for (let i = bodyStart; i < lines.length; i++) {
        const line = lines[i]
        if (inFence.has(i) || lineIndent(line) !== 0 || !isBulletLine(line)) continue
        const concept = linkedAlone(bulletContent(line))
        if (concept !== null && sameConcept(concept)) return i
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
    /** Join the outline the entry ends with, as a [[Quick Note]] does ({@link journalPlacement}). */
    join?: boolean
    /**
     * The day's [[Journal Template]], rendered, when the write creates the entry: the entry starts
     * with it, as a new day opened in the editor does (ADR 0145), and the item goes after it. Null
     * or absent writes the entry with the item alone. Unused when the entry exists. A function is
     * called only when the store holds no entry for the day, so a write into an entry that exists
     * never reads the Template; one that fails reads as no Template.
     */
    template?: string | null | (() => Promise<string | null>)
    /**
     * Refuse, with `DocumentNotCaughtUpError`, rather than write into an entry that could not be
     * caught up with its other copies in time (`HoldCurrentOptions.requireCaughtUp`): a write that
     * can wait, as a [[Held Quick Note]] can, does not guess where the entry ends.
     */
    mustCatchUp?: boolean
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
    const { entry: _entry, ...added } = await placeInJournal(store, addition)
    return added
}

/** What {@link placeInJournal} wrote, with the entry's text as this write left it. */
export interface PlacedInJournal extends AddedToJournal {
    /** The entry's whole text just after the write, frontmatter included where the store read it. */
    entry: string
}

/** {@link addToJournal}, saying what the entry holds once written: how a [[Quick Note]] finds its line again. */
export async function placeInJournal(store: DocumentStore, addition: JournalAddition): Promise<PlacedInJournal> {
    if (!canCreateDocuments(store)) throw new Error('This graph cannot create a journal entry.')
    // The day's own entry as the concept: its Blocks answer to it, so no Block need link it.
    const task = addition.concept !== null && addition.sameConcept(addition.day) ? { ...addition, concept: null } : addition
    const join = { join: task.join === true }
    const written = (placement: JournalPlacement, before: string): PlacedInJournal => ({
        document: task.day,
        line: placement.line,
        text: placement.text,
        entry: before.slice(0, placement.from) + placement.insert + before.slice(placement.to),
    })
    // A Template read lazily is not read for an entry that is there already: the usual case.
    if (typeof task.template !== 'function' || !documentExists(store, task.day)) {
        const template = (typeof task.template === 'function' ? await task.template().catch(() => null) : task.template) ?? ''
        const fresh = journalPlacement(template, task.concept, task.sameConcept, task.lines, join)
        const body = template.slice(0, fresh.from) + fresh.insert + template.slice(fresh.to)
        if (await created(store, task.day, body, template)) return written(fresh, template)
    }
    return held(
        store,
        task.day,
        (document, existing) => {
            const placement = journalPlacement(existing, task.concept, task.sameConcept, task.lines, join)
            document.applyChange({ from: placement.from, to: placement.to, insert: placement.insert }, 'external')
            return written(placement, existing)
        },
        { requireCaughtUp: task.mustCatchUp === true },
    )
}

/** Whether the store holds a document for `concept`: opening one it does not hold is refused. */
function documentExists(store: DocumentStore, concept: string): boolean {
    try {
        store.open(concept)
        return true
    } catch (error) {
        if (error instanceof DocumentNotFoundError) return false
        throw error
    }
}

/**
 * Open `concept`'s document and its text, and hand both to `write`, which reads the text and makes
 * its one change. On a synced graph the document is held current from before it is read until the
 * write is made (`DocumentStore.holdCurrent`), so the text is the caught-up one and the change is not
 * made into a copy let go of meanwhile. `options.requireCaughtUp` refuses where that bound passes.
 */
async function held<T>(
    store: DocumentStore,
    concept: string,
    write: (document: EditorDocument, text: string) => T,
    options: HoldCurrentOptions = {},
): Promise<T> {
    const release = store.holdCurrent ? await store.holdCurrent(concept, options) : undefined
    try {
        const document = store.open(concept)
        return write(document, await whenDocumentText(store, document, concept))
    } finally {
        release?.()
    }
}

/**
 * Create the entry holding `body`, which starts with the rendered `template` when there is one, or
 * false when the store refuses (the entry exists already).
 */
async function created(store: DocumentCreatingStore, day: string, body: string, template = ''): Promise<boolean> {
    try {
        await store.createJournal(day, body, template === '' ? undefined : { template })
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
