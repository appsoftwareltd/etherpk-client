/**
 * A stand-in for one collection of Personal Records held by several devices: on each device a
 * Y.Map in a Y.Doc of its own, joined by the updates a test delivers in any order. It copies the
 * parts of Yjs's Y.Map that the Review History protocol depends on, and nothing more.
 *
 * - Every `set` of a key makes an item. The item's origin is the item the key last held on that
 *   replica, deleted or not (`_map.get(key)` in Yjs).
 * - A key's value is its rightmost item, unless that item is deleted. Items stand as Yjs's YATA
 *   orders them for a map key: an item sits right after its origin, ahead of the items that were
 *   already there, and of two items with one origin the one from the greater client id sits
 *   further right. So a set made after seeing another wins over it, and of two sets made at the
 *   same moment the greater client id wins, whichever was later.
 * - `remove` deletes the item the replica holds for the key. An item another replica made at the
 *   same moment is another item, so it survives the remove.
 * - The writes of one transaction travel as one update. A replica integrates an update's items
 *   only once it holds what they build on: the sending replica's earlier items and each item's
 *   origin, as Yjs keeps an update pending until then. Deletes apply at once, by item id, and
 *   cover an item that arrives later, as Yjs's pending delete set does.
 *
 * Values are copied in and out, so a caller that changes an object it set or got cannot change
 * what the replica holds behind its back.
 */
import type { RecordCollection } from '../record-collection'

interface Item {
    readonly id: string
    readonly client: number
    readonly clock: number
    readonly key: string
    readonly origin: string | null
    readonly value: unknown
}

/** One transaction's writes, as they travel to the other replicas. */
export interface Update {
    readonly client: number
    readonly items: readonly Item[]
    readonly deletes: readonly string[]
}

export class ReplicaMap implements RecordCollection {
    readonly client: number
    /** Every update this replica made, oldest first. */
    readonly sent: Update[] = []
    private readonly byKey = new Map<string, Item[]>()
    private readonly known = new Set<string>()
    private readonly deleted = new Set<string>()
    /** The next clock expected from each client. */
    private readonly nextClock = new Map<number, number>()
    private readonly waiting: Update[] = []
    private clock = 0
    private open: { items: Item[]; deletes: string[] } | null = null

    constructor(client: number) {
        this.client = client
    }

    get(key: string): unknown {
        const top = this.top(key)
        return top === undefined || this.deleted.has(top.id) ? undefined : structuredClone(top.value)
    }

    keys(): string[] {
        return [...this.byKey.keys()].filter((key) => this.get(key) !== undefined)
    }

    set(key: string, value: unknown): void {
        if (value === undefined) throw new TypeError('A Y.Map holds no undefined value: remove the key instead.')
        this.transact(() => {
            const item: Item = { id: `${this.client}#${this.clock}`, client: this.client, clock: this.clock++, key, origin: this.top(key)?.id ?? null, value: structuredClone(value) }
            this.integrate(item)
            this.open!.items.push(item)
        })
    }

    remove(key: string): void {
        this.transact(() => {
            const top = this.top(key)
            if (top === undefined || this.deleted.has(top.id)) return
            this.deleted.add(top.id)
            this.open!.deletes.push(top.id)
        })
    }

    transact(change: () => void): void {
        if (this.open) {
            change()
            return
        }
        this.open = { items: [], deletes: [] }
        try {
            change()
        } finally {
            // As in Yjs, what a transaction wrote before a throw is kept and sent.
            const { items, deletes } = this.open
            this.open = null
            if (items.length > 0 || deletes.length > 0) this.sent.push({ client: this.client, items, deletes })
        }
    }

    /** Takes in another replica's update, now or once what it builds on has arrived. */
    receive(update: Update): void {
        if (update.client === this.client) throw new Error('A replica does not receive its own updates.')
        for (const id of update.deletes) this.deleted.add(id)
        this.waiting.push(update)
        for (let progress = true; progress; ) {
            progress = false
            for (const [index, pending] of this.waiting.entries()) {
                if (!this.ready(pending)) continue
                this.waiting.splice(index, 1)
                for (const item of pending.items) this.integrate(item)
                progress = true
                break
            }
        }
    }

    /** Updates received whose items wait for an earlier one. */
    get pending(): number {
        return this.waiting.length
    }

    private ready(update: Update): boolean {
        let expected = this.nextClock.get(update.client) ?? 0
        const inUpdate = new Set<string>()
        for (const item of update.items) {
            if (item.clock !== expected++) return false
            if (item.origin !== null && !this.known.has(item.origin) && !inUpdate.has(item.origin)) return false
            inUpdate.add(item.id)
        }
        return true
    }

    private integrate(item: Item): void {
        this.known.add(item.id)
        this.nextClock.set(item.client, item.clock + 1)
        const items = this.byKey.get(item.key)
        if (items) items.push(item)
        else this.byKey.set(item.key, [item])
    }

    /** The key's rightmost item: from the start, follow the greatest client among the items placed right after the one reached. */
    private top(key: string): Item | undefined {
        const items = this.byKey.get(key) ?? []
        let reached: Item | undefined
        for (;;) {
            const origin = reached?.id ?? null
            let next: Item | undefined
            for (const item of items) if (item.origin === origin && (next === undefined || item.client > next.client)) next = item
            if (next === undefined) return reached
            reached = next
        }
    }
}

/** One collection on several devices, and the updates between them that have not been delivered. */
export class ReplicaGroup {
    readonly replicas: readonly ReplicaMap[]
    /** For each replica, the updates of each other replica it has received, by index into `sent`. */
    private readonly received: Map<number, Set<number>>[]

    /** `clients` gives each device's client id, in device order: their order decides between two sets made at once. */
    constructor(clients: readonly number[]) {
        if (new Set(clients).size !== clients.length) throw new Error('Two replicas of one Y.Doc never share a client id.')
        this.replicas = clients.map((client) => new ReplicaMap(client))
        this.received = clients.map(() => new Map())
    }

    /** Every update some replica has not received: from which replica, to which, and which of the sender's updates. */
    undelivered(): { from: number; to: number; index: number }[] {
        const out: { from: number; to: number; index: number }[] = []
        this.replicas.forEach((sender, from) => {
            this.replicas.forEach((_, to) => {
                if (to === from) return
                const got = this.received[to].get(from)
                for (let index = 0; index < sender.sent.length; index++) if (!got?.has(index)) out.push({ from, to, index })
            })
        })
        return out
    }

    deliver(from: number, to: number, index: number): void {
        const got = this.received[to].get(from) ?? new Set<number>()
        if (got.has(index)) throw new Error(`Update ${index} of replica ${from} was already delivered to replica ${to}.`)
        got.add(index)
        this.received[to].set(from, got)
        this.replicas[to].receive(this.replicas[from].sent[index])
    }

    /** Delivers every update not yet delivered, until none is left. */
    deliverAll(): void {
        for (let left = this.undelivered(); left.length > 0; left = this.undelivered()) {
            for (const { from, to, index } of left) this.deliver(from, to, index)
        }
    }
}
