/**
 * Write one [[Quick Note]] into the [[Journal Entry]] of the day it was written (ADR 0230): a
 * top-level bullet at the end of the entry, or under the entry's bullet linking the note's concept,
 * which it reuses when the entry has one (`journalPlacement`). A note written as a [[Task]] is a
 * task there. When the write creates the entry, the entry starts with the graph's [[Journal
 * Template]] (ADR 0145), as a day opened in the editor does.
 *
 * The day is the note's own: a note held for days (`quick-note-drain.ts`) lands in the entry of the
 * day it was written, not the day it reached the journal. Local time, as every journal name is.
 *
 * What comes back names the note's line twice: by its number, and by the fingerprint a [[Block]]'s
 * address uses (`block-link.ts`), so "Open in journal" finds it after later edits move it.
 */
import { blockFingerprintAt } from './block-link'
import { formatISODate } from './calendar/month-grid-core'
import { linkedAlone, placeInJournal } from './journal-placement'
import type { QuickNote } from './quick-notes'
import { quickNoteLines } from './quick-notes-journal'
import { frontmatterLineOffset } from './reveal'
import { INDENT } from './indent-unit'
import { bulletContent, isBulletLine, lineIndent } from './outliner'
import { journalTemplateFor, type JournalTemplateSource } from './templates/journal-template'
import type { DocumentStore } from './types'
import { templateAsNewText } from './view/template-insert'

/** Where a graph's notes go, and what the write needs to read there. */
export interface QuickNoteJournal {
    store: DocumentStore
    /** Whether a linked name is `concept`, by any of its names and in any case, as the index pools them. */
    sameConcept(concept: string): (name: string) => boolean
    /** The Journal Template's text for a new entry of `day`, placed as a new day holds it, or null for none. */
    template(day: string): Promise<string | null>
    /** The day a note belongs to, from the instant it was written. Local time by default. */
    dayOf?(createdAt: number): string
}

/** Where a note was written. */
export interface PlacedQuickNote {
    /** The note's id, from the held list or minted for it. */
    id: string
    /** The entry: the day the note was written. */
    document: string
    /** The note's first line in the entry's body (0-based, below any frontmatter). */
    line: number
    /** That line's Block fingerprint (`block-link.ts`), or null when it could not be worked out. */
    fingerprint: string | null
    /** The concept it went under, or null for the top level. */
    concept: string | null
}

/** The local day of an instant: a note written at 23:50 belongs to the day its writer was living in. */
export function localDayOf(createdAt: number): string {
    return formatISODate(new Date(createdAt))
}

export async function placeQuickNote(journal: QuickNoteJournal, note: QuickNote): Promise<PlacedQuickNote> {
    const lines = quickNoteLines(note.text)
    if (lines.length === 0) throw new Error('The note is empty.')
    const day = (journal.dayOf ?? localDayOf)(note.createdAt)
    const concept = note.under ?? null
    const placed = await placeInJournal(journal.store, {
        day,
        concept,
        sameConcept: concept === null ? () => false : journal.sameConcept(concept),
        lines,
        join: true,
        // Read only when the store holds no entry for the day; the read is bounded (`journalTemplateFor`).
        template: () => journal.template(day),
        // A held note can wait: it is not written into an entry that could not be caught up.
        mustCatchUp: true,
    })
    const body = placed.entry.split('\n').slice(frontmatterLineOffset(placed.entry))
    const fingerprint = await blockFingerprintAt(body, placed.line).catch(() => null)
    // A note under its day's own entry, or under none, is at the top level.
    const under = concept !== null && journal.sameConcept(concept)(day) ? null : concept
    return { id: note.id, document: placed.document, line: placed.line, fingerprint, concept: under }
}

/**
 * The [[Journal Template]] a new entry of `day` starts with, as the editor seeds a new day: rendered
 * for the day, and placed by the rules `/Template` lands by (`templateAsNewText`). Null for a past
 * day, no Template set, or one that could not be read in time.
 */
export async function journalTemplateText(day: string, source: JournalTemplateSource, now: Date = new Date()): Promise<string | null> {
    const rendered = await journalTemplateFor(day, source, now)
    if (!rendered) return null
    const text = templateAsNewText(rendered).text
    return text.trim() === '' ? null : text
}

/**
 * Whether the entry of `note`'s day holds it (`entryHoldsNote`), as this device's copy of the entry
 * reads now: the drain's `inJournal`, asked of a note whose write began and was not seen stored.
 * False when the entry cannot be read.
 */
export async function noteInJournal(journal: QuickNoteJournal, note: QuickNote): Promise<boolean> {
    const day = (journal.dayOf ?? localDayOf)(note.createdAt)
    try {
        await journal.store.whenReady?.(day)
        return entryHoldsNote(journal.store.open(day).getText(), note, journal.sameConcept, day)
    } catch {
        return false
    }
}

/**
 * Whether an entry holds `note` as the journal writes it: every one of its lines, one after another,
 * at the top level, or under the entry's top-level block linking its concept (`sameConcept` pools
 * names as the index does). How a drain whose tab closed during a write tells whether that write
 * was stored (`quick-note-drain.ts`). A bullet with only the same first words is not the note; the
 * same note written twice in one place reads as written, which is the one case this cannot tell.
 */
export function entryHoldsNote(
    entry: string,
    note: Pick<QuickNote, 'text' | 'under'>,
    sameConcept: (concept: string) => (name: string) => boolean,
    day: string,
): boolean {
    const lines = quickNoteLines(note.text)
    if (lines.length === 0) return false
    // As `placeInJournal` reads it: the day's own entry as the concept is the top level.
    const concept = note.under !== undefined && !sameConcept(note.under)(day) ? note.under : null
    const wanted = concept === null ? lines : lines.map((line) => INDENT + line)
    const all = entry.split('\n')
    for (let at = 0; at + wanted.length <= all.length; at++) {
        if (!wanted.every((line, k) => all[at + k].trimEnd() === line.trimEnd())) continue
        if (concept === null || underConcept(all, at, sameConcept(concept))) return true
    }
    return false
}

/** Whether line `at` hangs from a top-level bullet holding only a link to the concept. */
function underConcept(lines: readonly string[], at: number, isConcept: (name: string) => boolean): boolean {
    for (let i = at - 1; i >= 0; i--) {
        // A blank line ends the outline: what is below it hangs from nothing above it.
        if (lines[i].trim() === '') return false
        if (lineIndent(lines[i]) > 0) continue
        const concept = isBulletLine(lines[i]) ? linkedAlone(bulletContent(lines[i])) : null
        return concept !== null && isConcept(concept)
    }
    return false
}
