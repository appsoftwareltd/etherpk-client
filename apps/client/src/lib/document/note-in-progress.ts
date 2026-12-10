/**
 * The [[Quick Note]] being written in the [[Quick Note Dialog]]: the text, the files chosen for it,
 * the [[Concept]] it goes under and whether it is a [[Task]], from the first key until Add, and
 * where the last one went.
 *
 * Held here for the open graph, and not in the dialog, which comes and goes: what is in the box
 * when the dialog is dismissed is there when it opens again (ADR 0200, ADR 0230). A reload loses
 * it, as it always has: it is not a note until it is added.
 *
 * Add keeps the note in the [[Held Quick Note]]s first, where nothing can lose it, and then hands
 * it to `deliver`, which writes it into the journal when the journal can be reached
 * (`quick-note-drain.ts`) and leaves it held otherwise.
 *
 * Plain TypeScript, so it is tested in Node. The dialog follows it through `createSubscriber`.
 */
import { createSubscriber } from 'svelte/reactivity'

import type { AssetStore } from '#lib/storage/fs/asset-store.js'

import { NoteFileError, storeNoteFiles } from './quick-note-file-store'
import type { PlacedQuickNote } from './quick-note-place'
import { addQuickNote, type QuickNote } from './quick-notes'
import { shareNoteTextWithFiles } from './share-target'
import type { ImageOptimizer } from './view/image-optimize'
import { PendingNoteFiles } from './view/quick-note-pending-files'

/** Where a note's files go, read when Add is pressed: the open graph's own. */
export interface NoteStorage {
    /** The graph's [[Asset]] store, or null when it has none. */
    assets(): AssetStore | null
    /** The display size a stored picture's reference carries. */
    imageSize(): string | undefined
    /** A test's stand-in for re-encoding a picture. */
    optimize?: ImageOptimizer
}

/** What the keyboard is wanted on once the dialog is there to take it. */
export type QuickNotesFocus = 'box' | 'list'

/**
 * Where an added note went: into the journal, or kept on this device (`why`, for the log) until
 * the journal can be reached.
 */
export type QuickNoteDelivery = { kind: 'added'; placed: PlacedQuickNote } | { kind: 'held'; why: string }

/** What Add does with the note once it is held. */
export interface AddOptions {
    /** This device's id, which the held note carries (`QuickNote.device`). */
    device?: string
    /** Write the held note into the journal, or say why it stays held. Absent, it stays held. */
    deliver?: (note: QuickNote) => Promise<QuickNoteDelivery>
}

/** Where a note went, as the dialog and the Quick Note page say it: "Added to 2026-12-10 under [[Garden]]". */
export function addedWords(placed: Pick<PlacedQuickNote, 'document' | 'concept'>): string {
    return placed.concept ? `Added to ${placed.document} under [[${placed.concept}]]` : `Added to ${placed.document}`
}

/** What a screen reader hears once a note has gone. The dialog shows the same in words and a link. */
export function deliveryAnnouncement(delivery: QuickNoteDelivery): string {
    if (delivery.kind === 'held') return 'Kept on this device until the journal can be reached'
    const { document, concept } = delivery.placed
    return concept ? `Added to ${document} under ${concept}` : `Added to ${document}`
}

interface Submitted {
    text: string
    files: File[]
    under: string | null
    asTask: boolean
}

export class NoteInProgress {
    /** Files chosen for the note, stored when it is added. */
    readonly files = new PendingNoteFiles()

    #text = ''
    #under: string | null = null
    #asTask = false
    #storing = 0
    #error = ''
    #announcement = ''
    #outcome: QuickNoteDelivery | null = null
    #focus: QuickNotesFocus | null = null
    /** Raised when the graph closes, so a write that ends after it leaves the next graph's box alone. */
    #graph = 0

    readonly #listeners = new Set<() => void>()
    readonly #watch = createSubscriber((update) => this.subscribe(update))

    get text(): string {
        this.#watch()
        return this.#text
    }
    set text(text: string) {
        this.#change(() => (this.#text = text))
    }

    /** The concept the note is filed under, or none. */
    get under(): string | null {
        this.#watch()
        return this.#under
    }
    set under(under: string | null) {
        this.#change(() => (this.#under = under))
    }

    /** Whether the note is added as a [[Task]]. Off again after each add. */
    get asTask(): boolean {
        this.#watch()
        return this.#asTask
    }
    set asTask(asTask: boolean) {
        this.#change(() => (this.#asTask = asTask))
    }

    /** How many notes have files still being stored. */
    get storing(): number {
        this.#watch()
        return this.#storing
    }

    /** Why the last add did not happen, until the next one. */
    get error(): string {
        this.#watch()
        return this.#error
    }
    set error(error: string) {
        this.#change(() => (this.#error = error))
    }

    /** What the last action did, for a screen reader; what is on screen confirms itself. */
    get announcement(): string {
        this.#watch()
        return this.#announcement
    }
    set announcement(words: string) {
        this.#change(() => (this.#announcement = words))
    }

    /** Where the last note added went, until the box is cleared or the next note goes. */
    get outcome(): QuickNoteDelivery | null {
        this.#watch()
        return this.#outcome
    }

    /** Say where a note added elsewhere went: a share handed over to the open graph. */
    showDelivery(delivery: QuickNoteDelivery): void {
        this.#change(() => {
            this.#outcome = delivery
            this.#announcement = deliveryAnnouncement(delivery)
        })
    }

    /** Stop saying where the last note went: the dialog opened again. */
    forgetOutcome(): void {
        if (this.#outcome !== null) this.#change(() => (this.#outcome = null))
    }

    /** What the keyboard is wanted on, asked for before the View may be there to take it. */
    get focusAsked(): QuickNotesFocus | null {
        this.#watch()
        return this.#focus
    }

    get canAdd(): boolean {
        return this.text.trim() !== '' || this.files.count > 0
    }

    /** Nothing for Clear to clear. */
    get isEmpty(): boolean {
        return this.text === '' && this.files.count === 0 && this.under === null && !this.asTask
    }

    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener)
        return () => this.#listeners.delete(listener)
    }

    askFocus(on: QuickNotesFocus): void {
        this.#change(() => (this.#focus = on))
    }

    focusTaken(): void {
        this.#change(() => (this.#focus = null))
    }

    clear(): void {
        this.files.clear()
        this.#change(() => {
            this.#empty()
            this.#error = ''
            this.#outcome = null
        })
    }

    /**
     * Put text into the box from outside it: a [[Share Target]] share whose write was refused
     * (ADR 0087). Text already there is kept and this goes after it, a blank line between.
     */
    offer(text: string): void {
        this.#change(() => {
            this.#text = this.#after(text)
            this.#announcement = 'The shared text is in the box'
        })
    }

    /**
     * Add the note. The box empties at once, not when the write lands: the write is asynchronous
     * (a file on a Filesystem Backend), and emptying it afterwards would wipe whatever had been
     * typed next. The note is already in the list optimistically, so the box is free. A refused
     * write gives everything back, after whatever has been typed since.
     *
     * Not guarded against an add already in flight: a second Enter while the first write is still
     * landing is a second note, not a repeat (the box was empty, so it cannot be the same text).
     * Each add is its own note with its own id, and the store tolerates the overlap.
     */
    async add(storage: NoteStorage, options: AddOptions = {}): Promise<void> {
        if (!this.canAdd) return
        const graph = this.#graph
        const submitted: Submitted = { text: this.#text, files: this.files.take(), under: this.#under, asTask: this.#asTask }
        this.#change(() => {
            this.#empty()
            this.#error = ''
            this.#outcome = null
        })
        try {
            // A task's checkbox is the note's own text, as on the share page (`shareNoteText`).
            const text = submitted.files.length === 0 ? shareNoteTextWithFiles(submitted.text, [], submitted.asTask) : await this.#withFiles(submitted, storage, graph)
            // The graph closed while the files were stored: the note is not the next graph's.
            if (graph !== this.#graph) return
            const added = await addQuickNote(text, { under: submitted.under, ...(options.device ? { device: options.device } : {}) })
            if (added && graph === this.#graph) await this.#deliver(added, options, graph)
        } catch (err) {
            if (graph === this.#graph) this.#giveBack(submitted, err)
        }
    }

    /** Hand the held note to the journal, and say where it went. Held already, so a failure loses nothing. */
    async #deliver(added: QuickNote, options: AddOptions, graph: number): Promise<void> {
        if (!options.deliver) {
            this.announcement = 'Note added'
            return
        }
        const delivery = await options.deliver(added).catch((error: unknown): QuickNoteDelivery => ({ kind: 'held', why: (error as Error).message }))
        if (graph === this.#graph) this.showDelivery(delivery)
    }

    /** Graph close: the box goes with the graph it was for. */
    reset(): void {
        this.#graph += 1
        this.files.clear()
        this.#change(() => {
            this.#empty()
            this.#storing = 0
            this.#error = ''
            this.#announcement = ''
            this.#outcome = null
            this.#focus = null
        })
    }

    /** Store the files and write their references after the text: a photo takes a moment to re-encode. */
    async #withFiles(submitted: Submitted, storage: NoteStorage, graph: number): Promise<string> {
        const store = storage.assets()
        if (!store) throw new Error('this graph cannot store files.')
        this.#change(() => (this.#storing += 1))
        try {
            const saved = await storeNoteFiles(submitted.files, store, storage.optimize)
            return shareNoteTextWithFiles(submitted.text, saved, submitted.asTask, storage.imageSize())
        } finally {
            if (graph === this.#graph) this.#change(() => (this.#storing -= 1))
        }
    }

    #giveBack(submitted: Submitted, err: unknown): void {
        const taken = !this.isEmpty
        this.files.add(submitted.files)
        // A file already stored is named, since nothing references it.
        const stored = err instanceof NoteFileError ? err.stored.map((asset) => asset.name) : []
        const why = `Could not add the note: ${(err as Error).message}`
        this.#change(() => {
            this.#text = this.#after(submitted.text)
            // A choice made since is the person's latest.
            if (!taken) {
                this.#under = submitted.under
                this.#asTask = submitted.asTask
            }
            this.#error = stored.length > 0 ? `${why} ${stored.join(', ')} was stored and is not in any note.` : why
            this.#announcement = this.#error
        })
    }

    /** `text` after what the box holds, a blank line between; alone in an empty box. */
    #after(text: string): string {
        if (this.#text.trim() === '') return text
        return text.trim() === '' ? this.#text : `${this.#text.replace(/\s+$/, '')}\n\n${text}`
    }

    #empty(): void {
        this.#text = ''
        this.#under = null
        this.#asTask = false
    }

    #change(make: () => void): void {
        make()
        for (const listener of this.#listeners) listener()
    }
}

/** The open graph's. The workspace resets it as the graph closes. */
export const noteInProgress = new NoteInProgress()
