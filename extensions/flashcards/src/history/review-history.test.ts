import { describe, expect, it } from 'vitest'

import {
    currentRecord,
    currentRecords,
    deleteEveryRecord,
    flashcardRecordKey,
    HISTORY_DELETED,
    isNewerRecord,
    recordReview,
    ReviewSession,
    settle,
    undo,
    writeRecord,
    type FlashcardRecord,
    type HistoryCollections,
    type RecordChange,
} from './review-history'
import type { RecordCollection } from './record-collection'
import { reviewLogCollectionName } from './review-log'
import { ReplicaGroup, type ReplicaMap } from './testing/replica-map'

/** A schedule as a test sees it: a word naming the change that made it. */
type Schedule = string

const LAPTOP = 0
const PHONE = 1
const DEVICES = ['laptop', 'phone'] as const

function record(flashcard: string, device: string, at: number, state: Schedule = `${device} at ${at}`): FlashcardRecord<Schedule> {
    return { flashcard, device, at, state }
}

/** A change that sets the schedule to `state` and keeps the suspension. */
function change(flashcard: string, device: string, at: number, state: Schedule): RecordChange<Schedule> {
    return { flashcard, device, at, next: (current) => ({ state, suspended: current?.suspended === true }) }
}

/** The person's two devices, each with its replica of the records and of every log month. */
function twoDevices() {
    const records = new ReplicaGroup([1, 2])
    const logs = new Map<string, ReplicaGroup>()
    const logGroup = (name: string) => {
        let group = logs.get(name)
        if (!group) logs.set(name, (group = new ReplicaGroup([1, 2])))
        return group
    }
    const collections = (device: number): HistoryCollections => ({ records: records.replicas[device], log: (name) => logGroup(name).replicas[device] })
    const syncAll = () => {
        records.deliverAll()
        for (const group of logs.values()) group.deliverAll()
    }
    return { records, logGroup, collections, syncAll }
}

function snapshot(map: RecordCollection): Record<string, unknown> {
    return Object.fromEntries(map.keys().map((key) => [key, map.get(key)]))
}

describe('flashcardRecordKey', () => {
    it('joins the Flashcard and the device with ":"', () => {
        expect(flashcardRecordKey('garden', 'laptop')).toBe('garden:laptop')
        expect(flashcardRecordKey('notes:garden', 'laptop')).toBe('notes:garden:laptop')
    })

    it('refuses a device id with ":" and an id with characters a key cannot hold', () => {
        expect(() => flashcardRecordKey('garden', 'lap:top')).toThrow(RangeError)
        expect(() => flashcardRecordKey('garden beans', 'laptop')).toThrow(RangeError)
    })
})

describe('the current record', () => {
    it('is the one with the greatest time, and of two at one time the one whose device sorts last', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:laptop', record('garden', 'laptop', 5))
        map.set('garden:phone', record('garden', 'phone', 7))
        expect(currentRecord(map, 'garden')).toEqual(record('garden', 'phone', 7))
        map.set('garden:tablet', record('garden', 'tablet', 7))
        expect(currentRecord(map, 'garden')).toEqual(record('garden', 'tablet', 7))
        expect(isNewerRecord(record('garden', 'tablet', 7), record('garden', 'phone', 7))).toBe(true)
    })

    it('is undefined for a Flashcard with no record', () => {
        expect(currentRecord(new ReplicaGroup([1]).replicas[0], 'garden')).toBeUndefined()
    })

    it('reads only the Flashcard’s own keys, though another Flashcard’s id starts with its id and ":"', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:laptop', record('garden', 'laptop', 5))
        map.set('garden:beans:laptop', record('garden:beans', 'laptop', 9))
        expect(currentRecord(map, 'garden')).toEqual(record('garden', 'laptop', 5))
        expect(currentRecord(map, 'garden:beans')).toEqual(record('garden:beans', 'laptop', 9))
    })

    it('leaves out a value that is not a record of the Flashcard and device its key names', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:laptop', record('garden', 'laptop', 5))
        map.set('garden:phone', { ...record('garden', 'laptop', 9) })
        map.set('garden:tablet', { flashcard: 'garden', device: 'tablet', at: 'soon', state: 'x' })
        expect(currentRecord(map, 'garden')).toEqual(record('garden', 'laptop', 5))
        expect(currentRecords(map)).toEqual(new Map([['garden', record('garden', 'laptop', 5)]]))
    })

    it('is the same from currentRecords as from currentRecord, for every Flashcard', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:laptop', record('garden', 'laptop', 5))
        map.set('garden:phone', record('garden', 'phone', 3))
        map.set('kitchen:phone', record('kitchen', 'phone', 4))
        const all = currentRecords<Schedule>(map)
        expect(all.get('garden')).toEqual(currentRecord(map, 'garden'))
        expect(all.get('kitchen')).toEqual(currentRecord(map, 'kitchen'))
        expect(all.size).toBe(2)
    })
})

describe('writeRecord', () => {
    it('sets the device’s own key and leaves the other devices’ keys', () => {
        const { records } = twoDevices()
        const [laptop, phone] = records.replicas
        writeRecord(phone, change('garden', 'phone', 100, 'first'))
        records.deliverAll()
        const { record: written, previous } = writeRecord(laptop, change('garden', 'laptop', 200, 'second'))
        expect(previous).toEqual(record('garden', 'phone', 100, 'first'))
        expect(written).toEqual(record('garden', 'laptop', 200, 'second'))
        expect(laptop.get('garden:phone')).toEqual(record('garden', 'phone', 100, 'first'))
        expect(currentRecord(laptop, 'garden')).toEqual(written)
    })

    it('raises the time past the current record when the device’s clock is behind it', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:phone', record('garden', 'phone', 500))
        const { record: written } = writeRecord(map, change('garden', 'laptop', 200, 'later answer'))
        expect(written.at).toBe(501)
        expect(currentRecord(map, 'garden')).toEqual(written)
    })

    it('hands `next` the current record, and stores a suspension only when there is one', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        const seen: (FlashcardRecord<Schedule> | undefined)[] = []
        writeRecord<Schedule>(map, { flashcard: 'garden', device: 'laptop', at: 100, next: (current) => (seen.push(current), { state: 'new', suspended: false }) })
        expect(map.get('garden:laptop')).toEqual(record('garden', 'laptop', 100, 'new'))
        writeRecord<Schedule>(map, { flashcard: 'garden', device: 'laptop', at: 200, next: (current) => (seen.push(current), { state: current!.state, suspended: true }) })
        expect(map.get('garden:laptop')).toEqual({ ...record('garden', 'laptop', 200, 'new'), suspended: true })
        expect(seen).toEqual([undefined, record('garden', 'laptop', 100, 'new')])
    })

    it('writes nothing when `next` throws, or gives no schedule', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        expect(() => writeRecord<Schedule>(map, { flashcard: 'garden', device: 'laptop', at: 1, next: () => { throw new Error('no schedule') } })).toThrow('no schedule')
        expect(() => writeRecord<Schedule>(map, { flashcard: 'garden', device: 'laptop', at: 1, next: () => ({ state: undefined as never, suspended: false }) })).toThrow(TypeError)
        expect(map.keys()).toEqual([])
    })

    it('refuses a time that is not a number', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        expect(() => writeRecord(map, change('garden', 'laptop', Number.NaN, 'x'))).toThrow(RangeError)
    })
})

describe('undo', () => {
    it('gives the device’s own key back the exact value it held', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        writeRecord(map, change('garden', 'laptop', 100, 'first'))
        const before = snapshot(map)
        const { token } = writeRecord(map, change('garden', 'laptop', 200, 'second'))
        expect(undo(token)).toBe('restored')
        expect(snapshot(map)).toEqual(before)
    })

    it('removes the key when it held nothing before', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        const { token } = writeRecord(map, change('garden', 'laptop', 100, 'first'))
        expect(undo(token)).toBe('restored')
        expect(map.keys()).toEqual([])
    })

    it('leaves a newer record from another device current, and says so', () => {
        const { records } = twoDevices()
        const [laptop, phone] = records.replicas
        const { token } = writeRecord(laptop, change('garden', 'laptop', 100, 'laptop answer'))
        writeRecord(phone, change('garden', 'phone', 300, 'phone answer'))
        records.deliverAll()
        expect(undo(token)).toBe('superseded')
        records.deliverAll()
        expect(currentRecord(laptop, 'garden')).toEqual(record('garden', 'phone', 300, 'phone answer'))
        expect(currentRecord(phone, 'garden')).toEqual(record('garden', 'phone', 300, 'phone answer'))
        expect(laptop.get('garden:laptop')).toBeUndefined()
    })

    it('leaves the key alone when a settled newer record from another device removed it', () => {
        const { records } = twoDevices()
        const [laptop, phone] = records.replicas
        writeRecord(laptop, change('garden', 'laptop', 50, 'oldest'))
        const { token } = writeRecord(laptop, change('garden', 'laptop', 100, 'laptop answer'))
        records.deliverAll()
        settle(writeRecord(phone, change('garden', 'phone', 300, 'phone answer')).token)
        records.deliverAll()
        expect(laptop.get('garden:laptop')).toBeUndefined()
        expect(undo(token)).toBe('superseded')
        // Putting 'oldest' back would leave a record nothing will ever read.
        expect(laptop.keys()).toEqual(['garden:phone'])
    })

    it('can be used once, and never after settling', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        const first = writeRecord(map, change('garden', 'laptop', 100, 'first')).token
        undo(first)
        expect(() => undo(first)).toThrow(/already undone/)
        const second = writeRecord(map, change('garden', 'laptop', 200, 'second')).token
        settle(second)
        expect(() => undo(second)).toThrow(/already settled/)
    })
})

describe('settle', () => {
    it('removes the other devices’ older records this device holds, and no newer one', () => {
        const records = new ReplicaGroup([1, 2, 3])
        const [laptop, phone, tablet] = records.replicas
        writeRecord(phone, change('garden', 'phone', 100, 'phone answer'))
        records.deliverAll()
        const { token } = writeRecord(laptop, change('garden', 'laptop', 200, 'laptop answer'))
        // The tablet answers later, and its record reaches the laptop before the session ends.
        writeRecord(tablet, change('garden', 'tablet', 900, 'tablet answer'))
        records.deliverAll()
        settle(token)
        records.deliverAll()
        expect(phone.keys().sort()).toEqual(['garden:laptop', 'garden:tablet'])
        expect(currentRecord(phone, 'garden')).toEqual(record('garden', 'tablet', 900, 'tablet answer'))
    })

    it('leaves a newer record the other device wrote meanwhile', () => {
        const { records } = twoDevices()
        const [laptop, phone] = records.replicas
        writeRecord(phone, change('garden', 'phone', 100, 'phone first'))
        records.deliverAll()
        const { token } = writeRecord(laptop, change('garden', 'laptop', 200, 'laptop answer'))
        writeRecord(phone, change('garden', 'phone', 300, 'phone again'))
        settle(token) // the laptop holds the phone's first record, and removes it
        records.deliverAll()
        expect(currentRecord(laptop, 'garden')).toEqual(record('garden', 'phone', 300, 'phone again'))
        expect(currentRecord(phone, 'garden')).toEqual(record('garden', 'phone', 300, 'phone again'))
    })

    it('refuses an undone change, and does nothing more the second time', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        const { token } = writeRecord(map, change('garden', 'laptop', 100, 'first'))
        settle(token)
        settle(token)
        const undone = writeRecord(map, change('garden', 'laptop', 200, 'second')).token
        undo(undone)
        expect(() => settle(undone)).toThrow(/was undone/)
    })
})

describe('recordReview', () => {
    it('writes the record and the entry in the month’s log, from the schedule before it', () => {
        const { collections, logGroup } = twoDevices()
        const at = Date.UTC(2026, 11, 4, 12)
        const first = recordReview<Schedule>(collections(LAPTOP), { flashcard: 'garden', device: 'laptop', at, day: 20_000, rating: 3, id: 'review-1', schedule: (before) => `after ${before ?? 'nothing'}` })
        const second = recordReview<Schedule>(collections(LAPTOP), { flashcard: 'garden', device: 'laptop', at: at + 60_000, day: 20_000, rating: 1, id: 'review-2', schedule: (before) => `after ${before}` })
        const log = logGroup(reviewLogCollectionName(at)).replicas[LAPTOP]
        expect(first.entry).toEqual({ flashcard: 'garden', device: 'laptop', at, rating: 3, day: 20_000, before: null, after: 'after nothing' })
        expect(second.entry.before).toBe('after nothing')
        expect(log.get('review-2')).toEqual(second.entry)
        expect(currentRecord(collections(LAPTOP).records, 'garden')?.state).toBe('after after nothing')
    })

    it('keeps a suspension the Flashcard has', () => {
        const { collections } = twoDevices()
        writeRecord<Schedule>(collections(PHONE).records, { flashcard: 'garden', device: 'phone', at: 100, next: () => ({ state: 'learnt', suspended: true }) })
        const { record: written } = recordReview<Schedule>({ ...collections(PHONE) }, { flashcard: 'garden', device: 'phone', at: 200, day: 1, rating: 3, id: 'review-1', schedule: () => 'again' })
        expect(written.suspended).toBe(true)
    })

    it('refuses an id the month’s log holds before writing anything', () => {
        const { collections } = twoDevices()
        const review = { flashcard: 'garden', device: 'laptop', at: 100, day: 1, rating: 3 as const, id: 'review-1', schedule: () => 'learnt' }
        recordReview<Schedule>(collections(LAPTOP), review)
        const records = snapshot(collections(LAPTOP).records as ReplicaMap)
        expect(() => recordReview<Schedule>(collections(LAPTOP), { ...review, at: 200, schedule: () => 'other' })).toThrow(/already holds/)
        expect(snapshot(collections(LAPTOP).records as ReplicaMap)).toEqual(records)
    })

    it('is taken back by undo, log entry and all', () => {
        const { collections, logGroup } = twoDevices()
        const { token } = recordReview<Schedule>(collections(LAPTOP), { flashcard: 'garden', device: 'laptop', at: 100, day: 1, rating: 3, id: 'review-1', schedule: () => 'learnt' })
        expect(undo(token)).toBe('restored')
        expect(logGroup(reviewLogCollectionName(100)).replicas[LAPTOP].keys()).toEqual([])
        expect((collections(LAPTOP).records as ReplicaMap).keys()).toEqual([])
    })
})

describe('deleteEveryRecord', () => {
    it('removes every record and leaves the mark of the deletion, in one update', () => {
        const map = new ReplicaGroup([1]).replicas[0]
        map.set('garden:laptop', record('garden', 'laptop', 1))
        map.set('kitchen:phone', record('kitchen', 'phone', 2))
        const sent = map.sent.length
        deleteEveryRecord(map, { id: 'deletion-1', at: 5 })
        expect(map.keys()).toEqual([HISTORY_DELETED])
        expect(map.get(HISTORY_DELETED)).toEqual({ id: 'deletion-1', at: 5 })
        expect(map.sent.length).toBe(sent + 1)
        expect(currentRecords(map).size).toBe(0)
    })
})

/**
 * The person deletes their Review History on one device while another has a Review open. Delete All
 * removes only what its device holds, so a change made meanwhile on the other device survives it
 * (spec/flashcard-review-history, Sweeps.cfg). Found by the model on 2026-12-09.
 */
describe('after the Review History was deleted on another device', () => {
    it('settling a change the deletion took leaves a Review given since on a device whose clock is behind', () => {
        // bugs/SettleAfterSweep.cfg: settling removed every other record older than its own, though its own was gone.
        const { records } = twoDevices()
        const [laptop, phone] = records.replicas
        const { token } = writeRecord(laptop, change('garden', 'laptop', 300, 'laptop answer'))
        records.deliverAll()
        deleteEveryRecord(phone, { id: 'deletion-1', at: 50 })
        // The phone holds no record now, and its clock is behind the laptop's.
        writeRecord(phone, change('garden', 'phone', 100, 'phone answer'))
        records.deliverAll()
        settle(token)
        records.deliverAll()
        expect(currentRecord(laptop, 'garden')).toEqual(record('garden', 'phone', 100, 'phone answer'))
        expect(currentRecord(phone, 'garden')).toEqual(record('garden', 'phone', 100, 'phone answer'))
    })

    it('settling leaves a Review a third device gave after hearing of the deletion, though the deletion has not reached this one', () => {
        // Checking that the device's own key still holds its record is not enough: here it does.
        const records = new ReplicaGroup([1, 2, 3])
        const [laptop, phone, tablet] = records.replicas
        const { token } = writeRecord(laptop, change('garden', 'laptop', 300, 'laptop answer'))
        records.deliver(0, 1, 0)
        records.deliver(0, 2, 0)
        deleteEveryRecord(phone, { id: 'deletion-1', at: 50 })
        records.deliver(1, 2, 0)
        writeRecord(tablet, change('garden', 'tablet', 100, 'tablet answer'))
        // The tablet's Review reaches the laptop before the phone's deletion does.
        records.deliver(2, 0, 0)
        settle(token)
        records.deliverAll()
        for (const map of [laptop, phone, tablet]) expect(currentRecord(map, 'garden')).toEqual(record('garden', 'tablet', 100, 'tablet answer'))
    })

    it('an Undo puts back no record the deletion removed, and says why it changed nothing', () => {
        // bugs/UndoBringsBackSwept.cfg: Undo of the second answer put the first back after the deletion took it.
        const { collections, records, syncAll } = twoDevices()
        const session = new ReviewSession<Schedule>(collections(LAPTOP))
        const review = (at: number, id: string) => session.review({ flashcard: 'garden', device: 'laptop', at, day: 1, rating: 3, id, schedule: () => `laptop at ${at}` })
        review(100, 'review-1')
        syncAll()
        review(200, 'review-2')
        // The phone deletes, having seen only the first answer, and the laptop hears of it.
        deleteEveryRecord(records.replicas[PHONE], { id: 'deletion-1', at: 150 })
        records.deliver(PHONE, LAPTOP, 0)
        expect(session.undo()).toEqual({ flashcard: 'garden', outcome: 'deleted' })
        // Nothing of the session can be undone after it: the deletion ended it.
        expect(session.canUndo).toBe(false)
        syncAll()
        // The second answer, which the deletion never saw, stands; the first stays deleted.
        expect(currentRecord(records.replicas[LAPTOP], 'garden')).toEqual(record('garden', 'laptop', 200, 'laptop at 200'))
        expect(currentRecord(records.replicas[PHONE], 'garden')).toEqual(record('garden', 'laptop', 200, 'laptop at 200'))
    })
})

describe('ReviewSession', () => {
    it('undoes newest first, and ending it settles what is left so none can be undone', () => {
        const { collections, records, syncAll } = twoDevices()
        writeRecord(collections(PHONE).records, change('garden', 'phone', 10, 'phone answer'))
        writeRecord(collections(PHONE).records, change('kitchen', 'phone', 10, 'phone answer'))
        syncAll()
        const session = new ReviewSession<Schedule>(collections(LAPTOP))
        const review = (flashcard: string, at: number, id: string) =>
            session.review({ flashcard, device: DEVICES[LAPTOP], at, day: 1, rating: 3, id, schedule: (before) => `${before} then laptop` })
        review('garden', 100, 'r1')
        review('kitchen', 200, 'r2')
        expect(session.undo()).toEqual({ flashcard: 'kitchen', outcome: 'restored' })
        expect(session.canUndo).toBe(true)
        session.end()
        expect(session.canUndo).toBe(false)
        expect(session.undo()).toBeUndefined()
        syncAll()
        // The settled Review removed the phone's older record of its Flashcard; the undone one did not.
        expect(records.replicas[PHONE].keys().sort()).toEqual(['garden:laptop', 'kitchen:phone'])
    })
})

/** A collection that refuses every write while `refusing` is set, as Personal Records does when it cannot keep records. */
function refusable<T extends RecordCollection>(map: T) {
    const control = { refusing: false }
    const refuse = () => {
        if (control.refusing) throw new Error('Records cannot be kept here.')
    }
    const collection = new Proxy(map, {
        get(target, property, receiver) {
            if (property === 'set' || property === 'remove' || property === 'transact') {
                const original = Reflect.get(target, property, receiver) as (...args: unknown[]) => unknown
                return (...args: unknown[]) => {
                    refuse()
                    return original.apply(target, args)
                }
            }
            return Reflect.get(target, property, receiver)
        },
    })
    return { collection, control }
}

describe('a refused write', () => {
    it('leaves no Review half saved: without its log entry, the schedule is taken back', () => {
        const { collections } = twoDevices()
        const laptop = collections(LAPTOP)
        const log = refusable(laptop.log(reviewLogCollectionName(1_000)))
        log.control.refusing = true
        const before = snapshot(laptop.records)
        expect(() => recordReview({ records: laptop.records, log: () => log.collection }, { flashcard: 'garden', device: 'laptop', at: 1_000, day: 0, rating: 3, id: 'review-1', schedule: () => 'good' })).toThrow(/cannot be kept/)
        expect(snapshot(laptop.records)).toEqual(before)
    })

    it('leaves an Undo that could not be saved on the stack, to try again, with nothing changed', () => {
        const { collections } = twoDevices()
        const laptop = collections(LAPTOP)
        const records = refusable(laptop.records)
        const session = new ReviewSession<Schedule>({ records: records.collection, log: laptop.log })
        session.review({ flashcard: 'garden', device: 'laptop', at: 1_000, day: 0, rating: 3, id: 'review-1', schedule: () => 'good' })
        const held = snapshot(laptop.records)
        records.control.refusing = true
        expect(() => session.undo()).toThrow(/cannot be kept/)
        expect(snapshot(laptop.records)).toEqual(held)
        expect(session.canUndo).toBe(true)
        records.control.refusing = false
        expect(session.undo()).toEqual({ flashcard: 'garden', outcome: 'restored' })
        expect(currentRecord(laptop.records, 'garden')).toBeUndefined()
        expect(laptop.log(reviewLogCollectionName(1_000)).get('review-1')).toBeUndefined()
    })

    it('puts the change back when the log refuses to let its Review go', () => {
        const { collections } = twoDevices()
        const laptop = collections(LAPTOP)
        const log = refusable(laptop.log(reviewLogCollectionName(1_000)))
        const session = new ReviewSession<Schedule>({ records: laptop.records, log: () => log.collection })
        session.review({ flashcard: 'garden', device: 'laptop', at: 1_000, day: 0, rating: 3, id: 'review-1', schedule: () => 'good' })
        log.control.refusing = true
        expect(() => session.undo()).toThrow(/cannot be kept/)
        expect(currentRecord(laptop.records, 'garden')?.state).toBe('good')
        expect(session.canUndo).toBe(true)
    })
})
