/**
 * Move the person's [[Held Quick Note]]s into the journal (ADR 0230): the notes that could not be
 * written there when they were added (offline, a locked vault, a graph that would not open, a
 * journal that could not be caught up in time, a folder graph written from outside the workspace).
 * The person's own Client does it by itself, on the first open that can reach the journal, and each
 * note goes into the entry of the day it was written (`quick-note-place.ts`).
 *
 * Two rules keep a note from being written twice, and one keeps it from being lost:
 *
 * - **Only the device that wrote a note moves it** (`QuickNote.device`). The held list is synced,
 *   and two of the person's devices online at once could each read a note before either had removed
 *   it; a CRDT has no compare-and-set to stop the second. A note held before the field existed has
 *   no device, and any of the person's devices may move it (the `bugs/` configuration of the model).
 *   So may a device the person asks to add another device's note (`also`): the device that wrote it
 *   may be gone for good, and the person accepts that the two could both write it if it is not.
 * - **On one device, one drain at a time.** Two tabs, or the Quick Note page beside the workspace,
 *   read the same list: the drain runs under a lock the browser holds for the whole origin
 *   (`navigator.locks`, `quick-note-outbox.ts`), and reads the list again under it.
 * - **The journal is written first, and the note removed after.** Removal waits until the journal's
 *   change is stored on this device (`stored`), so a tab closed between the two leaves the note held
 *   and written, never neither. Around the write this device records the note as `writing`, then
 *   `written` (`log`, kept in `localStorage`, which writes at once). A later drain removes a
 *   `written` note without writing it again, and writes a `writing` one again only when the entry
 *   does not hold it: the tab closed after the write began, and the write may or may not have been
 *   stored. The record is kept for a week after the note leaves the list (`PlacedLog`), so a tab
 *   that has not yet heard the removal does not write the note again.
 *
 * Model: spec/quick-note-drain ([[Formal Models]]).
 */
import type { PlacedQuickNote } from './quick-note-place'
import type { QuickNote } from './quick-notes'

/** The person's held list, as the drain reads and changes it. */
export interface HeldQuickNotes {
    /** The notes held now. Read again under the lock and before each note. */
    list(): readonly QuickNote[]
    remove(ids: readonly string[]): Promise<void>
}

/**
 * What this device has done with each note it is moving: `writing` from just before the journal
 * write, `written` once the write is stored on the device.
 */
export type PlacedState = 'writing' | 'written'

/**
 * The record of what this device did with each note, shared by every tab of the browser. A record
 * outlives the note's removal from the held list by a week (`PLACED_RECORD_KEPT_MS`): each tab has
 * its own copy of the list and hears another tab's removal only through the relay, so a tab that
 * has not heard it yet still holds the note, and the `written` record is what stops it writing the
 * note again.
 */
export interface PlacedLog {
    state(id: string): PlacedState | null
    set(id: string, state: PlacedState): void
    /** Forget the records of notes not among `held` that were last changed over a week ago. */
    forget(held: readonly string[]): void
}

export interface DrainDeps {
    /** This device's id (`thisDevice`). */
    device: string
    held: HeldQuickNotes
    /** Write one note into the journal of its day. Throws when the journal cannot be written. */
    place(note: QuickNote): Promise<PlacedQuickNote>
    /** Resolves once the journal's change for `placed` is stored on this device. */
    stored(placed: PlacedQuickNote): Promise<void>
    /**
     * Whether the entry of the note's day holds it already: asked only of a note whose write began
     * and was not seen stored, as when the tab closed in between (`entryHoldsNote`).
     */
    inJournal(note: QuickNote): Promise<boolean>
    log: PlacedLog
    /** Run `work` while no other drain of this graph on this device runs. */
    lock<T>(work: () => Promise<T>): Promise<T>
    /**
     * Notes another device wrote that this drain moves too, because the person asked for them from
     * this device: the device that wrote them may be gone (its storage cleared, a private window
     * closed), and then nothing else would ever move them.
     */
    also?: ReadonlySet<string>
}

export interface DrainOutcome {
    /** The notes written into the journal, oldest first. */
    placed: PlacedQuickNote[]
    /** The note the drain stopped at, and why; the rest stay held for the next drain. */
    failed?: { note: QuickNote; error: Error }
}

/** Whether this device moves `note`: one it wrote, or one held before notes named their device. */
export function movesNote(note: QuickNote, device: string): boolean {
    return note.device === undefined || note.device === device
}

/** Oldest first, ties by id, so an entry reads in the order the notes were written. */
function oldestFirst(a: QuickNote, b: QuickNote): number {
    return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export async function drainHeldQuickNotes(deps: DrainDeps): Promise<DrainOutcome> {
    return deps.lock(async () => {
        const held = deps.held.list()
        deps.log.forget(held.map((note) => note.id))
        const placed: PlacedQuickNote[] = []
        const moves = (note: QuickNote) => movesNote(note, deps.device) || deps.also?.has(note.id) === true
        for (const note of held.filter(moves).sort(oldestFirst)) {
            // Gone since the list was read: another of the person's devices moved a note from before
            // notes named their device, or the person deleted it.
            if (!deps.held.list().some((still) => still.id === note.id)) continue
            try {
                if (!(await writtenBefore(note, deps))) {
                    deps.log.set(note.id, 'writing')
                    const written = await deps.place(note)
                    await deps.stored(written)
                    deps.log.set(note.id, 'written')
                    placed.push(written)
                }
                await deps.held.remove([note.id])
            } catch (error) {
                return { placed, failed: { note, error: error instanceof Error ? error : new Error(String(error)) } }
            }
        }
        return { placed }
    })
}

/** Whether an earlier drain on this device wrote `note` into the journal and stopped before removing it. */
async function writtenBefore(note: QuickNote, deps: DrainDeps): Promise<boolean> {
    const state = deps.log.state(note.id)
    if (state === 'written') return true
    return state === 'writing' && (await deps.inJournal(note))
}
