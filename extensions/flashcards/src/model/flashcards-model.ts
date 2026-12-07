/**
 * The live Flashcards model: the graph's Flashcards (found through the backlinks of the marker and
 * matched to their history through edits), the person's Review History (in Personal Records), and
 * the queues and counts the side bar and the Review tab draw.
 *
 * - **Finding.** A scan reads the backlinks of `Flashcard`, turns them into Flashcards
 *   (`cards/scan.ts`) and gives each its id by matching it to the anchors kept in the collection
 *   `anchors` (`cards/match.ts`). A scan runs as the graph opens, after an index update that touches
 *   the marker's backlinks or a document holding Flashcards, and after a rename. Only the newest
 *   scan's answer is used: a scan that finds a newer one started drops its own before writing.
 * - **History.** The collection `flashcards` holds each Flashcard's schedule, one record per writer
 *   (`history/review-history.ts`), and `reviews-YYYY-MM` each month's Reviews. A writer is this
 *   model, not the device: two tabs of one browser are two writers, so they never write one key.
 * - **Time.** A clock ticks every 30 seconds, so a learning step, a Skip's hour and midnight come
 *   round without a write to wake them.
 * - **Changes.** Plain TypeScript, so its tests need no Svelte: every change calls the listeners
 *   `subscribe` added, and what is worked out from the history is kept until the next change. The
 *   Views read it through `reactive.svelte.ts`, which turns the listeners into Svelte's reactivity.
 */
import type { ExtensionContext, PersonalRecordCollection } from '@appsoftwareltd/etherpk-extension-api'

import { normaliseWords, removeMarkers } from '../cards/markdown'
import { matchFlashcards, type FlashcardAnchor } from '../cards/match'
import { FLASHCARD_MARKER, scanFlashcards, type Flashcard } from '../cards/scan'
import { currentRecords, FLASHCARD_RECORDS, forgetFlashcard, ReviewSession as HistorySession, settle, writeRecord, type FlashcardRecord } from '../history/review-history'
import { reviewLogCollectionName, reviewsOnDay, type DayTally } from '../history/review-log'
import { localDay, MS_PER_DAY, MS_PER_HOUR } from '../scheduler/days'
import { FSRS6_DEFAULT_WEIGHTS, formatInterval, isDue, isFlashcardState, newFlashcardState, previewIntervals, schedule, type FlashcardState, type Rating, type SchedulerOptions } from '../scheduler/fsrs'
import { buildQueue, comingTomorrow, forecast, isLeech, keepSiblingsApart, type Queue, type QueueEntry, type QueueFlashcard } from '../scheduler/queue'
import { readSettings, type FlashcardSettings } from '../settings'
import type { AheadOffer, BulletFlashcards, FlashcardsModel, ListedFlashcard, PreviewReason, ReviewCard, ReviewSession, ScopeCounts } from './model'
import { WHOLE_GRAPH, type ReviewScope } from './scope'
import { flashcardSources } from './sources'

/** The collection that keeps where each Flashcard was last seen. */
export const ANCHORS = 'anchors'
const TICK_MS = 30_000
const SCAN_DELAY_MS = 400

/** An anchor as kept: the matcher's, and when the Flashcard was first found, for new ones' order. */
interface KeptAnchor extends FlashcardAnchor {
    firstSeen?: number
}

/** A Flashcard the model knows: found in the text, with its history's id. */
interface Known {
    flashcard: Flashcard
    id: string
    /** The bullet: a Cloze's siblings share it. */
    sibling: string
}

/**
 * A line of markdown as words to read in a list or a breadcrumb: the first line, with link brackets,
 * a link's address, highlight, bold and code marks taken out.
 */
export function readableWords(markdown: string): string {
    return markdown
        .split('\n')[0]
        .replace(/\[\[([^\]]+)\]\]/g, '$1')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/==([^=]+)==/g, '$1')
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
}

/**
 * A Cloze bullet's Question as words with every blank hidden, for a title: the first Cloze's own
 * blank, and the words each of the bullet's other Clozes hides, wherever they are written.
 */
export function clozeTitle(first: Flashcard, others: readonly Flashcard[]): string {
    let words = readableWords(first.question)
    for (const other of others) {
        const hidden = other.hidden === null ? '' : readableWords(other.hidden)
        if (hidden !== '') words = words.replace(new RegExp(hidden.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[…]')
    }
    return words
}

export interface ModelDeps {
    now?: () => number
    newId?: () => string
    /** A number from 0 up to 1, as `Math.random` gives: the order of a Preview all. */
    random?: () => number
}

function isAnchor(value: unknown): value is KeptAnchor {
    if (typeof value !== 'object' || value === null) return false
    const anchor = value as Record<string, unknown>
    return typeof anchor.document === 'string' && typeof anchor.line === 'number' && typeof anchor.words === 'string' && typeof anchor.fingerprint === 'string'
}

export class LiveFlashcardsModel implements FlashcardsModel {
    #status: 'loading' | 'ready' | 'error' = 'loading'
    #error: string | null = null
    #hasProtected = false
    #listeners = new Set<() => void>()
    /** What is worked out from the history, by name, until the next change. */
    #cache = new Map<string, unknown>()

    readonly #context: ExtensionContext
    readonly #now: () => number
    readonly #newId: () => string
    readonly #random: () => number
    /** This model's writer id in the history: see the top of this file. */
    readonly writer: string

    #found: Known[] = []
    #conceptNames = new Map<string, string>()
    #settings = readSettings({ get: () => undefined })
    /** When a skipped Flashcard comes back, by id. Kept on this device for this visit. */
    #skips = new Map<string, number>()

    #records: PersonalRecordCollection | undefined
    #anchors: PersonalRecordCollection | undefined
    #logs = new Map<string, PersonalRecordCollection>()
    #firstSeen = new Map<string, number>()
    #documentKeys = new Set<string>()
    #scanGeneration = 0
    #generation = 0
    #scanTimer: ReturnType<typeof setTimeout> | undefined
    #ticker: ReturnType<typeof setInterval> | undefined
    #stops: (() => void)[] = []
    #stopped = false
    /** The history is open and heard: `start` finished. Until then Try again starts again. */
    #started = false
    #starting = false

    constructor(context: ExtensionContext, deps: ModelDeps = {}) {
        this.#context = context
        this.#now = deps.now ?? (() => Date.now())
        this.#newId = deps.newId ?? (() => crypto.randomUUID())
        this.#random = deps.random ?? Math.random
        this.writer = this.#newId()
    }

    // --- Starting and stopping ---------------------------------------------------------------

    async start(): Promise<void> {
        if (this.#starting || this.#started) return
        this.#starting = true
        try {
            await this.#open()
        } finally {
            this.#starting = false
        }
    }

    async #open(): Promise<void> {
        const context = this.#context
        this.#readSettings()
        this.#stops.push(context.settings.subscribe(() => this.#readSettings()))
        try {
            this.#records = await context.personalRecords.open(FLASHCARD_RECORDS)
            this.#anchors = await context.personalRecords.open(ANCHORS)
            await this.#openLogs()
        } catch (error) {
            console.error('[flashcards] could not open the Review History', error)
            // Whatever did open is closed again, so Try again starts from nothing: a model with half
            // its collections would find Flashcards it could not keep or save an answer for.
            this.#teardown()
            this.#fail('Your Review History could not be opened, so Flashcards cannot be shown. Try again, or reload EtherPK.')
            return
        }
        if (this.#stopped) return this.#teardown()
        this.#stops.push(this.#records.subscribe(() => this.#touch()))
        this.#stops.push(
            context.index.onUpdated((update) => {
                if (this.#concernsFlashcards(update)) this.#scheduleScan()
            }),
        )
        this.#stops.push(
            context.events.on('concept:renamed', ({ from, to }) => {
                this.#renameAnchors(from, to)
                this.#scheduleScan()
            }),
        )
        this.#ticker = setInterval(() => void this.#tick(), TICK_MS)
        this.#started = true
        await this.#scan()
    }

    stop(): void {
        this.#stopped = true
        this.#teardown()
    }

    /** Stop hearing and close every collection, leaving the model as it was before `start`. */
    #teardown(): void {
        this.#started = false
        clearTimeout(this.#scanTimer)
        clearInterval(this.#ticker)
        for (const stop of this.#stops.splice(0)) stop()
        this.#records?.close()
        this.#anchors?.close()
        this.#records = undefined
        this.#anchors = undefined
        for (const log of this.#logs.values()) log.close()
        this.#logs.clear()
    }

    get status(): 'loading' | 'ready' | 'error' {
        return this.#status
    }

    get error(): string | null {
        return this.#error
    }

    get hasProtected(): boolean {
        return this.#hasProtected
    }

    /** Hear every change. Returns the way to stop. */
    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener)
        return () => this.#listeners.delete(listener)
    }

    /**
     * What every marker's button says and does, as one string: where each Flashcard is, its words,
     * and whether it is reviewed or previewed and why. The clock alone never changes it, so the
     * editor draws its buttons again only when one of them would differ.
     */
    get #markers(): string {
        return this.#cached('markers', () => {
            const unreadable = this.#unreadable
            const parts = this.#found.map(({ flashcard, id }) => {
                const how = flashcard.kind === 'unfinished' ? 'unfinished' : unreadable.has(id) ? 'unreadable' : JSON.stringify(this.previewReason(id))
                return [flashcard.document, flashcard.line, id, how, flashcard.revealed.split('\n')[0]].join('\n')
            })
            return [this.#status, ...parts].join('\u0000')
        })
    }

    subscribeMarkers(listener: () => void): () => void {
        let last = this.#markers
        return this.subscribe(() => {
            const next = this.#markers
            if (next === last) return
            last = next
            listener()
        })
    }

    #fail(message: string): void {
        this.#status = 'error'
        this.#error = message
        this.#touch()
    }

    #readSettings(): void {
        this.#settings = readSettings(this.#context.settings)
        this.#touch()
    }

    /** Something changed: forget what was worked out, and tell the listeners. */
    #touch(): void {
        this.#cache.clear()
        for (const listener of [...this.#listeners]) {
            try {
                listener()
            } catch (error) {
                console.error('[flashcards] a listener threw', error)
            }
        }
    }

    /** `make()`'s answer, kept under `key` until the next change. */
    #cached<T>(key: string, make: () => T): T {
        if (this.#cache.has(key)) return this.#cache.get(key) as T
        const value = make()
        this.#cache.set(key, value)
        return value
    }

    async #tick(): Promise<void> {
        await this.#openLogs().catch((error) => console.error('[flashcards] could not open a month of Reviews', error))
        this.#touch()
    }

    /** The logs of this month and of tomorrow's month, so a Review at midnight on the last day has its log open. */
    async #openLogs(): Promise<void> {
        const now = this.#now()
        for (const name of new Set([reviewLogCollectionName(now), reviewLogCollectionName(now + MS_PER_DAY)])) {
            if (this.#logs.has(name)) continue
            const log = await this.#context.personalRecords.open(name)
            if (this.#stopped) {
                log.close()
                return
            }
            this.#logs.set(name, log)
            this.#stops.push(log.subscribe(() => this.#touch()))
        }
    }

    /** The log of a month, open. Throws when it is not open yet, which the answer reports. */
    #log(name: string): PersonalRecordCollection {
        const log = this.#logs.get(name)
        if (!log) throw new Error(`The Review log ${name} is not open yet.`)
        return log
    }

    // --- Finding Flashcards ------------------------------------------------------------------

    /** The key of the concept a name opens, an alias's page included. */
    #aliasKey = (name: string): string => this.#context.concepts.key(this.#context.concepts.canonicalName(name))

    #concernsFlashcards(update: { full: boolean; changedConceptKeys: ReadonlySet<string>; backlinkTargetsChanged: ReadonlySet<string> }): boolean {
        if (update.full) return true
        const marker = this.#aliasKey(FLASHCARD_MARKER)
        for (const key of update.backlinkTargetsChanged) if (key === marker || this.#aliasKey(key) === marker) return true
        for (const key of update.changedConceptKeys) if (this.#documentKeys.has(key)) return true
        return false
    }

    #scheduleScan(): void {
        clearTimeout(this.#scanTimer)
        this.#scanTimer = setTimeout(() => void this.#scan(), SCAN_DELAY_MS)
    }

    refresh(): void {
        if (this.#starting) return
        if (!this.#started) {
            this.#status = 'loading'
            this.#error = null
            this.#touch()
            void this.start()
            return
        }
        void this.#scan()
    }

    async #scan(): Promise<void> {
        const generation = ++this.#scanGeneration
        const context = this.#context
        try {
            const backlinks = await context.documents.backlinks(FLASHCARD_MARKER)
            if (generation !== this.#scanGeneration || this.#stopped) return
            const concepts = context.index.allConcepts()
            const protectedKeys = new Set(concepts.filter((concept) => concept.protected).map((concept) => concept.key))
            const isProtected = (document: string) => protectedKeys.has(context.concepts.key(document))
            const found = scanFlashcards(flashcardSources(backlinks), { aliasKey: this.#aliasKey, isProtected })
            const anchors = this.#readAnchors()
            const now = this.#now()
            const match = await matchFlashcards(found, anchors, { now, isProtected, newId: this.#newId })
            if (generation !== this.#scanGeneration || this.#stopped) return
            // New Flashcards come in the order they are written: one scan's are a millisecond apart, in scan order.
            const position = new Map<string, number>()
            found.forEach((flashcard, index) => {
                const id = match.ids.get(flashcard.key)
                if (id !== undefined && !position.has(id)) position.set(id, index)
            })
            this.#keepAnchors(anchors, match.write, match.forget, now, position)
            const known: Known[] = []
            for (const flashcard of found) {
                const id = match.ids.get(flashcard.key)
                known.push({ flashcard, id: id ?? flashcard.key, sibling: `${flashcard.document}\u0000${flashcard.line}` })
            }
            this.#found = known
            this.#documentKeys = new Set(found.map((flashcard) => context.concepts.key(flashcard.document)))
            this.#conceptNames = new Map(concepts.filter((concept) => concept.kind !== 'alias').map((concept) => [concept.key, concept.display]))
            this.#hasProtected = protectedKeys.size > 0
            this.#status = 'ready'
            this.#error = null
            this.#touch()
        } catch (error) {
            console.error('[flashcards] could not find the Flashcards', error)
            if (generation === this.#scanGeneration && this.#status !== 'ready') this.#fail('Your Flashcards could not be found, because the graph could not be read. Try again in a moment.')
        }
    }

    #readAnchors(): Map<string, KeptAnchor> {
        const anchors = new Map<string, KeptAnchor>()
        const collection = this.#anchors
        if (!collection) return anchors
        for (const key of collection.keys()) {
            const value = collection.get(key)
            if (isAnchor(value)) anchors.set(key, value)
        }
        for (const [id, anchor] of anchors) if (anchor.firstSeen !== undefined) this.#firstSeen.set(id, anchor.firstSeen)
        return anchors
    }

    /** Write the anchors that changed and forget those orphaned past their time, unless nothing can be kept. */
    #keepAnchors(held: ReadonlyMap<string, KeptAnchor>, write: ReadonlyMap<string, FlashcardAnchor>, forget: readonly string[], now: number, position: ReadonlyMap<string, number>): void {
        const anchors = this.#anchors
        const records = this.#records
        if (!anchors || !records || this.#context.personalRecords.problem()) return
        if (write.size === 0 && forget.length === 0) return
        try {
            anchors.transact(() => {
                for (const [id, anchor] of write) {
                    const firstSeen = held.get(id)?.firstSeen ?? now + (position.get(id) ?? 0)
                    this.#firstSeen.set(id, firstSeen)
                    anchors.set(id, { ...anchor, firstSeen })
                }
                for (const id of forget) anchors.remove(id)
            })
            for (const id of forget) forgetFlashcard(records, id)
        } catch (error) {
            console.error('[flashcards] could not keep where the Flashcards are', error)
        }
    }

    /** A rename moves a document's Flashcards with it: their anchors follow, so the next scan finds them at once. */
    #renameAnchors(from: string, to: string): void {
        const anchors = this.#anchors
        if (!anchors || this.#context.personalRecords.problem()) return
        const fromKey = this.#context.concepts.key(from)
        try {
            anchors.transact(() => {
                for (const id of anchors.keys()) {
                    const anchor = anchors.get(id)
                    if (isAnchor(anchor) && this.#context.concepts.key(anchor.document) === fromKey) anchors.set(id, { ...anchor, document: to })
                }
            })
        } catch (error) {
            console.error('[flashcards] could not follow a rename', error)
        }
    }

    // --- What the views read -----------------------------------------------------------------

    get notes(): string[] {
        const notes = this.#settings.problems.map((problem) => problem.message)
        const problem = this.#context.personalRecords.problem()
        if (problem) notes.push(problem)
        const unreadable = this.#unreadable.size
        if (unreadable > 0) {
            notes.push(`${unreadable === 1 ? '1 Flashcard was' : `${unreadable} Flashcards were`} last reviewed with a newer version of EtherPK, so ${unreadable === 1 ? 'it is' : 'they are'} not reviewed here. Update EtherPK to review ${unreadable === 1 ? 'it' : 'them'}.`)
        }
        return notes
    }

    /**
     * Flashcards whose schedule this version cannot read: a later version's, or a fault's. They are
     * left out of every queue, and the notes say so, so one record cannot stop a Review.
     */
    get #unreadable(): Set<string> {
        return this.#cached('unreadable', () => {
            const ids = new Set<string>()
            for (const [id, record] of this.#current) if (!isFlashcardState(record.state)) ids.add(id)
            return ids
        })
    }

    get settings(): FlashcardSettings {
        return this.#settings.values
    }

    /** Every Flashcard's current record, read again after each change. */
    get #current(): Map<string, FlashcardRecord<FlashcardState>> {
        return this.#cached('current', () => (this.#records ? currentRecords<FlashcardState>(this.#records) : new Map<string, FlashcardRecord<FlashcardState>>()))
    }

    /** What was done today, every device's Reviews together. */
    get #today(): DayTally {
        return this.#cached('today', () => {
            const now = this.#now()
            const log = this.#logs.get(reviewLogCollectionName(now))
            if (!log) return { newDone: 0, reviewsDone: 0, flashcards: new Set<string>() }
            return reviewsOnDay<FlashcardState>(log, localDay(now), (before) => (before === null || before.phase === 'new' ? 'new' : before.phase === 'review' ? 'review' : 'other'))
        })
    }

    /** The Flashcards that come up for Review: found, with an id, and not Unfinished. */
    get #reviewable(): Known[] {
        return this.#cached('reviewable', () => this.#found.filter((known) => known.flashcard.kind !== 'unfinished'))
    }

    #inScope(scope: ReviewScope): Known[] {
        return this.#cached(`scope:${JSON.stringify(scope)}`, () => {
            const unreadable = this.#unreadable
            return this.#reviewable.filter((known) => !unreadable.has(known.id) && this.#scopeHas(scope, known))
        })
    }

    #scopeHas(scope: ReviewScope, known: Known): boolean {
        if (scope.kind === 'graph') return true
        if (scope.kind === 'concept') return known.flashcard.concepts.includes(scope.key)
        return scope.ids.includes(known.id)
    }

    #queueFlashcards(known: readonly Known[]): QueueFlashcard[] {
        const current = this.#current
        const now = this.#now()
        return known.map(({ id, sibling }) => {
            const record = current.get(id)
            const skippedUntil = this.#skips.get(id)
            return {
                id,
                sibling,
                state: record?.state ?? null,
                suspended: record?.suspended === true,
                ...(skippedUntil !== undefined && skippedUntil > now ? { skippedUntil } : {}),
                firstSeen: this.#firstSeen.get(id) ?? 0,
            }
        })
    }

    /** Today's queue for a scope, as the scheduler orders it. */
    queue(scope: ReviewScope): Queue {
        return this.#cached(`queue:${JSON.stringify(scope)}`, () => this.#buildQueue(scope))
    }

    #buildQueue(scope: ReviewScope): Queue {
        const today = this.#today
        const known = this.#inScope(scope)
        const siblingOf = new Map(this.#reviewable.map((entry) => [entry.id, entry.sibling]))
        const reviewedSiblingsToday = new Map<string, Set<string>>()
        for (const id of today.flashcards) {
            const sibling = siblingOf.get(id)
            if (!sibling) continue
            const ids = reviewedSiblingsToday.get(sibling) ?? new Set<string>()
            ids.add(id)
            reviewedSiblingsToday.set(sibling, ids)
        }
        const { newPerDay, reviewsPerDay, buryRelated } = this.#settings.values
        return buildQueue(this.#queueFlashcards(known), this.#now(), { newPerDay, reviewsPerDay, buryRelated }, { newDone: today.newDone, reviewsDone: today.reviewsDone, reviewedSiblingsToday })
    }

    counts(scope: ReviewScope): ScopeCounts {
        return this.#cached(`counts:${JSON.stringify(scope)}`, () => {
            const { counts, waiting } = this.queue(scope)
            const known = this.#inScope(scope)
            const current = this.#current
            const dueTomorrow = this.forecast(scope)[1] ?? 0
            // What tomorrow takes of the held ones: its bar, less what was coming due then anyway.
            const through = comingTomorrow(dueTomorrow, counts.heldReviews, counts.heldNew, this.#settings.values) - comingTomorrow(dueTomorrow, 0, 0, this.#settings.values)
            return {
                due: counts.due,
                new: counts.new,
                learning: counts.learning,
                later: waiting.length,
                nextAt: counts.nextAt,
                held: counts.held,
                limited: counts.held - through,
                total: known.length,
                suspended: known.filter((entry) => current.get(entry.id)?.suspended === true).length,
                unfinished: this.#found.filter((entry) => entry.flashcard.kind === 'unfinished' && this.#scopeHas(scope, entry)).length,
            }
        })
    }

    /** How many wait now in the whole graph: the count on the Activity Bar's icon. */
    get waiting(): number {
        const counts = this.counts(WHOLE_GRAPH)
        return counts.due + counts.new + counts.learning
    }

    /** The scope of one concept, by any of its names: an alias's is its page's, named as the page is. */
    conceptScope(name: string): ReviewScope {
        const key = this.#aliasKey(name)
        return { kind: 'concept', key, name: this.#conceptNames.get(key) ?? this.#context.concepts.canonicalName(name) }
    }

    #listed(known: Known): ListedFlashcard {
        // A Cloze is named by its own blank, so two Clozes of one bullet read apart.
        const { flashcard } = known
        return { id: known.id, document: flashcard.document, line: flashcard.line, words: readableWords(flashcard.kind === 'cloze' ? flashcard.question : flashcard.revealed) }
    }

    unfinished(scope: ReviewScope): ListedFlashcard[] {
        return this.#cached(`unfinished:${JSON.stringify(scope)}`, () => this.#found.filter((known) => known.flashcard.kind === 'unfinished' && this.#scopeHas(scope, known)).map((known) => this.#listed(known)))
    }

    leeches(scope: ReviewScope): ListedFlashcard[] {
        const current = this.#current
        return this.#cached(`leeches:${JSON.stringify(scope)}`, () => this.#inScope(scope).filter((known) => isLeech(current.get(known.id)?.state ?? null)).map((known) => this.#listed(known)))
    }

    suspended(scope: ReviewScope): ListedFlashcard[] {
        const current = this.#current
        return this.#cached(`suspended:${JSON.stringify(scope)}`, () => this.#inScope(scope).filter((known) => current.get(known.id)?.suspended === true).map((known) => this.#listed(known)))
    }

    /** How many of the scope come due on each of the next seven days, today first. */
    forecast(scope: ReviewScope): number[] {
        return forecast(this.#queueFlashcards(this.#inScope(scope)), localDay(this.#now()), 7)
    }

    upcoming(scope: ReviewScope): number[] {
        return this.#cached(`upcoming:${JSON.stringify(scope)}`, () => {
            const days = this.forecast(scope).slice()
            const { counts, entries, waiting } = this.queue(scope)
            // Today is what waits now and what comes back later today. What today's limits and
            // burying hold back comes tomorrow, as far as tomorrow's limits let it through.
            days[0] = entries.length + waiting.length
            days[1] = comingTomorrow(days[1] ?? 0, counts.heldReviews, counts.heldNew, this.#settings.values)
            return days
        })
    }

    /**
     * The Flashcards Review Ahead may take: in review, not suspended, due on a later day, and not
     * reviewed today (one answered today and due tomorrow was just seen). What today's limits hold
     * back is due today, so it is never one of them.
     */
    #aheadCandidates(scope: ReviewScope): { known: Known; record: FlashcardRecord<FlashcardState> }[] {
        return this.#cached(`ahead:${JSON.stringify(scope)}`, () => {
            if (scope.kind === 'chosen') return []
            const today = localDay(this.#now())
            const reviewed = this.#today.flashcards
            const current = this.#current
            return this.#inScope(scope).flatMap((known) => {
                const record = current.get(known.id)
                if (!record || record.suspended === true || record.state.phase !== 'review' || reviewed.has(known.id) || localDay(record.state.due) <= today) return []
                return [{ known, record }]
            })
        })
    }

    ahead(scope: ReviewScope): AheadOffer | null {
        const candidates = this.#aheadCandidates(scope)
        if (candidates.length === 0) return null
        const day = Math.min(...candidates.map(({ record }) => localDay(record.state.due)))
        const those = candidates.filter(({ record }) => localDay(record.state.due) === day)
        return { day, at: Math.min(...those.map(({ record }) => record.state.due)), count: those.length }
    }

    /**
     * The Flashcards of `ahead(scope)`, soonest due first with a bullet's Flashcards kept apart, each
     * with the moment of its record, so one changed since (answered in another tab, say) is told apart.
     */
    aheadSet(scope: ReviewScope): { id: string; at: number }[] {
        const offer = this.ahead(scope)
        if (!offer) return []
        const those = this.#aheadCandidates(scope)
            .filter(({ record }) => localDay(record.state.due) === offer.day)
            .sort((a, b) => a.record.state.due - b.record.state.due || (this.#firstSeen.get(a.known.id) ?? 0) - (this.#firstSeen.get(b.known.id) ?? 0) || (a.known.id < b.known.id ? -1 : 1))
        return keepSiblingsApart(those, ({ known }) => known.sibling).map(({ known, record }) => ({ id: known.id, at: record.at }))
    }

    /** The moment of a Flashcard's current record, or undefined when it has none. */
    recordAt(id: string): number | undefined {
        return this.#current.get(id)?.at
    }

    previewable(scope: ReviewScope): number {
        if (scope.kind === 'chosen') return 0
        const counts = this.counts(scope)
        return counts.total - counts.suspended
    }

    /** Every Flashcard of the scope that is not suspended, shuffled, with a bullet's Flashcards kept apart. */
    previewOrder(scope: ReviewScope): string[] {
        if (scope.kind === 'chosen') return []
        const current = this.#current
        const those = this.#inScope(scope).filter((known) => current.get(known.id)?.suspended !== true)
        for (let i = those.length - 1; i > 0; i--) {
            const j = Math.floor(this.#random() * (i + 1))
            ;[those[i], those[j]] = [those[j], those[i]]
        }
        return keepSiblingsApart(those, (known) => known.sibling).map((known) => known.id)
    }

    reviewedToday(scope: ReviewScope): number {
        const reviewed = this.#today.flashcards
        if (scope.kind === 'graph') return reviewed.size
        return this.#inScope(scope).filter((known) => reviewed.has(known.id)).length
    }

    /** The Flashcards the scan found, by document key and body line: what the editor's buttons ask after. */
    get #byLine(): Map<string, Known[]> {
        return this.#cached('by-line', () => {
            const lines = new Map<string, Known[]>()
            for (const known of this.#found) {
                const place = `${this.#context.concepts.key(known.flashcard.document)}\n${known.flashcard.line}`
                lines.set(place, [...(lines.get(place) ?? []), known])
            }
            return lines
        })
    }

    flashcardsAt(document: string, line: number, text?: string): BulletFlashcards | null {
        const here = this.#byLine.get(`${this.#context.concepts.key(document)}\n${line}`)
        if (!here || here.length === 0) return null
        const first = here[0].flashcard
        // The scan follows an edit a moment later: a line that no longer reads as the Flashcard found
        // there is answered as holding none, until the next scan says what it holds.
        if (text !== undefined && !this.#lineReads(text, first)) return null
        // A Cloze bullet's title hides every blank, or it would give the answers away above the Question.
        const words = first.kind === 'cloze' ? clozeTitle(first, here.slice(1).map((known) => known.flashcard)) : readableWords(first.revealed)
        if (first.kind === 'unfinished') return { ids: [], unfinished: true, words, dueNow: false, nextDue: null, suspended: false }
        const unreadable = this.#unreadable
        const ids = here.filter((known) => !unreadable.has(known.id)).map((known) => known.id)
        if (ids.length === 0) return null
        const reasons = ids.map((id) => this.previewReason(id))
        const dueNow = reasons.some((reason) => reason === null)
        const due = reasons.flatMap((reason) => (reason?.kind === 'not-due' ? [reason.due] : []))
        return {
            ids,
            unfinished: false,
            words,
            dueNow,
            nextDue: dueNow || due.length === 0 ? null : Math.min(...due),
            suspended: reasons.every((reason) => reason?.kind === 'suspended'),
        }
    }

    /** Whether a line's text, as the editor holds it, is the first line of the Flashcard's Question. */
    #lineReads(text: string, flashcard: Flashcard): boolean {
        const marker = this.#aliasKey(FLASHCARD_MARKER)
        const content = text.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '')
        const words = normaliseWords(removeMarkers(content, (concept) => this.#aliasKey(concept) === marker))
        // A marker alone on its line starts a Question on the next line, which this line cannot show.
        return words === '' || words === normaliseWords(flashcard.revealed.split('\n')[0])
    }

    /**
     * Why a Flashcard asked for from the editor is shown as a Preview, or null when it is reviewed:
     * new, or due now as the queue counts due (a review due today, a step whose moment has come).
     * A suspended one is only ever previewed.
     */
    previewReason(id: string): PreviewReason | null {
        const record = this.#current.get(id)
        if (record?.suspended === true) return { kind: 'suspended' }
        const state = record?.state ?? null
        if (state === null || state.phase === 'new') return null
        const now = this.#now()
        const due = state.phase === 'review' ? isDue(state, now) : state.due <= now
        return due ? null : { kind: 'not-due', due: state.due }
    }

    // --- Changing the history ----------------------------------------------------------------

    /** The scheduler's options for one Flashcard: its id seeds the fuzz, so every device draws alike. */
    schedulerOptions(id: string): SchedulerOptions {
        return { desiredRetention: this.#settings.values.desiredRetention, weights: FSRS6_DEFAULT_WEIGHTS, fuzzSeed: id }
    }

    /** A new Review session's history, over this model's collections. */
    historySession(): HistorySession<FlashcardState> {
        const records = this.#requireRecords()
        return new HistorySession<FlashcardState>({ records, log: (name) => this.#log(name) })
    }

    #requireRecords(): PersonalRecordCollection {
        if (!this.#records) throw new Error('The Review History is not open.')
        return this.#records
    }

    get now(): number {
        return this.#now()
    }

    /**
     * Write what a Review just changed now, not a moment later: a reload or a closed tab straight
     * after an answer must not lose it. A write that fails is reported by Personal Records' problem.
     */
    flushHistory(): void {
        for (const collection of [this.#records, ...this.#logs.values()]) {
            void collection?.flush().catch((error) => console.error('[flashcards] could not write the Review History at once', error))
        }
    }

    newReviewId(): string {
        return this.#newId()
    }

    /** Put a Flashcard back for an hour, with no answer. */
    skip(id: string): void {
        this.#skips.set(id, this.#now() + MS_PER_HOUR)
        this.#touch()
    }

    /** Take back a Skip: an Undo brings the Flashcard back to the front. */
    unskip(id: string): void {
        if (this.#skips.delete(id)) this.#touch()
    }

    /** Whether a Flashcard with this id is in the text now and can be reviewed. */
    has(id: string): boolean {
        return !this.#unreadable.has(id) && this.#reviewable.some((known) => known.id === id)
    }

    isSuspended(id: string): boolean {
        return this.#current.get(id)?.suspended === true
    }

    /** Whether this Flashcard's current record was written here, by this model. */
    writtenHere(id: string): boolean {
        return this.#current.get(id)?.device === this.writer
    }

    /** The Flashcard by id, as the Review tab shows it. */
    card(id: string): ReviewCard | null {
        const known = this.#reviewable.find((entry) => entry.id === id)
        if (!known || this.#unreadable.has(id)) return null
        const { flashcard } = known
        const state = this.#current.get(id)?.state ?? null
        const leech = isLeech(state)
        const preview = previewIntervals(state, this.#now(), this.schedulerOptions(id))
        const intervals = {} as Record<Rating, string>
        for (const rating of [1, 2, 3, 4] as const) intervals[rating] = formatInterval(preview[rating])
        const cloze = flashcard.kind === 'cloze'
        return {
            id,
            document: flashcard.document,
            line: flashcard.line,
            context: flashcard.context.map(readableWords).filter((words) => words !== ''),
            question: [{ text: flashcard.question, depth: 0 }],
            revealed: [{ text: flashcard.revealed, depth: 0 }],
            answer: cloze ? [] : flashcard.answer.map((block) => ({ text: block.text, depth: Math.max(0, block.depth - 1), ...(block.done !== undefined ? { done: block.done } : {}) })),
            cloze,
            due: state === null || state.phase === 'new' ? null : state.due,
            leech,
            lapses: state?.lapses ?? 0,
            intervals,
            preview: null,
            ahead: null,
        }
    }

    session(scope: ReviewScope): ReviewSession {
        return new LiveReviewSession(this, scope)
    }

    async resume(id: string): Promise<void> {
        const records = this.#requireRecords()
        const written = writeRecord<FlashcardState>(records, {
            flashcard: id,
            device: this.writer,
            at: this.#now(),
            next: (current) => ({ state: current?.state ?? newFlashcardState(), suspended: false }),
        })
        // Outside a Review there is nothing to undo it with, so it is settled at once.
        settle(written.token)
        await records.flush()
    }

    /**
     * Delete every record, then find the Flashcards again, under new ids. Until that is done the model
     * is loading, so nothing can be answered under an id about to be dropped, and the generation moves
     * on, so an open Review ends and a new one, with nothing to undo, takes its place. (Found by the
     * random UI run on 2026-12-06: an answer given while the Flashcards were being found again was
     * kept under the old id, and its Undo showed another Flashcard.)
     */
    async deleteHistory(): Promise<void> {
        const personal = this.#context.personalRecords
        this.#status = 'loading'
        this.#generation += 1
        this.#touch()
        try {
            for (const name of await personal.names()) await personal.delete(name)
        } finally {
            this.#firstSeen.clear()
            this.#skips.clear()
            await this.#scan()
        }
    }

    /** Moves on when the history is deleted: a Review started before belongs to the history that went. */
    get generation(): number {
        return this.#generation
    }

    /** The answer schedule for a Review: FSRS-6 from the Flashcard's newest schedule. */
    scheduleFor(id: string, rating: Rating, now: number): (before: FlashcardState | null) => FlashcardState {
        const options = this.schedulerOptions(id)
        return (before) => schedule(before, rating, now, options)
    }

    /** Ask what waits again: after a change the history's own events have not reported yet. */
    touch(): void {
        this.#touch()
    }
}

/**
 * A Review of one scope, over the model's queue, with Undo for every change of the session.
 *
 * - **A chosen bullet** (the button after its marker in the editor) takes its Flashcards in order,
 *   whatever the queue says: each one new or due is reviewed, and each one not due or suspended is a
 *   Preview, with no answer saved (`model.previewReason`). Each comes once. Which of the two a
 *   Flashcard is, is decided when it is first shown and kept until the person acts on it, so a step
 *   coming due under their eyes never turns Done into four answers; only a change of its record
 *   (an answer in another tab) decides it again.
 * - **Review Ahead** (`reviewAhead`) adds the Flashcards of the next day that has any, after what
 *   waits today. The set is the one found when the person asked. Each answer is saved and marked
 *   as given ahead, so the day's limits leave it alone.
 * - **Preview all** (`previewAll`) shows every Flashcard of the scope that is not suspended, in an
 *   order shuffled once, as Previews. Nothing is saved, and the Review it interrupts keeps its Undo.
 */
class LiveReviewSession implements ReviewSession {
    readonly scope: ReviewScope
    readonly #model: LiveFlashcardsModel
    #history: HistorySession<FlashcardState> | null = null
    /** The Flashcard an Undo brought back, shown next whether or not the queue would show it. */
    #pinned: string | null = null
    /**
     * The Flashcard on screen. It stays until the person acts on it while it is still to be
     * reviewed, so a learning step coming due at the next tick of the clock never takes its place
     * under the person's eyes. Answered in another tab or on another device, it is no longer due,
     * and the next one takes its place.
     */
    #shown: string | null = null
    /**
     * The learning steps the person asked to see early (Review it now), as they were when asked. A
     * step answered early leaves the set, so Again's new step of a minute waits like any other.
     */
    #early = new Set<string>()
    /** A chosen bullet's Flashcards, in order; null for a scope the queue orders. */
    readonly #chosen: readonly string[] | null
    /** The chosen Flashcards the person has acted on in this Review: each comes once. */
    #acted = new Set<string>()
    /** Whether each chosen Flashcard shown is a Preview, decided for the record it then had. */
    #decided = new Map<string, { preview: PreviewReason | null; at: number | undefined }>()
    /** The Flashcards asked for ahead of their day, in order, each with the moment of its record when asked. */
    #ahead: { id: string; at: number }[] = []
    #aheadDone = new Set<string>()
    /** A Preview all's Flashcards, in the order shuffled when it was asked for; null when none runs or has just ended. */
    #all: string[] | null = null
    #allDone = new Set<string>()
    #undoable = 0
    #failure: string | null = null
    #last: ReviewCard | null = null
    #closed = false

    constructor(model: LiveFlashcardsModel, scope: ReviewScope) {
        this.#model = model
        this.scope = scope
        this.#chosen = scope.kind === 'chosen' ? scope.ids : null
    }

    get #queue(): Queue {
        return this.#model.queue(this.scope)
    }

    get failure(): string | null {
        return this.#failure
    }

    /** The steps waiting later today that the person asked to see now, earliest first. */
    #earlyEntries(): readonly QueueEntry[] {
        if (this.#early.size === 0) return []
        return this.#queue.waiting.filter((entry) => this.#early.has(entry.flashcard.id))
    }

    /** The chosen Flashcards still to come, in order: in the text, readable, and not yet acted on. */
    #chosenLeft(): string[] {
        return (this.#chosen ?? []).filter((id) => !this.#acted.has(id) && this.#model.has(id))
    }

    /**
     * The Flashcards asked for ahead still to come, in order. One whose record changed since it was
     * asked for (answered in another tab, suspended) is left out, so it is never answered twice.
     */
    #aheadLeft(): string[] {
        const model = this.#model
        return this.#ahead.filter(({ id, at }) => !this.#aheadDone.has(id) && model.has(id) && !model.isSuspended(id) && model.recordAt(id) === at).map(({ id }) => id)
    }

    /** The Flashcards of the Preview all still to come, in order. */
    #allLeft(): string[] {
        return (this.#all ?? []).filter((id) => !this.#allDone.has(id) && this.#model.has(id))
    }

    get previewingAll(): boolean {
        return this.#allLeft().length > 0
    }

    /** Whether the Flashcard is still to be shown: in the queue, a step asked for early, one asked for ahead, a chosen one not yet acted on, or one of the Preview all. */
    #stillDue(id: string): boolean {
        if (this.previewingAll) return this.#allLeft().includes(id)
        if (this.#chosen) return this.#chosenLeft().includes(id)
        return this.#queue.entries.some((entry) => entry.flashcard.id === id) || this.#earlyEntries().some((entry) => entry.flashcard.id === id) || this.#aheadLeft().includes(id)
    }

    /** The id of the Flashcard to show: the one Undo brought back, else the one on screen, else the next of the Preview all, the queue, the early steps, then those asked for ahead. */
    #currentId(): string | null {
        const model = this.#model
        if (this.#pinned !== null && model.has(this.#pinned)) return this.#pinned
        // A Flashcard previewed stays on screen suspended: nothing is saved for it.
        const previewed = this.#chosen !== null || this.previewingAll
        if (this.#shown !== null && model.has(this.#shown) && (previewed || !model.isSuspended(this.#shown)) && this.#stillDue(this.#shown)) return this.#shown
        if (this.previewingAll) return this.#allLeft()[0] ?? null
        if (this.#chosen) return this.#chosenLeft()[0] ?? null
        return this.#queue.entries[0]?.flashcard.id ?? this.#earlyEntries()[0]?.flashcard.id ?? this.#aheadLeft()[0] ?? null
    }

    /**
     * The person acted on the Flashcard on screen: the next one comes. One only previewed in a
     * Preview all is still to be reviewed, early or ahead, when the person asked for that.
     */
    #moveOn(id: string, previewedInAll = false): void {
        this.#pinned = null
        this.#shown = null
        this.#decided.delete(id)
        if (previewedInAll) return
        this.#early.delete(id)
        if (this.#chosen) this.#acted.add(id)
        if (this.#ahead.some((entry) => entry.id === id)) this.#aheadDone.add(id)
    }

    /** Whether a chosen Flashcard is a Preview: decided when first shown, and again only for a new record. */
    #previewOf(id: string): PreviewReason | null {
        const at = this.#model.recordAt(id)
        const held = this.#decided.get(id)
        if (held && held.at === at) return held.preview
        const preview = this.#model.previewReason(id)
        this.#decided.set(id, { preview, at })
        return preview
    }

    /** The Flashcard is one asked for ahead and today's queue does not hold it: its answer is given ahead. */
    #isAhead(id: string): boolean {
        return this.#aheadLeft().includes(id) && !this.#queue.entries.some((entry) => entry.flashcard.id === id)
    }

    get current(): ReviewCard | null {
        const id = this.#currentId()
        this.#shown = id
        const found = id ? this.#model.card(id) : null
        let card = found
        if (found) {
            // The Flashcard an Undo brought back is reviewed, whatever runs around it.
            const pinned = this.#pinned === found.id
            if (this.previewingAll && !pinned) card = { ...found, preview: { kind: 'all' } }
            else if (this.#chosen) card = { ...found, preview: this.#previewOf(found.id) }
            else if (found.due !== null && this.#isAhead(found.id)) card = { ...found, ahead: { due: found.due } }
        }
        // The same Flashcard with the same words and intervals is the same object, so the tab does
        // not draw it again on every tick of the clock.
        if (card && this.#last && JSON.stringify(card) === JSON.stringify(this.#last)) return this.#last
        this.#last = card
        return card
    }

    get remaining(): number {
        const ids = new Set(
            this.previewingAll ? this.#allLeft() : this.#chosen ? this.#chosenLeft() : [...[...this.#queue.entries, ...this.#earlyEntries()].map((entry) => entry.flashcard.id), ...this.#aheadLeft()],
        )
        // The Flashcard on screen counts, even when the queue would not show it now.
        const id = this.#currentId()
        if (id !== null) ids.add(id)
        return ids.size
    }

    get nextAt(): number | null {
        return this.#chosen ? null : this.#queue.counts.nextAt
    }

    get early(): number {
        return this.#chosen ? 0 : this.#queue.waiting.length
    }

    reviewEarly(): void {
        if (this.#closed || this.#chosen) return
        this.#all = null
        this.#early = new Set(this.#queue.waiting.map((entry) => entry.flashcard.id))
        this.#model.touch()
    }

    get ahead(): AheadOffer | null {
        return this.#chosen ? null : this.#model.ahead(this.scope)
    }

    reviewAhead(): void {
        if (this.#closed || this.#chosen) return
        this.#all = null
        this.#ahead = this.#model.aheadSet(this.scope)
        this.#aheadDone.clear()
        this.#model.touch()
    }

    get previewable(): number {
        return this.#model.previewable(this.scope)
    }

    previewAll(): void {
        if (this.#closed || this.#chosen) return
        const order = this.#model.previewOrder(this.scope)
        if (order.length === 0) return
        this.#all = order
        this.#allDone.clear()
        this.#pinned = null
        this.#shown = null
        this.#model.touch()
    }

    stopPreviewAll(): void {
        if (this.#all === null) return
        this.#all = null
        this.#shown = null
        this.#model.touch()
    }

    get previewed(): { shown: number } | null {
        if (this.#all === null || this.previewingAll) return null
        return { shown: this.#allDone.size }
    }

    get lost(): boolean {
        return this.#chosen !== null && this.#acted.size === 0 && this.#chosenLeft().length === 0
    }

    get undoable(): number {
        return this.#undoable
    }

    #session(): HistorySession<FlashcardState> {
        this.#history ??= this.#model.historySession()
        return this.#history
    }

    /** Run a change, telling the person in plain words when it could not be saved. */
    #run(what: string, change: () => void): void {
        try {
            change()
            this.#failure = null
            this.#model.flushHistory()
        } catch (error) {
            console.error(`[flashcards] could not ${what}`, error)
            const problem = this.#model.notes.at(-1)
            this.#failure = `That could not be saved, so nothing changed. ${problem ?? 'Try again in a moment.'}`
        }
        this.#model.touch()
    }

    async answer(rating: Rating): Promise<void> {
        const card = this.current
        // A Preview saves no answer.
        if (!card || this.#closed || card.preview) return
        const now = this.#model.now
        this.#run('save an answer', () => {
            this.#session().review({
                flashcard: card.id,
                device: this.#model.writer,
                at: now,
                day: localDay(now),
                rating,
                id: this.#model.newReviewId(),
                schedule: this.#model.scheduleFor(card.id, rating, now),
                ahead: card.ahead !== null,
            })
            this.#undoable += 1
            this.#moveOn(card.id)
        })
    }

    async undo(): Promise<void> {
        if (!this.#history || this.#closed) return
        let undone: ReturnType<HistorySession<FlashcardState>['undo']>
        try {
            undone = this.#history.undo()
        } catch (error) {
            // Nothing was taken back, and the change is still there to undo: say so, and keep the button.
            console.error('[flashcards] could not undo a change', error)
            this.#failure = `That could not be undone, so nothing changed. ${this.#model.notes.at(-1) ?? 'Try again in a moment.'}`
            this.#model.touch()
            return
        }
        if (!undone) return
        this.#undoable = Math.max(0, this.#undoable - 1)
        // The Flashcard whose change was taken back is shown next, a skipped one too.
        this.#pinned = undone.flashcard
        this.#shown = undone.flashcard
        this.#acted.delete(undone.flashcard)
        this.#aheadDone.delete(undone.flashcard)
        this.#decided.delete(undone.flashcard)
        this.#model.unskip(undone.flashcard)
        this.#failure = undone.outcome === 'superseded' ? this.#supersededWords(undone.flashcard) : null
        this.#model.flushHistory()
        this.#model.touch()
    }

    /** Why an Undo changed nothing: a later change of the Flashcard, made here or in another tab or on another device. */
    #supersededWords(id: string): string {
        return this.#model.writtenHere(id)
            ? 'Nothing was undone, because you changed this Flashcard again after that.'
            : 'You answered this Flashcard in another tab or on another device since, so that answer stays.'
    }

    finishPreview(): void {
        const card = this.current
        if (!card || this.#closed || !card.preview) return
        const inAll = card.preview.kind === 'all'
        if (inAll) this.#allDone.add(card.id)
        this.#moveOn(card.id, inAll)
        this.#model.touch()
    }

    // A Preview saves nothing, so Skip, Suspend and Reset do nothing for one: the tab offers none of them.

    skip(): void {
        const card = this.current
        if (!card || this.#closed || card.preview) return
        this.#moveOn(card.id)
        this.#model.skip(card.id)
    }

    async suspend(): Promise<void> {
        const card = this.current
        if (!card || this.#closed || card.preview) return
        this.#run('suspend a Flashcard', () => {
            this.#session().change({ flashcard: card.id, device: this.#model.writer, at: this.#model.now, next: (current) => ({ state: current?.state ?? newFlashcardState(), suspended: true }) })
            this.#undoable += 1
            this.#moveOn(card.id)
        })
    }

    async reset(): Promise<void> {
        const card = this.current
        if (!card || this.#closed || card.preview) return
        this.#run('reset a Flashcard', () => {
            this.#session().change({ flashcard: card.id, device: this.#model.writer, at: this.#model.now, next: () => ({ state: newFlashcardState(), suspended: false }) })
            this.#undoable += 1
            this.#moveOn(card.id)
        })
    }

    close(): void {
        if (this.#closed) return
        this.#closed = true
        try {
            this.#history?.end()
        } catch (error) {
            console.error('[flashcards] could not settle the session', error)
        }
    }
}
