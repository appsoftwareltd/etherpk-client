/**
 * Excluding [[Protected Document]]s from a [[Local Mirror]] (ADR 0216), over any order of what a
 * session does to the graph and to the option: pages written, protected, unprotected, renamed,
 * added and removed, content that cannot be confirmed for a while, named and unnamed changes, full
 * passes, and the option switched on and off between them.
 *
 * Two rules must hold once the graph has settled and a full pass has run:
 *
 * - **With the option on, the folder is the folder of the same graph without its protected
 *   documents.** Every file's text, the settings and the absence of the protection record match a
 *   fresh mirror of that smaller graph. So no protected text is in the folder, no name is suffixed
 *   to make room for an excluded page, and no Favourite names one.
 * - **With the option off, the folder is the whole graph's**, whatever was excluded before: a
 *   switch back restores every file and the record.
 *
 * And after every full pass with the option on, whatever came before it: no file in the folder
 * holds the text of a protected document whose content could be confirmed.
 *
 * Fixed seeds keep CI deterministic. To hunt, run with `MIRROR_FUZZ_SEED=<n>` and `MIRROR_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { describe, it } from 'vitest'

import type { ProtectionRecord } from '#lib/crypto/index.js'
import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import { conceptKey } from '#lib/storage/fs/identity.js'

import { type LocalMirror, createLocalMirror } from './local-mirror'
import { type FakeDocument, fakeSource, sealed, tickingAdapter } from './mirror-test-source'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.MIRROR_FUZZ_SEED
    // MIRROR_FUZZ_SHRINK=1 shrinks a failure to its shortest run, which takes far longer.
    return { numRuns: Number(process.env.MIRROR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 7 : Number(seed), endOnFailure: !process.env.MIRROR_FUZZ_SHRINK }
}

const RUNS = 150
/** A run takes about 30 ms. A hunt with more runs gets the time it asks for. */
const TIMEOUT_MS = Math.max(120_000, Number(process.env.MIRROR_FUZZ_RUNS ?? RUNS) * 100)

const RECORD: ProtectionRecord = {
    v: 1,
    fingerprint: 'ZmluZ2VycHJpbnQ',
    kdf: { m: 8192, t: 1, p: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA' },
    wrapped: 'd3JhcHBlZA',
}

/**
 * Names that share a file name (`A/B`, `A_B`), differ by case alone, or stand apart. Two
 * documents may hold one name at once, as a creation race between devices leaves them.
 */
const NAMES = ['Garden', 'garden', 'Cellar', 'A/B', 'A_B', 'Kitchen'] as const
const FAVOURITES = [...NAMES, { kind: 'kanban.board', concept: 'Cellar' }, { kind: 'graph.view' }, 'Unwritten']

type Op =
    | { op: 'edit'; doc: number; body: number }
    | { op: 'protect'; doc: number }
    | { op: 'unprotect'; doc: number }
    | { op: 'unsettle'; doc: number }
    | { op: 'rename'; doc: number; name: number }
    | { op: 'add'; name: number; sealed: boolean }
    | { op: 'remove'; doc: number }
    | { op: 'exclude'; on: boolean }
    | { op: 'sync' }

const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ op: fc.constant('edit' as const), doc: fc.nat(7), body: fc.nat(3) }),
    fc.record({ op: fc.constant('protect' as const), doc: fc.nat(7) }),
    fc.record({ op: fc.constant('unprotect' as const), doc: fc.nat(7) }),
    fc.record({ op: fc.constant('unsettle' as const), doc: fc.nat(7) }),
    fc.record({ op: fc.constant('rename' as const), doc: fc.nat(7), name: fc.nat(NAMES.length - 1) }),
    fc.record({ op: fc.constant('add' as const), name: fc.nat(NAMES.length - 1), sealed: fc.boolean() }),
    fc.record({ op: fc.constant('remove' as const), doc: fc.nat(7) }),
    fc.record({ op: fc.constant('exclude' as const), on: fc.boolean() }),
    fc.record({ op: fc.constant('sync' as const) }),
)

const isProtected = (doc: FakeDocument) => documentProtection(doc.text).kind === 'document'

function metadataOf(favourites: readonly unknown[], protection: ProtectionRecord | null) {
    return () => ({ name: 'Home', settings: { favourites: [...favourites] }, protection })
}

/** Every file the mirror manages, as sorted `folder: text` lines. Page texts carry their title. */
async function folderOf(adapter: DirectoryAdapter): Promise<string[]> {
    const out: string[] = []
    for (const subdir of ['journals', 'pages', 'etherpk'] as const) {
        for (const entry of await adapter.list(subdir).catch(() => [])) {
            out.push(`${subdir}: ${(await adapter.read(subdir, entry.name)).text}`)
        }
    }
    return out.sort()
}

/** Let a running mirror finish the passes a change set off, including the ones those queue. */
async function idle(mirror: LocalMirror): Promise<void> {
    let quiet = 0
    for (let turn = 0; turn < 200 && quiet < 4; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        quiet = mirror.status().syncing ? 0 : quiet + 1
    }
}

/** A fresh mirror's folder for a graph, with the option off: what a copy of that graph is. */
async function freshFolder(docs: FakeDocument[], favourites: readonly unknown[], protection: ProtectionRecord | null): Promise<string[]> {
    const adapter = tickingAdapter()
    const mirror = createLocalMirror(fakeSource(docs, { metadata: metadataOf(favourites, protection) }), adapter)
    await mirror.sync()
    mirror.dispose()
    return folderOf(adapter)
}

/** The graph a copy that excludes protected documents should equal: without them, their Favourites and the record. */
function withoutProtected(docs: readonly FakeDocument[]): { docs: FakeDocument[]; favourites: unknown[] } {
    const kept = docs.filter((doc) => !isProtected(doc))
    const keptNames = new Set(kept.map((doc) => conceptKey(doc.concept)))
    const gone = new Set(docs.filter(isProtected).map((doc) => conceptKey(doc.concept)).filter((name) => !keptNames.has(name)))
    const concept = (entry: unknown) => (typeof entry === 'string' ? entry : (entry as { concept?: string }).concept)
    return {
        docs: kept,
        favourites: FAVOURITES.filter((entry) => {
            const name = concept(entry)
            return name === undefined || !gone.has(conceptKey(name))
        }),
    }
}

async function run(ops: readonly Op[], startExcluding: boolean): Promise<void> {
    let nextId = 0
    const page = (name: string, text: string): FakeDocument => ({ docId: `p${nextId++}`, kind: 'page', concept: name, text })
    const docs: FakeDocument[] = [
        { docId: 'j0', kind: 'journal', concept: '2026-07-14', text: '- see [[Cellar]]\n' },
        page('Garden', 'beans\n'),
        page('Cellar', sealed('c2VhbGVk')),
    ]
    const feed = fakeSource(docs, { metadata: metadataOf(FAVOURITES, RECORD) })
    const adapter = tickingAdapter()
    let excluding = startExcluding
    const mirror = createLocalMirror(feed, adapter, { debounceMs: 0, excludeProtected: excluding })
    mirror.start()
    await idle(mirror)

    const at = (index: number) => (docs.length > 0 ? docs[index % docs.length] : undefined)
    try {
        for (const step of ops) {
            const doc = 'doc' in step ? at(step.doc) : undefined
            if (step.op === 'edit' && doc && !isProtected(doc)) {
                doc.text = `body ${step.body}\n`
                feed.fire(doc.concept)
            } else if (step.op === 'protect' && doc && doc.kind === 'page') {
                doc.text = sealed(`c${doc.docId}`)
                feed.fire(doc.concept)
            } else if (step.op === 'unprotect' && doc && isProtected(doc)) {
                doc.text = 'opened\n'
                feed.fire(doc.concept)
            } else if (step.op === 'unsettle' && doc) {
                doc.settled = false
                feed.fire(doc.concept)
            } else if (step.op === 'rename' && doc && doc.kind === 'page') {
                doc.concept = NAMES[step.name]
                feed.fire()
            } else if (step.op === 'add') {
                docs.push(page(NAMES[step.name], step.sealed ? sealed(`n${nextId}`) : 'new\n'))
                feed.fire()
            } else if (step.op === 'remove' && doc && docs.length > 1) {
                docs.splice(docs.indexOf(doc), 1)
                feed.fire()
            } else if (step.op === 'exclude') {
                excluding = step.on
                mirror.setExcludeProtected(step.on)
            } else if (step.op === 'sync') {
                await mirror.sync()
                if (excluding) await noConfirmedProtectedTextIn(adapter, docs)
            }
            await idle(mirror)
        }

        // The graph settles, and a full pass runs under the option as it now stands.
        for (const doc of docs) doc.settled = true
        feed.fire()
        await mirror.sync()
        await idle(mirror)

        const got = await folderOf(adapter)
        const smaller = withoutProtected(docs)
        const want = excluding ? await freshFolder(smaller.docs, smaller.favourites, null) : await freshFolder(docs, FAVOURITES, RECORD)
        if (JSON.stringify(got) !== JSON.stringify(want)) {
            throw new Error(`the folder is not the copy asked for (excluding: ${excluding})\n got: ${JSON.stringify(got)}\nwant: ${JSON.stringify(want)}`)
        }
        const status = mirror.status()
        const protectedCount = docs.filter(isProtected).length
        const wantExcluded = excluding ? protectedCount : 0
        if (status.excludedProtected !== wantExcluded || status.documents !== docs.length - wantExcluded) {
            throw new Error(`counts: ${status.documents} documents, ${status.excludedProtected} excluded; want ${docs.length - wantExcluded} and ${wantExcluded}`)
        }
    } finally {
        mirror.dispose()
    }
}

/** No Markdown file holds the text of a protected document whose content the pass could confirm. */
async function noConfirmedProtectedTextIn(adapter: DirectoryAdapter, docs: readonly FakeDocument[]): Promise<void> {
    const confirmed = new Set(docs.filter((doc) => isProtected(doc) && doc.settled !== false).map((doc) => doc.text))
    for (const subdir of ['journals', 'pages'] as const) {
        for (const entry of await adapter.list(subdir)) {
            const { text } = await adapter.read(subdir, entry.name)
            for (const body of confirmed) {
                if (text.includes(body)) throw new Error(`${subdir}/${entry.name} holds a protected document after a full pass that excludes them`)
            }
        }
    }
}

describe('excluding protected documents from a mirror, over any order of changes', () => {
    it('leaves the folder of the same graph without them, and of the whole graph once switched off', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(opArb, { maxLength: 25 }), fc.boolean(), async (ops, startExcluding) => {
                await run(ops, startExcluding)
            }),
            fuzz(RUNS),
        )
    }, TIMEOUT_MS)
})
