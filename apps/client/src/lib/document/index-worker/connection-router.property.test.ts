/**
 * The order the index worker's router runs requests in (ADR 0042), over any order of arrival.
 *
 * A request a person is waiting on (Backlinks, Search, Tasks and the other reads) may overtake a
 * rebuild queued before it (its begin, batches and commit), because a rebuild writes a staged
 * generation that no read sees until the commit swaps it in: the read answers from the generation
 * committed before. It does so only once there is a committed generation with documents to answer
 * from; on a first build it waits its turn, since the empty index would say nothing links anywhere.
 * The rules checked after every run:
 *
 * - Every request runs, once: a stream of queries cannot hold a rebuild back for ever.
 * - Everything but a query runs in the order it came.
 * - Queries run in the order they came, and nothing that came after a query runs before it.
 * - A query never runs before a request that came before it and changes what it reads (an
 *   ingest, a recovery snapshot) or confirms what came before it (a barrier); nor before any
 *   request that came before it while nothing was committed.
 * - With something committed, a query waits behind no rebuild turn that started after it came,
 *   except one queued before a request it has to wait for.
 *
 * The core is a stand-in that holds each request until the run lets it go, so arrivals land while
 * a request is running, as they do while SQLite is busy. Each run opens on an index with or
 * without documents committed, and an ingest may find the database corrupt, which the core throws
 * away for an empty one: nothing is committed then until the next commit. Fixed seed; `ROUTER_FUZZ_SEED` and `ROUTER_FUZZ_RUNS` hunt further.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { INDEX_DISCARDED_PREFIX, type IndexCore } from './core'
import { createConnectionRouter, type IndexConnection } from './connection-router'
import type { IndexRequest, IndexResponse } from './protocol'

const FUZZ: fc.Parameters<unknown> = {
    numRuns: Number(process.env.ROUTER_FUZZ_RUNS ?? 150),
    seed: process.env.ROUTER_FUZZ_SEED === undefined ? 20261209 : Number(process.env.ROUTER_FUZZ_SEED),
    endOnFailure: true,
}

type Kind = 'batch' | 'begin' | 'commit' | 'ingest' | 'discard' | 'barrier' | 'snapshot' | 'backlinks' | 'search'

const QUERIES: ReadonlySet<Kind> = new Set(['backlinks', 'search'])
const REBUILD: ReadonlySet<Kind> = new Set(['batch', 'begin', 'commit'])

function request(kind: Kind, id: number): IndexRequest {
    switch (kind) {
        case 'begin':
            return { type: 'rebuild-begin', rebuildId: `r${id}`, total: 1 }
        case 'batch':
            return { type: 'rebuild-docs', rebuildId: `r${id}`, docs: [] }
        case 'commit':
            return { type: 'rebuild-commit', rebuildId: `r${id}` }
        case 'ingest':
        case 'discard':
            return { type: 'ingest', docs: [] }
        case 'barrier':
            return { type: 'barrier', id }
        case 'snapshot':
            return { type: 'snapshot-request' }
        case 'backlinks':
            return { type: 'backlinks', id, concept: 'Garden' }
        case 'search':
            return { type: 'search-text', id, query: 'beans', offset: 0, limit: 10 }
    }
}

/** What happens next: a request arrives, or the one running finishes. */
type Step = { arrive: Kind } | { finish: true }

const step: fc.Arbitrary<Step> = fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom<Kind>('batch', 'batch', 'batch', 'begin', 'commit', 'ingest', 'discard', 'barrier', 'snapshot', 'backlinks', 'search').map((arrive) => ({ arrive })) },
    { weight: 2, arbitrary: fc.constant({ finish: true as const }) },
)

/** Let the worker's own tasks run: the router admits ordinary turns on the next task. */
async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

interface Turn {
    kind: Kind
    /** Ticks: arrival, start and finish share one clock. */
    arrived: number
    started?: number
    finished?: number
}

async function run(steps: Step[], indexed: number): Promise<Turn[]> {
    let clock = 0
    const turns: Turn[] = []
    const running: { turn: Turn; release: () => void }[] = []
    const core: IndexCore = {
        handle(req) {
            if (req.type === 'open') return Promise.resolve<IndexResponse[]>([{ type: 'opened', persisted: true, indexedDocuments: indexed }])
            const turn = turns[(req as { _turn?: number })._turn!]
            turn.started = clock++
            return new Promise((resolve) =>
                running.push({
                    turn,
                    release: () =>
                        resolve(
                            req.type === 'rebuild-commit'
                                ? [{ type: 'snapshot', revision: 1, existing: [], candidates: [], rebuildId: req.rebuildId }]
                                : turn.kind === 'discard'
                                  ? // The core's answer when it found the database corrupt and replaced it with an empty one (core.ts).
                                    [{ type: 'error', message: `${INDEX_DISCARDED_PREFIX} malformed` }, { type: 'snapshot', revision: 1, existing: [], candidates: [] }]
                                  : [],
                        ),
                }),
            )
        },
        dispose() {},
    }
    const router = createConnectionRouter(core)
    const tab: IndexConnection = { post() {} }
    router.attach(tab)
    await router.handle(tab, { type: 'open', graphId: 'g1' })
    const handled: Promise<void>[] = []

    const finishOne = async () => {
        const current = running.shift()
        if (!current) return
        current.turn.finished = clock++
        current.release()
        await settle()
    }

    for (const next of steps) {
        if ('finish' in next) {
            await finishOne()
            continue
        }
        const turn: Turn = { kind: next.arrive, arrived: clock++ }
        // Each request carries its turn's number on the side, read back by the core.
        const handling = router.handle(tab, Object.assign(request(next.arrive, turns.length), { _turn: turns.length }))
        // A discard answers its asker with the error the tab recovers on.
        handled.push(next.arrive === 'discard' ? handling.catch(() => undefined) : handling)
        turns.push(turn)
        await settle()
    }
    // Drain: every request must run.
    for (let guard = 0; guard < steps.length + 5 && running.length > 0; guard++) await finishOne()
    await Promise.all(handled)
    return turns
}

function check(turns: Turn[], indexed: number): void {
    for (const turn of turns) expect(turn.started, `${turn.kind} #${turns.indexOf(turn)} never ran`).toBeDefined()
    const started = (turn: Turn) => turn.started!
    /**
     * Whether the router knew of a committed generation with documents at `tick`: what the open
     * found, until the last commit (something committed) or discard (nothing) that finished before.
     */
    const committedAt = (tick: number) => {
        const last = turns
            .filter((t) => (t.kind === 'commit' || t.kind === 'discard') && t.finished !== undefined && t.finished < tick)
            .sort((a, b) => a.finished! - b.finished!)
            .at(-1)
        return last === undefined ? indexed > 0 : last.kind === 'commit'
    }
    const others = turns.filter((t) => !QUERIES.has(t.kind))
    const queries = turns.filter((t) => QUERIES.has(t.kind))
    // Everything but a query runs in the order it came.
    for (let i = 1; i < others.length; i++) expect(started(others[i])).toBeGreaterThan(started(others[i - 1]))
    for (const query of queries) {
        const overtakes = committedAt(query.arrived) ? REBUILD : new Set<Kind>()
        for (const other of turns) {
            if (other === query) continue
            // Nothing that came after a query runs before it.
            if (other.arrived > query.arrived) expect(started(other), `${other.kind} overtook ${query.kind}`).toBeGreaterThan(started(query))
            // A query runs after everything that came before it but the rebuild turns it may pass.
            if (other.arrived < query.arrived && !overtakes.has(other.kind))
                expect(started(query), `${query.kind} overtook ${other.kind}`).toBeGreaterThan(started(other))
        }
        if (overtakes.size === 0) continue
        // The rebuild turns that ran between its arrival and its start were queued before
        // something it had to wait for. With nothing such pending, none ran.
        const lastBlocker = Math.max(
            -1,
            ...turns.filter((t) => t.arrived < query.arrived && !REBUILD.has(t.kind) && started(t) > query.arrived).map((t) => t.arrived),
        )
        for (const turn of turns.filter((t) => REBUILD.has(t.kind) && started(t) > query.arrived && started(t) < started(query))) {
            expect(turn.arrived, `${query.kind} waited behind a rebuild turn it could have overtaken`).toBeLessThan(lastBlocker)
        }
    }
}

describe('index router order', () => {
    it('a query overtakes a queued rebuild once something is committed, and nothing else; every request runs', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 30 }), fc.constantFrom(0, 5), async (steps, indexed) => {
                check(await run(steps, indexed), indexed)
            }),
            FUZZ,
        )
    }, 120_000)
})
