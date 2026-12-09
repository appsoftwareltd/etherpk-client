/**
 * The [[Review History]] protocol: how one person's devices keep each Flashcard's schedule in
 * [[Personal Records]], online or apart, so that the latest answer wins, as in Anki. Pure: it reads
 * and writes `RecordCollection`s and imports nothing else. The schedule is the scheduler's state
 * `S`, which is stored and handed back unread.
 *
 * Records. The collection `flashcards` holds, under the key `<flashcardId>:<deviceId>`, that
 * device's latest record of one Flashcard: `{ flashcard, device, at, state, suspended? }`. Only that
 * device ever sets the key, so two devices never set one key at the same moment. Other devices may
 * remove it (settling, below).
 *
 * The current record of a Flashcard is the one with the greatest `at` among its keys, and of two
 * with the same `at`, the one whose device id sorts last. Every replica that holds the same records
 * gives the same answer, whatever order they arrived in.
 *
 * A change. A Review, Suspend, Unsuspend or Reset sets the device's own key in one transaction and
 * returns an undo token. Its `at` is the moment of the change, raised to 1 ms past the Flashcard's
 * current record when the device's clock is behind that record: an answer given after seeing
 * another device's answer is always the later one, whatever the two clocks say. A Review also adds
 * an entry to its month's log (review-log.ts), which keeps the moment as the clock gave it.
 *
 * Settling. A change is settled once it can no longer be undone: when the Review session it was
 * made in ends, or straight away for a change made outside a session. Settling removes the records
 * the change replaced: the other devices' records of that Flashcard this device held when it wrote
 * the change, each only while its key still holds it. A remove deletes only the value this replica
 * holds, so a newer record that another device wrote meanwhile survives it, and a key this device
 * has not seen is left alone. A record that arrived after the change is never removed by it, however
 * old its time: after Delete my Review History took the change's own record, a Review given on a
 * device whose clock is behind is older than the change and is still the latest answer
 * (spec/flashcard-review-history, the fault found on 2026-12-09). Until a change is settled the
 * older records stay, which costs at most one record per device for a Flashcard.
 *
 * Deletion. Delete my Review History empties each collection and leaves a mark in the same update
 * (`deleteEveryRecord`). A change written before the mark changed cannot be undone: what its key
 * held before may be a record the deletion removed, and an undo would put it back. Its undo answers
 * `'deleted'` and changes nothing, and the session it belongs to ends.
 *
 * Undo. Undo touches only what its change wrote. When the device's own key still holds the record
 * the change wrote, the key gets back the exact value it held before (or is removed, when it held
 * none). When it does not, a settled newer record from another device has removed it, and the key
 * is left alone. Either way a Review's log entry is removed. Undo is all or nothing: when the log
 * refuses, the key gets the change back. Undo never writes another device's
 * key, so a newer record from another device stays where it is and stays current: an undo never
 * puts an older state over it. Undo answers `'superseded'` when such a newer record is current or
 * the key was removed, and `'restored'` when the key went back and no record newer than the
 * change's has arrived. The changes of a session are undone newest first and settled oldest first;
 * `ReviewSession` keeps that order.
 *
 * Why the older records are removed only when a change is settled. The first design removed them
 * in the change's own transaction and had undo put them back. Putting one back means setting another
 * device's key, and when that device sets the key at the same moment (a Review, or an undo of its
 * own), the Y.Map keeps one of the two values by client id, not by time: an undone Review comes
 * back, or a newer Review is lost. Removing them and putting nothing back loses a Flashcard's only
 * record when the change is undone. The model in spec/flashcard-review-history finds both
 * (broken/RemoveOnWrite.cfg, broken/RemoveBeforeSettled.cfg). With removal at settling, TLC finds
 * no order of Reviews, undos, settling and deliveries that breaks the rules, on two devices with
 * up to four changes.
 */
import type { Rating } from '../scheduler/fsrs'
import { isRecordKeyText, type RecordCollection } from './record-collection'
import { appendReview, removeReview, reviewLogCollectionName, type ReviewLogEntry } from './review-log'

export type { RecordCollection } from './record-collection'

/** The name of the collection that holds the records. */
export const FLASHCARD_RECORDS = 'flashcards'

/** One device's latest record of one Flashcard: its schedule after the Review or change that wrote it. */
export interface FlashcardRecord<S> {
    flashcard: string
    device: string
    /** The moment of the change, in ms since the epoch, raised past the record it replaced (see the top of this file). */
    at: number
    state: S
    suspended?: true
}

/** A device id is a key's last part, so it holds no ":". A Flashcard id may. */
const DEVICE_ID = /^[A-Za-z0-9._-]+$/

/** The key of `device`'s record of `flashcard`. */
export function flashcardRecordKey(flashcard: string, device: string): string {
    if (!isRecordKeyText(flashcard)) throw new RangeError(`A Flashcard id may hold only letters, digits, ".", "_", ":" and "-", not "${flashcard}".`)
    if (!DEVICE_ID.test(device)) throw new RangeError(`A device id may hold only letters, digits, ".", "_" and "-", not "${device}".`)
    return `${flashcard}:${device}`
}

/**
 * The record under `key`, or undefined when there is none or the value is not a record of the
 * Flashcard and device the key names. Such a value is a later version's or a fault's: it is left
 * where it is, and neither counts as a record nor is removed, so that one unreadable value cannot
 * stop a person reviewing.
 */
function readRecord<S>(records: RecordCollection, key: string): FlashcardRecord<S> | undefined {
    const value = records.get(key)
    if (typeof value !== 'object' || value === null) return undefined
    const record = value as Record<string, unknown>
    const valid =
        typeof record.flashcard === 'string' &&
        typeof record.device === 'string' &&
        typeof record.at === 'number' &&
        Number.isFinite(record.at) &&
        record.state !== undefined &&
        (record.suspended === undefined || record.suspended === true) &&
        key === `${record.flashcard}:${record.device}`
    return valid ? (value as FlashcardRecord<S>) : undefined
}

/** Whether `a` is newer than `b`: a greater `at`, or the same `at` and a device id that sorts after. */
export function isNewerRecord(a: FlashcardRecord<unknown>, b: FlashcardRecord<unknown>): boolean {
    return a.at > b.at || (a.at === b.at && a.device > b.device)
}

/** Every record of `flashcard` this replica holds, one for each device that has a key. */
function recordsOf<S>(records: RecordCollection, flashcard: string): FlashcardRecord<S>[] {
    const prefix = `${flashcard}:`
    const found: FlashcardRecord<S>[] = []
    for (const key of records.keys()) {
        // A key of this Flashcard is the prefix and a device id, which holds no ":".
        if (!key.startsWith(prefix) || key.includes(':', prefix.length)) continue
        const record = readRecord<S>(records, key)
        if (record) found.push(record)
    }
    return found
}

function newest<S>(found: readonly FlashcardRecord<S>[]): FlashcardRecord<S> | undefined {
    let current: FlashcardRecord<S> | undefined
    for (const record of found) if (current === undefined || isNewerRecord(record, current)) current = record
    return current
}

/** The current record of `flashcard`, or undefined when it has none. Reads every key: for many Flashcards, use `currentRecords`. */
export function currentRecord<S>(records: RecordCollection, flashcard: string): FlashcardRecord<S> | undefined {
    return newest(recordsOf<S>(records, flashcard))
}

/** The current record of every Flashcard that has one, by Flashcard id, in one pass over the keys. */
export function currentRecords<S>(records: RecordCollection): Map<string, FlashcardRecord<S>> {
    const current = new Map<string, FlashcardRecord<S>>()
    for (const key of records.keys()) {
        const record = readRecord<S>(records, key)
        if (!record) continue
        const held = current.get(record.flashcard)
        if (held === undefined || isNewerRecord(record, held)) current.set(record.flashcard, record)
    }
    return current
}

/** A change to one Flashcard's record: a Review, Suspend, Unsuspend or Reset. */
export interface RecordChange<S> {
    flashcard: string
    /** This device: the change is written under its key. */
    device: string
    /** The moment of the change, in ms since the epoch (`Date.now()`). */
    at: number
    /**
     * The schedule and suspension after the change, from the Flashcard's current record (undefined
     * when it has none). Called once, as the change is written, so it works from the newest record
     * this device holds, which may have arrived from another device since the Flashcard was shown.
     */
    next: (current: FlashcardRecord<S> | undefined) => { state: S; suspended: boolean }
}

/** What `undo` needs to take a change back, and `settle` to remove the records it replaced. */
export interface UndoToken<S> {
    readonly records: RecordCollection
    /** The device's own key, which the change set. */
    readonly key: string
    /** The exact value the key held before the change: undefined when it held none. */
    readonly before: unknown
    /** The record the change wrote. */
    readonly written: FlashcardRecord<S>
    /** A Review's log entry, which its undo removes. */
    readonly review?: { readonly log: RecordCollection; readonly id: string }
    /**
     * The other devices' records of the Flashcard the device held when the change was written: the
     * records the change replaced, and the only ones its settling removes, each while its key still
     * holds it. A record that arrives later, or a key set again since, is left alone.
     */
    readonly replaced: readonly { readonly key: string; readonly at: number; readonly device: string }[]
    /** The mark of the last deletion of the Review History the device had heard of when the change was written. */
    readonly deletion: string
}

export interface RecordWrite<S> {
    record: FlashcardRecord<S>
    /** The Flashcard's current record before the change, from any device. */
    previous: FlashcardRecord<S> | undefined
    token: UndoToken<S>
}

/**
 * Tokens already undone or settled. Undoing a settled change could take back the record that
 * settling removed older ones for, and settling an undone change would remove records that are
 * current again, so each token is used once.
 */
const finished = new WeakMap<UndoToken<unknown>, 'undone' | 'settled'>()

function write<S>(records: RecordCollection, change: RecordChange<S>, review?: UndoToken<S>['review']): RecordWrite<S> {
    const key = flashcardRecordKey(change.flashcard, change.device)
    if (!Number.isFinite(change.at)) throw new RangeError(`A change's time must be a number of milliseconds, not ${change.at}.`)
    let result: RecordWrite<S> | undefined
    records.transact(() => {
        const previous = currentRecord<S>(records, change.flashcard)
        const { state, suspended } = change.next(previous)
        if (state === undefined) throw new TypeError(`The change to Flashcard ${change.flashcard} gave no schedule.`)
        const record: FlashcardRecord<S> = {
            flashcard: change.flashcard,
            device: change.device,
            // The current record is the one with the greatest `at`, so this is above every record held.
            at: previous === undefined ? change.at : Math.max(change.at, previous.at + 1),
            state,
            ...(suspended ? { suspended: true as const } : {}),
        }
        const before = records.get(key)
        const replaced = recordsOf<S>(records, change.flashcard)
            .filter((held) => held.device !== change.device)
            .map((held) => ({ key: flashcardRecordKey(held.flashcard, held.device), at: held.at, device: held.device }))
        records.set(key, record)
        result = { record, previous, token: { records, key, before, written: record, replaced, deletion: deletionMark(records), ...(review ? { review } : {}) } }
    })
    if (result === undefined) throw new Error('The records collection did not run the change.')
    return result
}

/**
 * Writes a change to the device's own key and returns its undo token. The change stays undoable
 * until `settle` is called with the token; a change made outside a Review session is settled at once.
 */
export function writeRecord<S>(records: RecordCollection, change: RecordChange<S>): RecordWrite<S> {
    return write(records, change)
}

/**
 * Whether an undo put the Flashcard back as it was, or left a newer record from another device
 * current, or changed nothing because the Review History was deleted since the change.
 */
export type UndoOutcome = 'restored' | 'superseded' | 'deleted'

/** The mark the last deletion left in `records`, as text to compare; 'none' when none has. */
function deletionMark(records: RecordCollection): string {
    return JSON.stringify(records.get(HISTORY_DELETED) ?? 'none')
}

/**
 * Takes a change back (see "Undo" at the top of this file). Undo a session's changes newest first.
 * All or nothing: when a write is refused, the records are as they were and the token can be used
 * again, so a failed Undo can be tried again.
 */
export function undo<S>(token: UndoToken<S>): UndoOutcome {
    const used = finished.get(token)
    if (used) throw new Error(`This change to Flashcard ${token.written.flashcard} was already ${used}, and cannot be undone.`)
    const { records, key, before, written } = token
    // The Review History was deleted since the change: what the key held before may be a record the
    // deletion removed, and putting it back would bring a deleted record back. The change stands,
    // settled, as every change of a session the deletion ended does.
    if (deletionMark(records) !== token.deletion) {
        settle(token)
        return 'deleted'
    }
    let outcome: UndoOutcome = 'superseded'
    let restored = false
    records.transact(() => {
        const held = readRecord<S>(records, key)
        // A device's records of one Flashcard have rising `at`s, so the `at` names the change.
        if (held === undefined || held.at !== written.at || held.device !== written.device) return
        if (before === undefined) records.remove(key)
        else records.set(key, before)
        restored = true
        const current = currentRecord(records, written.flashcard)
        if (current === undefined || !isNewerRecord(current, written)) outcome = 'restored'
    })
    if (token.review) {
        try {
            removeReview(token.review.log, token.review.id)
        } catch (error) {
            // Put the change back, so the schedule and the log still agree, and report the failure.
            if (restored) records.transact(() => records.set(key, written))
            throw error
        }
    }
    finished.set(token, 'undone')
    return outcome
}

/**
 * Marks a change as no longer undoable, and removes the other devices' records of its Flashcard
 * that this device holds and that are older than the change's record (see "Settling" at the top).
 * Settle a session's changes oldest first. Settling a change twice does nothing more.
 */
export function settle<S>(token: UndoToken<S>): void {
    const used = finished.get(token)
    if (used === 'settled') return
    if (used === 'undone') throw new Error(`This change to Flashcard ${token.written.flashcard} was undone, and cannot be settled.`)
    finished.set(token, 'settled')
    const { records } = token
    records.transact(() => {
        for (const { key, at, device } of token.replaced) {
            const held = readRecord(records, key)
            if (held !== undefined && held.at === at && held.device === device) records.remove(key)
        }
    })
}

/** The collections a Review writes. */
export interface HistoryCollections {
    records: RecordCollection
    /** The log collection with this name (`reviews-YYYY-MM`), opened or made. */
    log: (name: string) => RecordCollection
}

/** One answer to one Flashcard. */
export interface ReviewInput<S> {
    flashcard: string
    device: string
    /** The moment of the answer, in ms since the epoch (`Date.now()`). */
    at: number
    /** The local day of the answer, as the scheduler counts days. */
    day: number
    rating: Rating
    /** A new random id for the Review: its log entry's key. */
    id: string
    /** The schedule after the answer, from the schedule it was given on (null for a Flashcard never reviewed). */
    schedule: (before: S | null) => S
    /** The Flashcard is reviewed ahead of the day it is due: the day's limits leave it alone. */
    ahead?: boolean
}

export interface ReviewWrite<S> extends RecordWrite<S> {
    entry: ReviewLogEntry<S>
}

/**
 * Records a Review: the device's record of the Flashcard and the entry in its month's log, in one
 * call. The schedule is worked out from the Flashcard's newest record as it is written. A Review
 * leaves the Flashcard suspended or not, as it was.
 */
export function recordReview<S>(collections: HistoryCollections, review: ReviewInput<S>): ReviewWrite<S> {
    const log = collections.log(reviewLogCollectionName(review.at))
    // Refuse a reused id before the record is written, so a refusal leaves nothing half done.
    if (!isRecordKeyText(review.id)) throw new RangeError(`A Review id may hold only letters, digits, ".", "_", ":" and "-", not "${review.id}".`)
    if (log.get(review.id) !== undefined) throw new Error(`The Review log already holds a Review with the id ${review.id}.`)
    let before: S | null = null
    const written = write<S>(
        collections.records,
        {
            flashcard: review.flashcard,
            device: review.device,
            at: review.at,
            next: (current) => {
                before = current?.state ?? null
                return { state: review.schedule(before), suspended: current?.suspended === true }
            },
        },
        { log, id: review.id },
    )
    const entry: ReviewLogEntry<S> = {
        flashcard: review.flashcard,
        device: review.device,
        at: review.at,
        rating: review.rating,
        day: review.day,
        before,
        after: written.record.state,
        ...(review.ahead === true ? { ahead: true as const } : {}),
    }
    try {
        appendReview(log, review.id, entry)
    } catch (error) {
        // A Review is its schedule and its log entry together: without the entry, take the schedule
        // back, so a refused log leaves nothing half done and the person's words ("nothing changed") hold.
        const { key, before: held } = written.token
        collections.records.transact(() => {
            if (held === undefined) collections.records.remove(key)
            else collections.records.set(key, held)
        })
        throw error
    }
    return { ...written, entry }
}

/**
 * The key under which Delete my Review History leaves its mark in a collection it empties. The mark
 * changes with each deletion, and rides in the same update as the removals, so a device that hears
 * of the removals hears of the deletion with them.
 */
export const HISTORY_DELETED = 'history-deleted'

/** The mark one deletion leaves: a new random id, and its moment. */
export interface DeletionMark {
    id: string
    at: number
}

/**
 * Delete my Review History for one collection: removes every record and leaves the deletion's mark,
 * in one transaction. As with any remove, a record another device writes meanwhile survives it.
 */
export function deleteEveryRecord(records: RecordCollection, mark: DeletionMark): void {
    records.transact(() => {
        for (const key of records.keys()) if (key !== HISTORY_DELETED) records.remove(key)
        records.set(HISTORY_DELETED, mark)
    })
}

/**
 * The changes of one Review session on one device, which U undoes newest first. Ending the session
 * settles every change left, oldest first. A session that never ends (a tab closed by a crash)
 * leaves its changes unsettled, which is safe: the older records stay until a later change of the
 * Flashcard on any device is settled.
 */
export class ReviewSession<S> {
    private readonly collections: HistoryCollections
    private readonly undoable: UndoToken<S>[] = []

    constructor(collections: HistoryCollections) {
        this.collections = collections
    }

    /** Records a Review (`recordReview`), undoable until the session ends. */
    review(review: ReviewInput<S>): ReviewWrite<S> {
        const written = recordReview(this.collections, review)
        this.undoable.push(written.token)
        return written
    }

    /** Writes a Suspend, Unsuspend or Reset made during the session (`writeRecord`), undoable until it ends. */
    change(change: RecordChange<S>): RecordWrite<S> {
        const written = writeRecord(this.collections.records, change)
        this.undoable.push(written.token)
        return written
    }

    get canUndo(): boolean {
        return this.undoable.length > 0
    }

    /** Undoes the newest change left, and says which Flashcard it was and how the undo went. Undefined when none is left. */
    undo(): { flashcard: string; outcome: UndoOutcome } | undefined {
        const token = this.undoable.at(-1)
        if (token === undefined) return undefined
        // Taken off the stack only once undone, so an Undo that could not be saved can be tried again.
        const outcome = undo(token)
        this.undoable.pop()
        // A deletion of the Review History ends the session: none of its changes can be undone now.
        if (outcome === 'deleted') this.end()
        return { flashcard: token.written.flashcard, outcome }
    }

    /** Settles every change left, oldest first, so none can be undone any more. */
    end(): void {
        for (const token of this.undoable.splice(0)) settle(token)
    }
}
