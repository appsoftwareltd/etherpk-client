/**
 * Deliver [[Held Quick Note]]s into the journal of one open graph (ADR 0230): the drain
 * (`quick-note-drain.ts`) with what the workspace or the Quick Note page knows about reaching the
 * journal. Both surfaces hold a note first and then ask for it here, so Add, an open of the graph
 * and a reconnect all move notes the same way.
 *
 * `unreachable` says why the journal cannot be written now (offline, a registry not confirmed in
 * time, a graph that cannot create entries); the notes then stay held and nothing is tried.
 */
import { drainHeldQuickNotes, type DrainDeps, type DrainOutcome } from './quick-note-drain'
import type { QuickNoteDelivery } from './note-in-progress'
import { localDayOf, noteInJournal, placeQuickNote, type PlacedQuickNote, type QuickNoteJournal } from './quick-note-place'
import type { QuickNote } from './quick-notes'

export interface QuickNoteDeliveryDeps extends Omit<DrainDeps, 'place' | 'inJournal' | 'also'> {
    /** The graph's journal, read when a drain starts: the store can change as the graph reopens. */
    journal(): QuickNoteJournal | null
    /** Null when the journal can be written now, or why it cannot. */
    unreachable(): Promise<string | null>
    /** Delete notes the person threw away, and their files (`discardQuickNotes`). */
    discard(ids: readonly string[]): Promise<void>
}

export interface QuickNoteDeliverer {
    /** Move every held note this device moves. Null when the journal cannot be reached. */
    drain(): Promise<{ outcome: DrainOutcome } | { unreachable: string }>
    /** Move held notes, and say where `note` went. */
    deliver(note: QuickNote): Promise<QuickNoteDelivery>
    /**
     * Move `note`, which another device wrote, from this one: the person asked, because the device
     * that wrote it may never come back for it. Says where it went, as `deliver` does.
     */
    addFromHere(note: QuickNote): Promise<QuickNoteDelivery>
    /**
     * Delete a held note the person threw away, under the drain's lock: `added` when a drain wrote it
     * into the journal first, so it is left there with its files rather than deleted under them.
     */
    discard(note: QuickNote): Promise<'deleted' | 'added'>
}

export function createQuickNoteDelivery(deps: QuickNoteDeliveryDeps): QuickNoteDeliverer {
    /**
     * Where each note this page moved went. A drain moves every held note, so a note added while
     * another drain ran is often moved by that one: its own delivery finds it here.
     */
    const moved = new Map<string, PlacedQuickNote>()

    async function drain(also?: ReadonlySet<string>): Promise<{ outcome: DrainOutcome } | { unreachable: string }> {
        const journal = deps.journal()
        const why = journal ? await deps.unreachable() : 'The graph is not open.'
        if (why !== null || !journal) return { unreachable: why ?? 'The graph is not open.' }
        const outcome = await drainHeldQuickNotes({
            ...deps,
            place: (note) => placeQuickNote(journal, note),
            inJournal: (note) => noteInJournal(journal, note),
            ...(also ? { also } : {}),
        })
        for (const placed of outcome.placed) moved.set(placed.id, placed)
        if (outcome.failed) console.warn('[quick-notes] a held note could not be written into the journal', outcome.failed.error)
        return { outcome }
    }

    /** Where `note` went once `result`'s drain ended. */
    function deliveredBy(note: QuickNote, result: { outcome: DrainOutcome } | { unreachable: string }): QuickNoteDelivery {
        const placed = moved.get(note.id)
        if (placed) return { kind: 'added', placed }
        if ('unreachable' in result) return { kind: 'held', why: result.unreachable }
        if (result.outcome.failed) return { kind: 'held', why: result.outcome.failed.error.message }
        // Moved by a drain in another tab of this browser: its entry is the day it was written.
        if (!deps.held.list().some((still) => still.id === note.id)) {
            return { kind: 'added', placed: { id: note.id, document: localDayOf(note.createdAt), line: 0, fingerprint: null, concept: note.under ?? null } }
        }
        return { kind: 'held', why: 'The note is waiting for another device.' }
    }

    return {
        drain: () => drain(),
        async deliver(note) {
            return deliveredBy(note, await drain())
        },
        async addFromHere(note) {
            return deliveredBy(note, await drain(new Set([note.id])))
        },
        discard(note) {
            return deps.lock(async () => {
                if (!deps.held.list().some((still) => still.id === note.id)) return 'added' as const
                await deps.discard([note.id])
                return 'deleted' as const
            })
        },
    }
}
