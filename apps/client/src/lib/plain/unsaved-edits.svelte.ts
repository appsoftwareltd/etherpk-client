/**
 * The [[Unsaved Edits]] of a [[Plain Folder]] or of the [[Single File]]s of a window (ADR 0235): which
 * files have them, saving them, keeping their copies, and the question asked before they would go.
 *
 * The question is VS Code's: "Do you want to save the changes you made to notes.md?" with Save,
 * Don't Save and Cancel, or for several files one question that lists them, with Save All. Tabs closed
 * together (Close Others, Close All) are asked about once: each refused close joins a batch, and the
 * batch is asked about when the closes that made it have all been tried.
 */
import type { PlainFolderStore } from './plain-folder-store'
import { NO_UNSAVED_COPIES, type UnsavedCopies } from './unsaved-copies'

/** What the person chose: the edits were saved, thrown away, or the close was called off. */
export type UnsavedAnswer = 'saved' | 'discarded' | 'cancelled'

/** The question on screen: the files it is about. */
export interface UnsavedQuestion {
    readonly paths: readonly string[]
}

export interface UnsavedEditsOptions {
    store: PlainFolderStore
    copies?: UnsavedCopies
    /** Saving as you type: nothing is asked, and no copies are kept. */
    saveAsYouType: () => boolean
    /** A save failed or stopped at a conflict, and the close it was for did not happen. */
    onNotSaved?: (paths: readonly string[]) => void
}

export class UnsavedEdits {
    /** The files with unsaved edits now, in the order they were opened. */
    paths = $state.raw<readonly string[]>([])
    /** The question on screen, or null. */
    question = $state.raw<UnsavedQuestion | null>(null)

    readonly #store: PlainFolderStore
    readonly #copies: UnsavedCopies
    readonly #options: UnsavedEditsOptions
    #answer: ((answer: UnsavedAnswer) => void) | null = null
    /** Asked one after another: a second question waits for the first to be answered. */
    #queue: Promise<unknown> = Promise.resolve()
    /** Tabs refused in this turn of the event loop, with how to close each once the person has answered. */
    #batch: { path: string; close: () => void }[] = []

    constructor(options: UnsavedEditsOptions) {
        this.#store = options.store
        this.#copies = options.copies ?? NO_UNSAVED_COPIES
        this.#options = options
    }

    /** Follow the store. Returns a function that stops. */
    attach(): () => void {
        const stopState = this.#store.onStateChanged((path) => {
            this.#refresh()
            this.#copies.note(path, this.#options.saveAsYouType() ? null : this.#store.unsavedOf(path))
        })
        const stopRename = this.#store.onDocumentRenamed((from, to) => this.#copies.moved(from, to))
        return () => {
            stopState()
            stopRename()
            this.#copies.dispose()
        }
    }

    has(path: string): boolean {
        return this.paths.includes(path)
    }

    /** Save one file. Resolves with whether it now holds its edits. */
    async save(path: string): Promise<boolean> {
        await this.#store.flushDocument(path)
        this.#refresh()
        return !this.#store.unsavedPaths().includes(path)
    }

    /** Save every file. Resolves with the files that still have unsaved edits: a save failed or stopped at a conflict. */
    async saveAll(): Promise<string[]> {
        await this.#store.flushAll()
        this.#refresh()
        return this.#store.unsavedPaths()
    }

    /**
     * Ask about the unsaved edits among `paths` before they would be lost, and act on the answer:
     * save them, or put the files back as they were saved. Nothing unsaved among them asks nothing.
     */
    ask(paths: readonly string[]): Promise<UnsavedAnswer> {
        const next = this.#queue.then(() => this.#askNow(paths))
        this.#queue = next.catch(() => undefined)
        return next
    }

    /** The person pressed one of the question's buttons. */
    choose(choice: 'save' | 'discard' | 'cancel'): void {
        const answer = this.#answer
        if (!answer || !this.question) return
        const paths = this.question.paths
        this.question = null
        this.#answer = null
        if (choice === 'cancel') return answer('cancelled')
        if (choice === 'discard') {
            for (const path of paths) this.#store.revert(path)
            this.#refresh()
            return answer('discarded')
        }
        void this.#saveThese(paths).then(answer)
    }

    /**
     * A tab showing `path` is being closed. True lets it close. False when the file has unsaved edits:
     * the tab joins the question asked once this turn's closes have all been tried, and `close` runs
     * when the person has saved or discarded the edits.
     */
    guardTab(path: string, close: () => void): boolean {
        if (this.#options.saveAsYouType() || !this.has(path)) return true
        if (this.#batch.length === 0) queueMicrotask(() => void this.#askBatch())
        if (!this.#batch.some((entry) => entry.path === path)) this.#batch.push({ path, close })
        return false
    }

    /** Throw away every copy: the person chose Discard them, or the folder is left without saving. */
    clearCopies(): Promise<void> {
        return this.#copies.clear()
    }

    /** Write every pending copy now: the page is going. */
    keepCopies(): Promise<void> {
        return this.#copies.flush()
    }

    #refresh(): void {
        const next = this.#store.unsavedPaths()
        if (next.length !== this.paths.length || next.some((path, i) => path !== this.paths[i])) this.paths = next
    }

    #askNow(paths: readonly string[]): Promise<UnsavedAnswer> {
        this.#refresh()
        const unsaved = this.#store.unsavedPaths().filter((path) => paths.includes(path))
        if (unsaved.length === 0 || this.#options.saveAsYouType()) return Promise.resolve('saved')
        return new Promise<UnsavedAnswer>((resolve) => {
            this.#answer = resolve
            this.question = { paths: unsaved }
        })
    }

    async #saveThese(paths: readonly string[]): Promise<UnsavedAnswer> {
        await Promise.all(paths.map((path) => this.#store.flushDocument(path)))
        this.#refresh()
        const left = paths.filter((path) => this.#store.unsavedPaths().includes(path))
        if (left.length === 0) return 'saved'
        // Closing now would lose what could not be written: the close is called off, and the person told.
        this.#options.onNotSaved?.(left)
        return 'cancelled'
    }

    async #askBatch(): Promise<void> {
        const batch = this.#batch
        this.#batch = []
        const answer = await this.ask(batch.map((entry) => entry.path))
        if (answer === 'cancelled') return
        for (const entry of batch) entry.close()
    }
}

/** The question's words (ADR 0235): VS Code's, for one file and for several. */
export function unsavedQuestionText(paths: readonly string[], nameOf: (path: string) => string): { title: string; message: string } {
    if (paths.length === 1) {
        return { title: `Do you want to save the changes you made to ${nameOf(paths[0])}?`, message: 'Your changes will be lost if you don’t save them.' }
    }
    return { title: `Do you want to save the changes to the following ${paths.length} files?`, message: 'Your changes will be lost if you don’t save them.' }
}
