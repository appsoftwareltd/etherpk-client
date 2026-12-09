/**
 * A reader that holds a document current reads it as the other copies left it, and its writes
 * reach them, however the documents watched, walked and edited elsewhere change around it.
 *
 * A tab keeps an engine for a document only while something uses it: a view retains it, a walk over
 * the cache holds it, an edit from another device to a watched document creates it. Let go, an
 * engine is retired once idle, and the next reader creates a new one that seeds from the Local
 * Cache. The steps mix what moves engines in and out on one device: a view of tasks changing the
 * documents it watches (`createDocumentWatch`), walks that seed engines and let them go with or
 * without waiting for the seed, another device's edits, pauses, and this device's own reads and
 * writes through `withCurrentDocument` (`DocumentStore.holdCurrent`), which every write from outside
 * an editor uses, and writes through a handle held by nothing. After every held read the text must
 * be the one the other device left, never an empty copy whose seed has not landed. A write through a
 * handle whose engine was retired is refused (`DocumentReleasedError`). At the end both devices hold
 * every write that was not refused.
 *
 * `spec/engine-retirement` checks the same rules over every order on one document.
 *
 * Fixed seeds keep CI deterministic. To hunt, run with `ENGINE_FUZZ_SEED=<n>` and `ENGINE_FUZZ_RUNS=<n>`.
 */
import 'fake-indexeddb/auto'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'
import { createDocumentWatch } from '#lib/document/document-watch.js'
import { withCurrentDocument } from '#lib/document/task-write.js'
import { DocumentReleasedError } from '#lib/document/types.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { device, eventually } from './sync-device-fixture'

const PAGES = ['Garden', 'Kitchen'] as const
type Page = (typeof PAGES)[number]

const RUNS = Number(process.env.ENGINE_FUZZ_RUNS ?? 100)
const SEED = Number(process.env.ENGINE_FUZZ_SEED ?? 11)

type Step =
    | { kind: 'watch'; pages: Page[] }
    | { kind: 'walk'; page: Page; waitForSeed: boolean }
    | { kind: 'elsewhere'; page: Page }
    | { kind: 'read'; page: Page }
    | { kind: 'write'; page: Page }
    | { kind: 'looseWrite'; page: Page; ms: number }
    | { kind: 'pause'; ms: number }

const page = fc.constantFrom(...PAGES)
const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('watch' as const), pages: fc.subarray([...PAGES]) }),
    fc.record({ kind: fc.constant('walk' as const), page, waitForSeed: fc.boolean() }),
    fc.record({ kind: fc.constant('elsewhere' as const), page }),
    fc.record({ kind: fc.constant('read' as const), page }),
    fc.record({ kind: fc.constant('write' as const), page }),
    fc.record({ kind: fc.constant('looseWrite' as const), page, ms: fc.constantFrom(0, 5, 30) }),
    fc.record({ kind: fc.constant('pause' as const), ms: fc.constantFrom(0, 5, 30) }),
)

let graphs = 0

/** Append a task line to the document, held current, and say what it now reads. */
function append(store: Parameters<typeof withCurrentDocument>[0], name: Page, line: string) {
    return withCurrentDocument(store, name, (document) => {
        const text = document.getText()
        document.applyChange({ from: text.length, to: text.length, insert: `\n${line}` }, 'external')
        return document.getText()
    })
}

async function run(steps: Step[]): Promise<void> {
    const relay = createLoopbackRelay()
    const keyring = createGraphKeyring(`retired-engine-property-${++graphs}`)
    // A generous ready bound: a read that times out on a busy machine would read an older text
    // for a reason that is not the one under test.
    const options = { readyTimeoutMs: 4000 }
    const elsewhere = await device(relay, keyring, options)
    const expected: Record<Page, string> = { Garden: '- [ ] water the beans', Kitchen: '- [ ] wipe the shelves' }
    for (const name of PAGES) await elsewhere.store.createPage(name, expected[name])
    await elsewhere.graph.flushAll()
    const here = await device(relay, keyring, options)
    await eventually(() => expect(here.store.listIdentities().map((identity) => identity.concept).sort()).toEqual([...PAGES]))
    const docIdOf = (name: Page) => here.store.listIdentities().find((identity) => identity.concept === name)!.docId
    const watch = createDocumentWatch(() => here.store)
    const walks: Promise<void>[] = []
    let written = 0
    try {
        for (const [at, next] of steps.entries()) {
            const where = `step ${at} (${JSON.stringify(next)})`
            if (next.kind === 'watch') watch.watch(next.pages)
            else if (next.kind === 'walk') {
                // A walk over the cache: held, seeded, and let go, before or after its seed lands.
                const docId = docIdOf(next.page)
                const seeded = here.graph.readyDocs([docId])
                const done = next.waitForSeed ? seeded : Promise.resolve()
                walks.push(done.finally(() => here.graph.retireDocs([docId])).then(() => seeded))
                if (next.waitForSeed) await walks.at(-1)
            } else if (next.kind === 'elsewhere') {
                const text = await append(elsewhere.store, next.page, `- [ ] task ${++written}`)
                expect(text, where).not.toHaveProperty('reason')
                expected[next.page] = text as string
                await elsewhere.graph.flushAll()
            } else if (next.kind === 'read') {
                const text = await withCurrentDocument(here.store, next.page, (document) => document.getText())
                expect(text, where).toBe(expected[next.page])
            } else if (next.kind === 'write') {
                const text = await append(here.store, next.page, `- [ ] task ${++written}`)
                expect(text, where).toBe(`${expected[next.page]}\n- [ ] task ${written}`)
                expected[next.page] = text as string
                await here.graph.flushAll()
            } else if (next.kind === 'looseWrite') {
                // A writer that holds nothing, as some still do: it waits for the text, opens a
                // handle and writes a moment later. Its engine may be retired in between; the write
                // must then be refused, never dropped.
                await here.store.whenReady(next.page)
                const handle = here.store.open(next.page)
                await new Promise((resolve) => setTimeout(resolve, next.ms))
                const text = handle.getText()
                if (text !== expected[next.page]) continue // read too early or too late to write: no write
                const line = `- [ ] task ${++written}`
                try {
                    handle.applyChange({ from: text.length, to: text.length, insert: `\n${line}` }, 'external')
                    expected[next.page] = `${text}\n${line}`
                } catch (error) {
                    expect(error, where).toBeInstanceOf(DocumentReleasedError)
                }
                await here.graph.flushAll()
            } else await new Promise((resolve) => setTimeout(resolve, next.ms))
        }
        await Promise.allSettled(walks)
        watch.dispose()
        await here.graph.flushAll()
        // Nothing written on either device was lost: each reads every line, as the other left it.
        for (const name of PAGES) {
            expect(await withCurrentDocument(elsewhere.store, name, (document) => document.getText()), `${name} on the other device`).toBe(expected[name])
            expect(await withCurrentDocument(here.store, name, (document) => document.getText()), `${name} on this device`).toBe(expected[name])
        }
    } finally {
        watch.dispose()
        here.graph.dispose()
        elsewhere.graph.dispose()
    }
}

describe('a reader holding a document current', () => {
    it('reads what the other copies left and keeps every write, whatever retires engines around it', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => run(steps)),
            { numRuns: RUNS, seed: SEED, endOnFailure: true },
        )
        // Each run starts two devices: a long hunt gets the time it needs.
    }, Math.max(60_000, RUNS * 600))
})
