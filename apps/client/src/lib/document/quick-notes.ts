/**
 * The open graph's [[Held Quick Note]]s (CONTEXT.md; ADR 0078, ADR 0230): the notes that have not
 * reached the journal yet. A [[Quick Note]] goes into the journal entry of the day it was written
 * (`quick-note-place.ts`); this list is its outbox while the journal cannot be reached, and the
 * person's own Client moves what is here into the journal by itself (`quick-note-drain.ts`).
 *
 * **Shared graph content in its own container.** Not a field of [[Graph Settings]]: that
 * object is written whole into one key, so two devices adding notes while one is offline
 * would resolve to one writer's list and the other's notes would vanish. A `quickNotes`
 * Y.Array in the root doc on a [[Server Backend]] merges concurrent inserts; on a
 * [[Filesystem Backend]] the list is `etherpk/quick-notes.json`. The workspace wires the
 * `persist` for whichever backend it opened, exactly as `favourites.ts` does.
 *
 * Because a merge orders concurrent inserts arbitrarily, **order is derived from each note's
 * `createdAt`**, never from list position. And because a note can arrive from a peer at any
 * moment, removal is **by id**: a move to the journal deletes the notes it wrote, not "all".
 *
 * Persistence is granular (one add, one batch of removes) rather than "write the whole list",
 * so the Y.Array backend inserts and deletes elements and never replaces the array.
 */

export interface QuickNote {
    /** Random, unique within the graph. Deletion addresses a note by this, never by index. */
    id: string
    /** Trimmed at the ends; may hold inner line breaks. */
    text: string
    /** The UTC instant the note was written, epoch milliseconds. */
    createdAt: number
    /**
     * The concept the note is filed under, one of the person's [[Favourite]]s when it was chosen
     * (ADR 0186). The move to the journal nests the note under a bullet linking it. A field and
     * not part of the text, because a note written as `[[Name]] text` does not nest and a
     * picture renders only as a line's whole content. Absent for a note filed under nothing.
     */
    under?: string
    /**
     * The device that wrote the note (`device-id.ts`). Only that device moves it into the journal
     * (ADR 0230), so two of the person's devices never both write it there. Absent on a note held
     * before the field existed, which any of the person's devices may move.
     */
    device?: string
}

export interface QuickNotesPersist {
    add(note: QuickNote): Promise<void>
    remove(ids: readonly string[]): Promise<void>
}

/** A hard ceiling, so a corrupt or hostile list cannot swamp the View or the root doc. */
const MAX_QUICK_NOTES = 10_000

/**
 * How much text one note takes in: the cap on the View's box (`maxlength`) and on the `text`
 * field of a [[Share Target]] share (share-target.ts), which a whole shared article would
 * otherwise blow through - and every note on a Server Backend sits in the root doc that every
 * device loads on every open. Not enforced by `addQuickNote` itself: a share's title and
 * link ride above the cap by design (ADR 0087), and a list from an import or a peer is taken as
 * it comes.
 */
export const MAX_QUICK_NOTE_LENGTH = 10_000

/**
 * Keep only well-formed notes, deduped by id (first seen wins) - tolerant of a hand-edited
 * `quick-notes.json`, an import from a newer client, or a peer's malformed element.
 */
export function sanitizeQuickNotes(raw: unknown): QuickNote[] {
    if (!Array.isArray(raw)) return []
    const seen = new Set<string>()
    const out: QuickNote[] = []
    for (const entry of raw) {
        if (typeof entry !== 'object' || entry === null) continue
        const { id, text, createdAt } = entry as Record<string, unknown>
        if (typeof id !== 'string' || id.trim() === '' || seen.has(id)) continue
        if (typeof text !== 'string' || text.trim() === '') continue
        if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) continue
        seen.add(id)
        const fields = entry as Record<string, unknown>
        out.push(writtenOn(filedUnder({ id, text: text.trim(), createdAt }, fields.under), fields.device))
        if (out.length >= MAX_QUICK_NOTES) break
    }
    return out
}

/**
 * A concept name a note can be filed under, or undefined: one line of text, trimmed. Anything
 * else (a list from a newer client, a hand-edited file) files the note under nothing, which
 * still moves it.
 */
export function sanitizeUnder(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined
    const name = raw.trim()
    return name === '' || /[\r\n]/.test(name) ? undefined : name
}

/** `note` filed under `under` when that is a concept name, and under nothing otherwise. */
function filedUnder(note: QuickNote, under: unknown): QuickNote {
    const filed = sanitizeUnder(under)
    return filed ? { ...note, under: filed } : note
}

/** `note` with the device that wrote it when that is a name, and with none otherwise. */
function writtenOn(note: QuickNote, device: unknown): QuickNote {
    const name = typeof device === 'string' ? device.trim() : ''
    return name === '' ? note : { ...note, device: name }
}

/** `existing` plus every `incoming` note whose id it does not hold: the [[Import]] merge. */
export function unionQuickNotes(existing: readonly QuickNote[], incoming: readonly QuickNote[]): QuickNote[] {
    const held = new Set(existing.map((n) => n.id))
    return [...existing, ...incoming.filter((n) => !held.has(n.id))]
}

let list: QuickNote[] = []
let persist: QuickNotesPersist | null = null
let onDiscard: ((notes: readonly QuickNote[]) => void) | null = null
const listeners = new Set<(notes: QuickNote[]) => void>()

/** Newest first; ties broken by id so two devices agree on the order of a same-instant pair. */
function sorted(notes: readonly QuickNote[]): QuickNote[] {
    return [...notes].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

function emit(): void {
    const snapshot = sorted(list)
    for (const listener of listeners) listener(snapshot)
}

function sameList(a: readonly QuickNote[], b: readonly QuickNote[]): boolean {
    if (a.length !== b.length) return false
    const sa = sorted(a)
    const sb = sorted(b)
    return sa.every(
        (n, i) =>
            n.id === sb[i].id && n.text === sb[i].text && n.createdAt === sb[i].createdAt && n.under === sb[i].under && n.device === sb[i].device,
    )
}

/** Adopt the open graph's notes and the way to save them. Called on graph open. */
export function setQuickNotes(initial: readonly QuickNote[], persistFn: QuickNotesPersist | null): void {
    list = [...initial]
    persist = persistFn
    emit()
}

/** Adopt a list that arrived from elsewhere (a peer over sync) WITHOUT changing how it is persisted. */
export function adoptQuickNotes(next: readonly QuickNote[]): void {
    if (sameList(list, next)) return
    list = [...next]
    emit()
}

/** Newest first. */
export function getQuickNotes(): QuickNote[] {
    return sorted(list)
}

/** Subscribe to changes; fires immediately with the current list, newest first. Returns an unsubscribe. */
export function subscribeQuickNotes(listener: (notes: QuickNote[]) => void): () => void {
    listeners.add(listener)
    listener(sorted(list))
    return () => listeners.delete(listener)
}

function newId(): string {
    const c = globalThis.crypto
    if (c?.randomUUID) return c.randomUUID()
    // A runtime without Web Crypto (none we ship to); still unique enough for one graph.
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export interface AddQuickNoteOptions {
    /**
     * The moment the note was written, when that is not now: a [[Share Target]] share that
     * waited behind an unlock prompt was written when it was shared, and lands under that day.
     */
    createdAt?: number
    /** The concept to file the note under ({@link QuickNote.under}). */
    under?: string | null
    /** The device writing it ({@link QuickNote.device}). */
    device?: string
    /** The note's id when it already has one: a note handed over from another page keeps its own. */
    id?: string
}

/**
 * Capture a note. Whitespace-only text is refused (`null`) without touching the backend.
 * Inner line breaks are kept: a multi-line note is one note, and becomes one [[Block]] with
 * [[Continuation Line]]s when it reaches the journal.
 */
export async function addQuickNote(text: string, options: AddQuickNoteOptions = {}): Promise<QuickNote | null> {
    const trimmed = text.trim()
    if (trimmed === '') return null
    const note = writtenOn(filedUnder({ id: options.id ?? newId(), text: trimmed, createdAt: options.createdAt ?? Date.now() }, options.under), options.device)
    list = [...list, note]
    emit()
    try {
        await persist?.add(note)
    } catch (err) {
        // By id, never back to a list kept from before: another note may have been added since.
        list = list.filter((n) => n.id !== note.id)
        emit()
        throw err
    }
    return note
}

/** Remove by id. Ids that match nothing are ignored; a removal that changes nothing writes nothing. */
export async function removeQuickNotes(ids: readonly string[]): Promise<void> {
    const present = new Set(list.map((n) => n.id))
    const removing = ids.filter((id) => present.has(id))
    if (removing.length === 0) return
    const gone = new Set(removing)
    const removed = list.filter((n) => gone.has(n.id))
    list = list.filter((n) => !gone.has(n.id))
    emit()
    try {
        await persist?.remove(removing)
    } catch (err) {
        list = unionQuickNotes(list, removed)
        emit()
        throw err
    }
}

/**
 * Delete notes the person threw away, as opposed to notes the move to the journal took: the same
 * removal, and then the graph is told which went, so it can delete a file that only one of them
 * referenced (ADR 0186). The move does not call this: its notes' references are in the journal.
 */
export async function discardQuickNotes(ids: readonly string[]): Promise<void> {
    const gone = new Set(ids)
    const discarded = list.filter((n) => gone.has(n.id))
    await removeQuickNotes(ids)
    if (discarded.length > 0) onDiscard?.(discarded)
}

/** Hear which notes were discarded. The workspace sets it for the open graph; null clears it. */
export function setQuickNoteDiscardHandler(handler: ((notes: readonly QuickNote[]) => void) | null): void {
    onDiscard = handler
}

/** Graph close / test seam. */
export function resetQuickNotes(): void {
    list = []
    persist = null
    onDiscard = null
    emit()
}
