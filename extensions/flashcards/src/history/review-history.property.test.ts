import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { currentRecord, currentRecords, isNewerRecord, ReviewSession, settle, writeRecord, type FlashcardRecord, type HistoryCollections } from './review-history'
import { reviewLogCollectionName, type ReviewLogEntry } from './review-log'
import { ReplicaGroup, type ReplicaMap } from './testing/replica-map'

/**
 * The Review History protocol over two or three devices that review, suspend, undo, end their
 * sessions and sync in any order, through a stand-in for Y.Map that orders and merges as Yjs does
 * (testing/replica-map.ts). Fixed seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt
 * further or replay a failure. spec/flashcard-review-history checks the same rules over every
 * order on a smaller scale.
 */
function fuzz(runs = 200): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

/** A schedule: which device and which change made it, so every change's schedule is its own. */
type Schedule = string

const DEVICES = ['laptop', 'phone', 'tablet']
const FLASHCARDS = ['garden', 'kitchen']
const DAY = 86_400_000
/** Near the end of a month, so the Reviews of a run fall into more than one month's log. */
const START = Date.UTC(2026, 10, 28)

type Command =
    /** A Review in the device's session. */
    | { kind: 'review'; device: number; flashcard: number; step: number }
    /** A Suspend or Unsuspend: in the session (undoable), or from a menu outside it (settled at once). */
    | { kind: 'suspend'; device: number; flashcard: number; step: number; inSession: boolean }
    /** U on the Review tab. */
    | { kind: 'undo'; device: number }
    /** The Review tab closes: every change left is settled. */
    | { kind: 'end'; device: number }
    /** One update reaches one device: the `pick`th of those not yet delivered, of any collection. */
    | { kind: 'deliver'; pick: number }

const device = fc.integer({ min: 0, max: DEVICES.length - 1 })
const flashcard = fc.integer({ min: 0, max: FLASHCARDS.length - 1 })
/** How far a device's clock moves before a change: often not at all or 1 ms, so two devices often give one time and the tie-break decides; sometimes back; sometimes days. */
const step = fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom(0, 1) },
    { weight: 1, arbitrary: fc.integer({ min: -3, max: 3 }) },
    { weight: 3, arbitrary: fc.integer({ min: -60_000, max: 3 * DAY }) },
)
const command: fc.Arbitrary<Command> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('review' as const), device, flashcard, step }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('suspend' as const), device, flashcard, step, inSession: fc.boolean() }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('undo' as const), device }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('end' as const), device }) },
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('deliver' as const), pick: fc.nat() }) },
)
/** Two or three devices, with the Y.Docs' client ids in any order. */
const setup = fc.integer({ min: 2, max: 3 }).chain((count) =>
    fc.record({
        clients: fc.shuffledSubarray([11, 22, 33].slice(0, count), { minLength: count, maxLength: count }),
        skew: fc.array(fc.integer({ min: -1, max: 1 }), { minLength: count, maxLength: count }),
    }),
)

/** A change as the test remembers it, to say what the records must show once everything is delivered. */
interface Written {
    record: FlashcardRecord<Schedule>
    undone: boolean
    review?: { id: string; entry: ReviewLogEntry<Schedule> }
}

/** The person's devices, their collections, their sessions, and every change made. */
class World {
    readonly records: ReplicaGroup
    readonly logs = new Map<string, ReplicaGroup>()
    readonly sessions: ReviewSession<Schedule>[]
    /** For each device, the changes its session can still undo, newest last. */
    readonly undoable: Written[][]
    readonly clocks: number[]
    readonly written: Written[] = []
    private readonly clients: readonly number[]

    constructor(clients: readonly number[], skew: readonly number[]) {
        this.clients = clients
        this.records = new ReplicaGroup(clients)
        this.sessions = clients.map((_, index) => new ReviewSession<Schedule>(this.collections(index)))
        this.undoable = clients.map(() => [])
        this.clocks = skew.map((offset) => START + offset)
    }

    get deviceCount(): number {
        return this.clients.length
    }

    collections(index: number): HistoryCollections {
        return { records: this.records.replicas[index], log: (name) => this.log(name).replicas[index] }
    }

    log(name: string): ReplicaGroup {
        let group = this.logs.get(name)
        if (!group) this.logs.set(name, (group = new ReplicaGroup(this.clients)))
        return group
    }

    groups(): ReplicaGroup[] {
        return [this.records, ...this.logs.values()]
    }

    run(command: Command): void {
        if (command.kind === 'deliver') {
            const pending = this.groups().flatMap((group) => group.undelivered().map((update) => ({ group, ...update })))
            if (pending.length === 0) return
            const { group, from, to, index } = pending[command.pick % pending.length]
            group.deliver(from, to, index)
            return
        }
        const at = command.device % this.deviceCount
        const name = DEVICES[at]
        const session = this.sessions[at]
        if (command.kind === 'undo') {
            const last = this.undoable[at].pop()
            const result = session.undo()
            expect(result?.flashcard).toBe(last?.record.flashcard)
            if (last) last.undone = true
            return
        }
        if (command.kind === 'end') {
            session.end()
            this.undoable[at] = []
            return
        }
        this.clocks[at] += command.step
        const id = FLASHCARDS[command.flashcard]
        const tag = `${name} change ${this.written.length}`
        if (command.kind === 'review') {
            const reviewId = `review-${this.written.length}`
            const { record, entry } = session.review({ flashcard: id, device: name, at: this.clocks[at], day: Math.floor(this.clocks[at] / DAY), rating: 3, id: reviewId, schedule: () => tag })
            const change = { record, undone: false, review: { id: reviewId, entry } }
            this.written.push(change)
            this.undoable[at].push(change)
            return
        }
        const suspend = { flashcard: id, device: name, at: this.clocks[at], next: (current: FlashcardRecord<Schedule> | undefined) => ({ state: current?.state ?? tag, suspended: current?.suspended !== true }) }
        if (command.inSession) {
            const change = { record: session.change(suspend).record, undone: false }
            this.written.push(change)
            this.undoable[at].push(change)
        } else {
            const { record, token } = writeRecord(this.records.replicas[at], suspend)
            settle(token)
            this.written.push({ record, undone: false })
        }
    }

    deliverAll(): void {
        for (const group of this.groups()) group.deliverAll()
    }

    /** The newest change of a Flashcard not undone: the record every device must show once everything is delivered. */
    latestNotUndone(flashcard: string): FlashcardRecord<Schedule> | undefined {
        let latest: FlashcardRecord<Schedule> | undefined
        for (const { record, undone } of this.written) {
            if (undone || record.flashcard !== flashcard) continue
            // Of two records of one device with one time, the later write: neither can be current then (see the module).
            if (latest === undefined || !isNewerRecord(latest, record)) latest = record
        }
        return latest
    }
}

// `size: 'max'`: fast-check's default size keeps an array to a handful of items, too few for a
// Review on one device, a settle on another and an undo between deliveries.
const scenario = fc.record({ setup, commands: fc.array(command, { minLength: 1, maxLength: 60, size: 'max' }) })

describe('the Review History over several devices', () => {
    it('ends, once every update is delivered, with every device showing the latest change not undone, and the log holding every Review not undone', () => {
        fc.assert(
            fc.property(scenario, ({ setup: { clients, skew }, commands }) => {
                const world = new World(clients, skew)
                for (const each of commands) world.run(each)
                world.deliverAll()

                for (const id of FLASHCARDS) {
                    const latest = world.latestNotUndone(id)
                    const shown = world.records.replicas.map((replica) => currentRecord<Schedule>(replica, id))
                    // Every device agrees.
                    for (const each of shown) expect(each).toEqual(shown[0])
                    // A Flashcard reviewed keeps a record unless every change of it was undone.
                    if (latest !== undefined) expect(shown[0], `${id} lost its history`).toBeDefined()
                    // That record is the latest change not undone: no undo put an older state over a newer one.
                    expect(shown[0]).toEqual(latest)
                }
                for (const replica of world.records.replicas) {
                    const all = currentRecords<Schedule>(replica)
                    for (const id of FLASHCARDS) expect(all.get(id)).toEqual(currentRecord(replica, id))
                }

                const expectedLog = Object.fromEntries(world.written.flatMap(({ undone, review }) => (review && !undone ? [[review.id, review.entry]] : [])))
                for (let index = 0; index < world.deviceCount; index++) {
                    const held: Record<string, unknown> = {}
                    for (const group of world.logs.values()) {
                        const log = group.replicas[index]
                        for (const key of log.keys()) held[key] = log.get(key)
                    }
                    expect(held).toEqual(expectedLog)
                }
                // Each entry is in the log of its own month.
                for (const { review, undone } of world.written) {
                    if (review && !undone) expect(world.log(reviewLogCollectionName(review.entry.at)).replicas[0].get(review.id)).toEqual(review.entry)
                }
            }),
            fuzz(),
        )
    })
})

function view(world: World, index: number): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {}
    const read = (name: string, map: ReplicaMap) => {
        const keys = map.keys()
        if (keys.length > 0) out[name] = Object.fromEntries(keys.map((key) => [key, map.get(key)]))
    }
    read('flashcards', world.records.replicas[index])
    for (const [name, group] of world.logs) read(name, group.replicas[index])
    return out
}

describe('undo on one device', () => {
    it('gives back exactly what the device held before its Reviews, undone newest first, when nothing arrived in between', () => {
        const reviews = fc.array(fc.record({ flashcard, step }), { minLength: 1, maxLength: 5 })
        fc.assert(
            fc.property(scenario, reviews, ({ setup: { clients, skew }, commands }, made) => {
                const world = new World(clients, skew)
                for (const each of commands) world.run(each)
                const before = view(world, 0)
                for (const { flashcard: which, step: moved } of made) world.run({ kind: 'review', device: 0, flashcard: which, step: moved })
                for (let count = 0; count < made.length; count++) expect(world.sessions[0].undo()?.outcome).toBe('restored')
                expect(view(world, 0)).toEqual(before)
            }),
            fuzz(),
        )
    })
})
