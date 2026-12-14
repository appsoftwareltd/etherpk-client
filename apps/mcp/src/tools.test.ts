import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'
import { todayISO } from '#lib/document/calendar/month-grid-core.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { fixedSyncToken } from '#lib/sync/sync-token.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'
import { assetNameFromRef, createAssetStore } from '#lib/storage/fs/asset-store.js'
import { listFolderFiles } from '#lib/storage/fs/folder-files.js'
import { assetIdFromRef } from '#lib/storage/synced/server-asset-store.js'

import { fakeEmbeddingModel } from '#lib/document/semantic/embedding-model.js'
import { readMapBlock } from '#lib/document/mind-map/map-block.js'
import { taskFingerprint, taskReferenceId } from '#lib/document/task-reference.js'

import { openHeadlessFolder } from './headless-folder'
import { openHeadlessGraph, type HeadlessGraph, type HeadlessGraphDeps } from './headless-graph'
import {
    ToolError,
    addTaskNote,
    appendDocument,
    backlinks,
    createPage,
    editDocument,
    graphInfo,
    graphInsights,
    graphPath,
    listAssets,
    listDocuments,
    planRename,
    readAsset,
    readDocument,
    readDocuments,
    readTask,
    rename,
    search,
    setAliases,
    setFrontmatter,
    setTask,
    tasks,
    uploadAsset,
    servedAddress,
} from './tools'
import { graphAddressPath } from '#lib/navigation/graph-address.js'

/** The served graph's address as a reference writes it (ADR 0192). */
const at = (g: Parameters<typeof servedAddress>[0]): string => graphAddressPath(servedAddress(g))

/**
 * The tools over both backends, from one set of assertions: a real server document store, sync
 * engine and derived index with the loopback relay standing in for the Sync Server, and the
 * filesystem store over an in-memory folder ([[2026-09-18 Headless Client Serves A Local
 * Folder]]) - no network, no key exchange, the same code the browser runs. What is asserted is
 * the agent-facing contract (ADR 0072): what each tool returns, what it refuses, and that a
 * write is durable - acknowledged by the relay, or on disk - before it returns.
 */

const ROOT = '018f47a0-7b5d-7cc5-b5c1-f0fbcde22000'
/** A protected page's body as the app stores it: one cipher fence and nothing else. */
const PROTECTED_BODY = '```etherpk-cipher\nAQQAAAGZaLmAAG5vdGUgWyxbU2VjcmV0XV0\n```'
/** The same page as its text on a synced graph: cleartext frontmatter carrying the title, then the fence. */
const PROTECTED_SYNCED = `---\ntitle: Bank\n---\n${PROTECTED_BODY}`

const open: HeadlessGraph[] = []

/** The deps the tests vary; both backends accept them. */
type CommonDeps = Pick<HeadlessGraphDeps, 'embeddingModel'>

interface Backend {
    open(id: string, extra?: CommonDeps): Promise<HeadlessGraph>
    /** What to seed a protected page with, so that the store holds it as the app would. */
    protectedSeed: string
    /** What a read of that page's text returns on this backend. */
    protectedText: string
}

let clock = 1_700_000_000_000

const backends: Array<[string, Backend]> = [
    [
        'synced',
        {
            async open(id, extra = {}) {
                const relay = createLoopbackRelay()
                return openHeadlessGraph({
                    graphId: `${id}-${Math.floor(performance.now() * 1000)}`,
                    rootDocId: ROOT,
                    keyring: createGraphKeyring(id),
                    relayUrl: 'ws://loopback/sync',
                    token: fixedSyncToken('t'),
                    presenceName: 'Agent on test',
                    connect: relay.connect,
                    // No HTTP server stands behind the loopback relay, so the encrypted asset
                    // store cannot be reached; the filesystem store over a memory folder gives
                    // the tools a real AssetStore with the same contract, and the folder's
                    // listing stands for the server's.
                    assets: (() => {
                        const folder = createMemoryDirectoryAdapter({ now: () => (clock += 1000) })
                        return { store: createAssetStore(folder), identify: assetNameFromRef, list: () => listFolderFiles(folder) }
                    })(),
                    ...extra,
                })
            },
            // The block the app stores above the fence is identity, which the tools never
            // show: on both backends a read of the page is the fence alone.
            protectedSeed: PROTECTED_SYNCED,
            protectedText: PROTECTED_BODY,
        },
    ],
    [
        'folder',
        {
            open(id, extra = {}) {
                // The folder store adds the frontmatter block itself and the tools see the body
                // alone, so the seed is the fence and a read answers the fence.
                return openHeadlessFolder({
                    adapter: createMemoryDirectoryAdapter({ now: () => (clock += 1000) }),
                    name: id,
                    graphId: `${id}-${Math.floor(performance.now() * 1000)}`,
                    ...extra,
                })
            },
            protectedSeed: PROTECTED_BODY,
            protectedText: PROTECTED_BODY,
        },
    ],
]

describe.each(backends)('%s backend', (_name, backend) => {
const PROTECTED = backend.protectedSeed
const PROTECTED_TEXT = backend.protectedText

async function graph(id: string, extra: CommonDeps = {}): Promise<HeadlessGraph> {
    const g = await backend.open(id, extra)
    open.push(g)
    return g
}

/** A page with a body, as the app seeds one, then let the index catch up. */
async function seed(g: HeadlessGraph, title: string, body: string): Promise<void> {
    await g.store.createPage(title, body)
    await g.settle()
}

/** A document's text as the store holds it now: hydrated first, since a folder reads on open. */
async function text(g: HeadlessGraph, concept: string): Promise<string> {
    await g.store.whenReady(concept)
    return g.store.open(concept).getText()
}

async function indexed(g: HeadlessGraph, predicate: () => Promise<boolean> | boolean): Promise<void> {
    for (let i = 0; i < 100; i++) {
        if (await predicate()) return
        await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('index did not catch up')
}

afterEach(async () => {
    await Promise.all(open.splice(0).map((g) => g.dispose()))
})

async function rejectsWith(promise: Promise<unknown>, code: ToolError['code']): Promise<ToolError> {
    try {
        await promise
    } catch (error) {
        expect(error).toBeInstanceOf(ToolError)
        expect((error as ToolError).code).toBe(code)
        return error as ToolError
    }
    throw new Error(`expected a ToolError(${code})`)
}

describe('list_documents', () => {
    it('lists pages and journals with aliases, and leaves a protected page out, its name included', async () => {
        const g = await graph('g-list')
        await seed(g, 'Kanban', '- board')
        await g.store.setAliases('Kanban', ['Board'])
        await g.store.createJournal('2026-06-02', '- a day')
        await seed(g, 'Bank', PROTECTED)
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'bank' && c.protected))

        const result = await listDocuments(g)
        expect(result.total).toBe(2)
        expect(result.documents).toEqual([
            { concept: '2026-06-02', kind: 'journal', aliases: [] },
            { concept: 'Kanban', kind: 'page', aliases: ['Board'] },
        ])
        expect((await listDocuments(g, { kind: 'page' })).documents.map((d) => d.concept)).toEqual(['Kanban'])
        expect((await listDocuments(g, { kind: 'journal' })).documents.map((d) => d.concept)).toEqual(['2026-06-02'])
    })

    it('pages the list and never exceeds the cap', async () => {
        const g = await graph('g-list-page')
        for (const title of ['A', 'B', 'C']) await g.store.createPage(title, 'x')
        const first = await listDocuments(g, { limit: 2 })
        expect(first.documents.map((d) => d.concept)).toEqual(['A', 'B'])
        expect(first.hasMore).toBe(true)
        expect((await listDocuments(g, { offset: 2, limit: 2 })).hasMore).toBe(false)
        expect((await listDocuments(g, { limit: 10_000 })).documents).toHaveLength(3)
    })
})

describe('read_document', () => {
    it('returns the text by name, alias or the word today', async () => {
        const g = await graph('g-read')
        await seed(g, 'Kanban', '- board\n  - column')
        await g.store.setAliases('Kanban', ['Board'])
        await g.store.createJournal(todayISO(), '- morning')
        await g.settle()

        expect(await readDocument(g, 'kanban')).toMatchObject({ concept: 'Kanban', kind: 'page', text: '- board\n  - column', truncated: false })
        expect((await readDocument(g, 'Board')).concept).toBe('Kanban')
        expect(await readDocument(g, 'today')).toMatchObject({ concept: todayISO(), kind: 'journal', text: '- morning' })
    })

    it('reads a document longer than one answer to its end, a window at a time, numbered from the line each starts on', async () => {
        const g = await graph('g-read-long')
        // A drawing of 3,000 shapes: about 360,000 characters, so the block after it is past the cap.
        const shapes = Array.from({ length: 3000 }, (_, i) => `  {"id":"s${i}","type":"rectangle","x":${i},"y":0,"width":10,"height":10,"note":"${'a'.repeat(60)}"}`)
        const body = ['- [[Garden]]', '- ```excalidraw.drawing', ...shapes, '  ```', '- [[Kitchen]]', '  - [ ] water the beans'].join('\n')
        await seed(g, 'Plan', body)

        const windows = [await readDocument(g, 'Plan')]
        expect(windows[0]).toMatchObject({ truncated: true, offset: 0, startLine: 0 })
        expect(windows[0].text.endsWith('\n')).toBe(true)
        while (windows.at(-1)!.truncated) windows.push(await readDocument(g, 'Plan', { offset: windows.at(-1)!.nextOffset! }))
        expect(windows.map((w) => w.text).join('')).toBe(body)

        // The last window's lines are numbered as the whole document's are.
        const last = windows.at(-1)!
        const kitchen = last.startLine + last.text.split('\n').indexOf('- [[Kitchen]]')
        expect(body.split('\n')[kitchen]).toBe('- [[Kitchen]]')
        expect(last.nextOffset).toBeUndefined()

        // read_documents says where to go on too.
        const [many] = (await readDocuments(g, { concepts: ['Plan'] })).documents
        expect(many).toMatchObject({ truncated: true, nextOffset: windows[0].nextOffset })

        await rejectsWith(readDocument(g, 'Plan', { offset: body.length + 1 }), 'invalid_argument')
        await rejectsWith(readDocument(g, 'Plan', { offset: -1 }), 'invalid_argument')
    })

    it('answers a protected page, by its name or an alias, exactly as it answers a name nothing has', async () => {
        const g = await graph('g-read-protected')
        await seed(g, 'Bank', PROTECTED)
        await g.store.setAliases('Bank', ['Vault'])
        await g.settle()
        const missing = await rejectsWith(readDocument(g, 'Nope'), 'not_found')
        expect(missing.message).toBe('No document is named "Nope".')
        expect((await rejectsWith(readDocument(g, 'Bank'), 'not_found')).message).toBe('No document is named "Bank".')
        expect((await rejectsWith(readDocument(g, 'vault'), 'not_found')).message).toBe('No document is named "vault".')
    })

    it('leaves out a document holding encrypted text beside plain text, as the index does', async () => {
        // Not a Protected Document (protection is whole-document), but the index flags it and
        // Agent Chat leaves it out, so the Headless Client does too: the safer side.
        const g = await graph('g-read-fenced')
        await seed(g, 'Cellar', `- water the beans\n${PROTECTED_BODY}`)
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'cellar' && c.protected))
        await rejectsWith(readDocument(g, 'Cellar'), 'not_found')
        expect((await listDocuments(g)).documents).toEqual([])
    })
})

describe('search and backlinks', () => {
    it('finds documents by text and reports who links to a concept', async () => {
        const g = await graph('g-search')
        await seed(g, 'Physics', '- quantum mechanics is [[Maths]] in disguise')
        await seed(g, 'Maths', '- proofs')
        await indexed(g, async () => (await g.index.searchText('quantum', 0, 10)).groups.length > 0)

        const found = await search(g, { query: 'quantum' })
        expect(found.results.map((r) => r.concept)).toEqual(['Physics'])
        expect(found.results[0].hits[0].snippet).toContain('quantum')
        expect(found.total).toBe(1)

        const links = await backlinks(g, 'Maths')
        expect(links.sources.map((s) => s.concept)).toEqual(['Physics'])
        expect(links.sources[0].references[0]).toMatchObject({ kind: 'block', text: 'quantum mechanics is [[Maths]] in disguise' })
    })

    it('reports a document scoped by the concept as a title reference', async () => {
        // A page named `[[Maths]] Proofs` references Maths by its name alone (ADR 0083), which
        // is how an agent learns that a concept has documents under it before anything links.
        const g = await graph('g-scoped-backlinks')
        await seed(g, '[[Maths]] Proofs', '- by induction')
        await indexed(g, async () => (await g.index.backlinks('Maths')).length > 0)

        const links = await backlinks(g, 'Maths')
        expect(links.sources).toEqual([
            {
                concept: '[[Maths]] Proofs',
                kind: 'page',
                references: [{ kind: 'title', line: 0, breadcrumb: [], text: '[[Maths]] Proofs' }],
            },
        ])
    })

    it('answers backlinks to a protected page as to a name nothing links, and never names one as a source', async () => {
        const g = await graph('g-backlinks-protected')
        await seed(g, 'Bank', PROTECTED)
        // A protected page scoped by Maths references it by its name alone (ADR 0083).
        await seed(g, '[[Maths]] Secret', PROTECTED)
        await seed(g, 'Ledger', '- pay the [[Bank]] and read [[Maths]]')
        await indexed(g, async () => (await g.index.backlinks('Maths')).length === 2 && (await g.index.backlinks('Bank')).length === 1)

        expect(await backlinks(g, 'Bank')).toEqual({ concept: 'Bank', sources: [] })
        expect(await backlinks(g, 'Nope')).toEqual({ concept: 'Nope', sources: [] })
        // A plain document's text that names a protected page is that document's, so it stays.
        const maths = await backlinks(g, 'Maths')
        expect(maths.sources.map((s) => s.concept)).toEqual(['Ledger'])
        expect(maths.sources[0].references[0].text).toBe('pay the [[Bank]] and read [[Maths]]')
    })

    it('never answers with a document holding encrypted text, by words or by meaning', async () => {
        const g = await graph('g-search-fenced', { embeddingModel: () => Promise.resolve(fakeEmbeddingModel()) })
        await seed(g, 'Cellar', `- water the beans\n${PROTECTED_BODY}`)
        await seed(g, 'Garden', '- water the beans daily')
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'cellar' && c.protected) && g.index.conceptExists('Garden'))
        const semantic = await g.semantic()
        await semantic.build()

        expect((await search(g, { query: 'water beans' })).results.map((r) => r.concept)).toEqual(['Garden'])
        expect((await search(g, { query: 'water the beans', mode: 'semantic' })).results.map((r) => r.concept)).toEqual(['Garden'])
        const hybrid = await search(g, { query: 'water the beans', mode: 'hybrid' })
        expect(JSON.stringify(hybrid)).not.toContain('Cellar')
    })

    it('refuses an empty query', async () => {
        const g = await graph('g-search-empty')
        await rejectsWith(search(g, { query: '  ' }), 'invalid_argument')
    })

    it('refuses minus words alone, which leave out blocks but look for nothing, and reads them beside a word', async () => {
        const g = await graph('g-search-minus')
        await seed(g, 'Garden', '- water the beans')
        await seed(g, 'Kitchen', '- water the herbs')
        await indexed(g, async () => (await g.index.searchText('water', 0, 10)).groups.length === 2)

        await expect(search(g, { query: '-beans' })).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringContaining('add a word to search for') })
        await rejectsWith(search(g, { query: '-beans -"the herbs"', mode: 'hybrid' }), 'invalid_argument')
        expect((await search(g, { query: 'water -beans' })).results.map((r) => r.concept)).toEqual(['Kitchen'])
    })
    it('narrows text results by a Property Filter, and lists the matching documents on its own (ADR 0107)', async () => {
        const g = await graph('g-search-properties')
        await seed(g, 'Launch', '- the meeting plan')
        await seed(g, 'Soup', '- a meeting about soup')
        await setFrontmatter(g, { concept: 'Launch', patch: { status: 'Draft' } })
        await setFrontmatter(g, { concept: 'Soup', patch: { status: 'done' } })
        await indexed(g, async () => (await g.index.propertyKeys()).some((k) => k.key === 'status') && (await g.index.propertyMatch([{ key: 'status', value: 'done', prefix: false, negated: false }])).length === 1)

        const both = await search(g, { query: 'meeting' })
        expect(both.results.map((r) => r.concept).sort()).toEqual(['Launch', 'Soup'])

        const filtered = await search(g, { query: 'status:draft meeting' })
        expect(filtered.results.map((r) => r.concept)).toEqual(['Launch'])
        expect(filtered.total).toBe(1)

        const listed = await search(g, { query: '-status:draft' })
        expect(listed.results).toEqual([{ concept: 'Soup', kind: 'page', matches: 0, hits: [], properties: [] }])
        expect(listed.total).toBe(1)

        // A key no document carries stays words, so a URL is still a text search.
        expect((await search(g, { query: 'http://example.com' })).results).toEqual([])
    })
})

describe('tasks', () => {
    it('lists open tasks with their tags, filtered by concept', async () => {
        const g = await graph('g-tasks')
        await seed(g, 'Acme', '- [ ] #P1 #D-2026-07-01 Ship it\n- [x] Done already\n- [ ] #W Waiting on legal')
        await seed(g, 'Home', '- [ ] Buy milk')
        await indexed(g, async () => (await tasks(g)).total === 3)

        const all = await tasks(g)
        expect(all.tasks.map((t) => t.text)).toEqual(expect.arrayContaining(['#P1 #D-2026-07-01 Ship it', '#W Waiting on legal', 'Buy milk']))
        const acme = await tasks(g, { concept: 'Acme', priorities: [1] })
        expect(acme.tasks).toHaveLength(1)
        expect(acme.tasks[0]).toMatchObject({ concept: 'Acme', priority: 1, due: '2026-07-01', done: false })
        const done = await tasks(g, { statuses: ['done'] })
        expect(done.tasks.map((t) => t.text)).toEqual(['Done already'])
    })

    it('lists no task of a document holding encrypted text, and none for a protected name', async () => {
        const g = await graph('g-tasks-protected')
        await seed(g, 'Bank', PROTECTED)
        await seed(g, 'Cellar', `- [ ] water the beans\n${PROTECTED_BODY}`)
        await seed(g, 'Garden', '- [ ] water the [[Bank]] plants')
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'cellar' && c.protected) && g.index.conceptExists('Garden'))
        await indexed(g, async () => (await g.index.tasks({ concept: null, statuses: ['open'], priorities: [1, 2, 3, null], due: 'any', groupBy: 'document', today: todayISO() }, 0, 10)).total >= 1)

        expect((await tasks(g)).tasks.map((t) => t.concept)).toEqual(['Garden'])
        expect(await tasks(g, { concept: 'Bank' })).toEqual({ tasks: [], total: 0, hasMore: false })
        expect(await tasks(g, { concept: 'Cellar' })).toEqual({ tasks: [], total: 0, hasMore: false })
    })

    // A Lane Reference: one lane of a Kanban board, handed to an agent to work through. It lists
    // what the board's lane shows: the board's concept (or every task) and the lane's status, every
    // priority and every due date.
    it('says which task a listed subtask sits under, what it counts, and lists as the board does when asked (ADR 0174)', async () => {
        const g = await graph('g-task-board')
        await seed(g, 'Shed', '- Notes\n  - [ ] Build the shed\n    - [x] Cut the timber\n    - [ ] Fix the roof\n- [ ] Buy milk')
        await indexed(g, async () => (await tasks(g, { statuses: ['open', 'done'] })).total === 4)

        const listed = await tasks(g, { concept: 'Shed', statuses: ['open', 'done'] })
        const byText = (text: string) => listed.tasks.find((t) => t.text === text)
        expect(byText('Fix the roof')?.parentTask).toEqual({ text: 'Build the shed', line: 1 })
        expect(byText('Build the shed')).toMatchObject({ parentTask: null, subtasks: { done: 1, total: 2 } })

        const board = await tasks(g, { concept: 'Shed', statuses: ['open', 'done'], board: true })
        expect(board.tasks.map((t) => t.text).sort()).toEqual(['Build the shed', 'Buy milk'])
        expect(board.total).toBe(2)
    })

    it('lists a lane reference as the board shows the lane, without the subtasks of its cards (ADR 0174)', async () => {
        const g = await graph('g-lane-board')
        await seed(g, 'Shed', '- [ ] #D Build the shed\n  - [ ] #D Fix the roof')
        await indexed(g, async () => (await tasks(g, { statuses: ['doing'] })).total === 2)
        const lane = await tasks(g, { reference: `etherpk:${at(g)}/k/Shed#lane=doing` })
        expect(lane.tasks.map((t) => t.text)).toEqual(['#D Build the shed'])
    })

    it("lists a Kanban lane's tasks from a lane reference, the whole copied text or its etherpk: address", async () => {
        const g = await graph('g-lane')
        await seed(g, 'Kitchen Garden', '- [ ] #D #P1 water the beans\n- [ ] #D #D-2026-07-01 weed the rows\n- [ ] dig the bed')
        await seed(g, 'Shed', '- [ ] #D oil the hinge\n- Notes on [[Kitchen Garden]]\n  - [ ] #D sharpen the hoe')
        await indexed(g, async () => (await tasks(g, { statuses: ['doing'] })).total === 4)

        const copied = [
            `EtherPK Kanban lane from the graph "Home" (${g.graphId})`,
            'Board: Kitchen Garden',
            'Lane: Doing (3 tasks)',
            `Reference: etherpk:${at(g)}/k/Kitchen%20Garden#lane=doing`,
            'This is not a web address.',
        ].join('\n\n')
        const lane = await tasks(g, { reference: copied })
        expect(lane.tasks.map((t) => t.text).sort()).toEqual(['#D #D-2026-07-01 weed the rows', '#D #P1 water the beans', '#D sharpen the hoe'])

        const whole = await tasks(g, { reference: `etherpk:${at(g)}/kanban#lane=doing` })
        expect(whole.total).toBe(4)
        // The rest of the filter still narrows it.
        expect((await tasks(g, { reference: copied, priorities: [1] })).tasks.map((t) => t.text)).toEqual(['#D #P1 water the beans'])
    })

    it("refuses a lane reference that is no reference, that conflicts with the filter, or is another graph's", async () => {
        const g = await graph('g-lane-refused')
        await rejectsWith(tasks(g, { reference: 'the Doing lane' }), 'invalid_argument')
        await rejectsWith(tasks(g, { reference: `etherpk:${at(g)}/k/Garden#lane=doing`, statuses: ['open'] }), 'invalid_argument')
        await rejectsWith(tasks(g, { reference: `etherpk:${at(g)}/k/Garden#lane=doing`, concept: 'Shed' }), 'invalid_argument')
        const other = g.backend.kind === 'synced' ? '/graph/sync/another-graph' : '/graph/folder/another-folder'
        await rejectsWith(tasks(g, { reference: `etherpk:${other}/k/Garden#lane=doing` }), 'other_graph')
        // The shape before ADR 0192 carried an id: a synced graph's is checked, a folder's cannot be.
        const old = 'etherpk:/g/another-graph/k/Garden#lane=doing'
        if (g.backend.kind === 'synced') await rejectsWith(tasks(g, { reference: old }), 'other_graph')
        else expect((await tasks(g, { reference: old })).total).toBe(0)
    })
})

describe('edit_document', () => {
    it('replaces one exact occurrence and settles with the relay', async () => {
        const g = await graph('g-edit')
        await seed(g, 'Kanban', '- board\n- backlog')
        const result = await editDocument(g, { concept: 'Kanban', old: '- backlog', new: '- backlog\n  - triage' })
        expect(result).toEqual({ concept: 'Kanban', replaced: 9, inserted: 20 })
        expect(await text(g, 'Kanban')).toBe('- board\n- backlog\n  - triage')
    })

    it('normalises the replacement onto the two-space grid', async () => {
        const g = await graph('g-edit-grid')
        await seed(g, 'Kanban', '- board')
        await editDocument(g, { concept: 'Kanban', old: '- board', new: '- board\n    - four-space child' })
        expect(await text(g, 'Kanban')).toBe('- board\n  - four-space child')
    })

    it('keeps the nesting of a replacement that starts on an indented line', async () => {
        const g = await graph('g-edit-nested')
        await seed(g, 'Garden', '- Beds\n  - [ ] water the beans\n  - [ ] weed\n- Kitchen')
        const replacement = '  - [x] #A weed\n    - done in the rain'
        const result = await editDocument(g, { concept: 'Garden', old: '  - [ ] weed', new: replacement })
        expect(result.inserted).toBe(replacement.length)
        expect(await text(g, 'Garden')).toBe('- Beds\n  - [ ] water the beans\n  - [x] #A weed\n    - done in the rain\n- Kitchen')
    })

    it('puts an over-nested line one level under its parent in the page', async () => {
        const g = await graph('g-edit-nested-grid')
        await seed(g, 'Garden', '- Beds\n  - weed')
        await editDocument(g, { concept: 'Garden', old: 'weed', new: 'weed\n        - by hand' })
        expect(await text(g, 'Garden')).toBe('- Beds\n  - weed\n    - by hand')
    })

    it('leaves lines written inside a fenced block as they are', async () => {
        const g = await graph('g-edit-fence')
        await seed(g, 'Garden', '- Beds\n  ```\n  plan\n  ```')
        await editDocument(g, { concept: 'Garden', old: '  plan', new: '  plan\n      - not a bullet' })
        expect(await text(g, 'Garden')).toBe('- Beds\n  ```\n  plan\n      - not a bullet\n  ```')
    })

    it('writes the replacement as sent under lines that are off the grid', async () => {
        const g = await graph('g-edit-off-grid')
        await seed(g, 'Garden', '- Beds\n    - weed\n    - water')
        await editDocument(g, { concept: 'Garden', old: '    - water', new: '    - water\n        - the beans' })
        expect(await text(g, 'Garden')).toBe('- Beds\n    - weed\n    - water\n        - the beans')
    })

    it('refuses an absent or ambiguous anchor, and a protected page', async () => {
        const g = await graph('g-edit-refuse')
        await seed(g, 'Kanban', '- a\n- a')
        await seed(g, 'Bank', PROTECTED)
        await rejectsWith(editDocument(g, { concept: 'Kanban', old: '- z', new: '- y' }), 'no_match')
        await rejectsWith(editDocument(g, { concept: 'Kanban', old: '- a', new: '- y' }), 'ambiguous_match')
        await rejectsWith(editDocument(g, { concept: 'Kanban', old: '', new: '- y' }), 'invalid_argument')
        // Frontmatter included: the title line is cleartext but is not the agent's to change.
        await rejectsWith(editDocument(g, { concept: 'Bank', old: 'title: Bank', new: 'title: Vault' }), 'protected_document')
        expect(await text(g, 'Kanban')).toBe('- a\n- a')
    })
})

describe('append_document', () => {
    it('appends to a page on a new line and creates a journal entry for a day', async () => {
        const g = await graph('g-append')
        await seed(g, 'Log', '- one')
        expect(await appendDocument(g, { concept: 'Log', text: '- two' })).toEqual({ concept: 'Log', created: false })
        expect(await text(g, 'Log')).toBe('- one\n- two\n')

        expect(await appendDocument(g, { concept: 'today', text: '- from the agent' })).toEqual({ concept: todayISO(), created: true })
        expect(await text(g, todayISO())).toBe('- from the agent\n')
        expect(await appendDocument(g, { concept: '2026-06-02', text: '- past' })).toEqual({ concept: '2026-06-02', created: true })
    })

    it('keeps the nesting of appended text that starts on an indented line', async () => {
        const g = await graph('g-append-nested')
        await seed(g, 'Garden', '- Beds\n  - water the beans\n')
        await appendDocument(g, { concept: 'Garden', text: '  - weed\n      - by hand' })
        expect(await text(g, 'Garden')).toBe('- Beds\n  - water the beans\n  - weed\n    - by hand\n')
    })

    it('does not invent a page: an unknown name that is not a day is not_found', async () => {
        const g = await graph('g-append-missing')
        const error = await rejectsWith(appendDocument(g, { concept: 'Nope', text: '- x' }), 'not_found')
        expect(error.message).toContain('create_page')
        await rejectsWith(appendDocument(g, { concept: 'today', text: '   ' }), 'invalid_argument')
    })

    it('refuses a protected page', async () => {
        const g = await graph('g-append-protected')
        await seed(g, 'Bank', PROTECTED)
        await rejectsWith(appendDocument(g, { concept: 'Bank', text: '- x' }), 'protected_document')
        expect(await text(g, 'Bank')).toBe(PROTECTED_TEXT)
    })
})

describe('create_page', () => {
    it('creates a page with a normalised body and refuses a taken name, alias or calendar day', async () => {
        const g = await graph('g-create')
        expect(await createPage(g, { title: 'Plan', text: '- top\n    - nested' })).toEqual({ concept: 'Plan', created: true })
        expect(await text(g, 'Plan')).toBe('- top\n  - nested')
        await g.store.setAliases('Plan', ['Roadmap'])

        await rejectsWith(createPage(g, { title: 'plan' }), 'already_exists')
        await rejectsWith(createPage(g, { title: 'Roadmap' }), 'already_exists')
        await rejectsWith(createPage(g, { title: '2026-06-02' }), 'invalid_argument')
        await rejectsWith(createPage(g, { title: '  ' }), 'invalid_argument')
    })

    it('refuses the name of a protected page as protected_document, so no second page takes it', async () => {
        const g = await graph('g-create-protected')
        await seed(g, 'Bank', PROTECTED)
        await g.store.setAliases('Bank', ['Vault'])
        await g.settle()
        await rejectsWith(createPage(g, { title: 'bank' }), 'protected_document')
        await rejectsWith(createPage(g, { title: 'Vault' }), 'protected_document')
        expect(await text(g, 'Bank')).toBe(PROTECTED_TEXT)
    })
})

describe('templates (ADR 0144)', () => {
    async function template(g: HeadlessGraph, title: string, body: string): Promise<void> {
        await seed(g, title, body)
        await setFrontmatter(g, { concept: title, patch: { template: true } })
    }

    it('create_page starts a page from a Template, its variables filled in for the new page', async () => {
        const g = await graph('g-template-create')
        await template(g, 'Meeting', '- Notes on [[{{title}}]] from {{date}}{{cursor}}\n  - [ ] send the minutes')
        expect(await createPage(g, { title: 'Kitchen Sync', template: 'meeting', text: '- extra' })).toEqual({ concept: 'Kitchen Sync', created: true })
        expect((await readDocument(g, 'Kitchen Sync')).text).toBe(`- Notes on [[Kitchen Sync]] from [[${todayISO()}]]\n  - [ ] send the minutes\n- extra`)
    })

    it('append_document fills a journal day with that day, from a Template alone', async () => {
        const g = await graph('g-template-append')
        await template(g, 'Meeting', '- Notes from [[{{date}}]]')
        expect(await appendDocument(g, { concept: '2026-06-02', template: 'Meeting' })).toEqual({ concept: '2026-06-02', created: true })
        expect(await text(g, '2026-06-02')).toBe('- Notes from [[2026-06-02]]\n')
        await appendDocument(g, { concept: '2026-06-02', template: 'Meeting', text: '- and more' })
        expect(await text(g, '2026-06-02')).toBe('- Notes from [[2026-06-02]]\n- Notes from [[2026-06-02]]\n- and more\n')
    })

    it('refuses a page that is not a Template, a missing one, and an append with nothing to add', async () => {
        const g = await graph('g-template-refusals')
        await seed(g, 'Plain', '- x')
        const error = await rejectsWith(createPage(g, { title: 'New', template: 'Plain' }), 'invalid_argument')
        expect(error.message).toContain('template: true')
        await rejectsWith(appendDocument(g, { concept: 'today', template: 'Nowhere' }), 'invalid_argument')
        await rejectsWith(appendDocument(g, { concept: 'today' }), 'invalid_argument')
    })

    it('rewrites a link inside a Template when the page it names is renamed', async () => {
        // The index keeps a Template's links for exactly this: on a synced graph a rename rewrites
        // only the documents the index says link to the old name.
        const g = await graph('g-template-rename')
        await seed(g, 'Garden', '- beds')
        await template(g, 'Meeting', '- about [[Garden]]')
        await indexed(g, async () => (await g.index.backlinks('Garden')).length === 1)
        const result = await rename(g, { from: 'Garden', to: 'Allotment' })
        expect(result.rewrittenDocuments).toEqual(['Meeting'])
        expect((await readDocument(g, 'Meeting')).text).toBe('- about [[Allotment]]')
    })

    it('reports only a Template’s name among backlinks, never its body', async () => {
        const g = await graph('g-template-backlinks')
        await seed(g, 'Garden', '- beds')
        await template(g, 'Meeting', '- about [[Garden]]')
        await seed(g, 'Kitchen', '- see [[Garden]]')
        await indexed(g, async () => (await g.index.backlinks('Garden')).length === 2)
        expect((await backlinks(g, 'Garden')).sources.map((s) => s.concept)).toEqual(['Kitchen'])
    })
})

// A Mind Map's page ends with its Mind Map Block (ADR 0238), where the map writes its records. An
// append goes above the block, as a line the map adds does, so the block stays last on the page.
describe('append_document on a Mind Map', () => {
    const OUTLINE = '- Beans ^k3j9a\n  - Peas\n- Shed ^w9x3f'
    const BLOCK = '```mindmap.map\n- {map: 1, layout: right}\n- {place: k3j9a, v: 2, px: 620, py: 240}\n- {link: e4h8s, v: 1, from: k3j9a, to: w9x3f, label: carry}\n```'
    /** The block's records as the map reads them, by key. */
    const records = (body: string) => [...(readMapBlock(body.split('\n'))?.records ?? [])]

    it('writes the text above the Mind Map Block, which stays last and reads as it did', async () => {
        const g = await graph('g-append-map')
        const before = `${OUTLINE}\n\n${BLOCK}`
        await seed(g, 'Garden', before)
        expect(await appendDocument(g, { concept: 'Garden', text: '- Carrots\n    - Hoe' })).toEqual({ concept: 'Garden', created: false })
        const after = await text(g, 'Garden')
        expect(after).toBe(`${OUTLINE}\n- Carrots\n  - Hoe\n\n${BLOCK}`)
        expect(records(before)).toHaveLength(3)
        expect(records(after)).toEqual(records(before))
    })

    it('keeps the line break a page ends with', async () => {
        const g = await graph('g-append-map-trailing')
        await seed(g, 'Garden', `${OUTLINE}\n\n${BLOCK}\n`)
        await appendDocument(g, { concept: 'Garden', text: '- Carrots' })
        expect(await text(g, 'Garden')).toBe(`${OUTLINE}\n- Carrots\n\n${BLOCK}\n`)
    })

    it('leaves one blank line above the block, when it had none and when the text ends with line breaks', async () => {
        const g = await graph('g-append-map-blank')
        await seed(g, 'Garden', `${OUTLINE}\n${BLOCK}`)
        await appendDocument(g, { concept: 'Garden', text: '- Carrots\n\n' })
        expect(await text(g, 'Garden')).toBe(`${OUTLINE}\n- Carrots\n\n${BLOCK}`)
        await appendDocument(g, { concept: 'Garden', text: '- Leeks\n' })
        expect(await text(g, 'Garden')).toBe(`${OUTLINE}\n- Carrots\n- Leeks\n\n${BLOCK}`)
    })

    it('nests an indented first line under the last block of the outline', async () => {
        const g = await graph('g-append-map-nested')
        await seed(g, 'Garden', `${OUTLINE}\n\n${BLOCK}`)
        await appendDocument(g, { concept: 'Garden', text: '  - Hoe\n      - oiled' })
        expect(await text(g, 'Garden')).toBe(`${OUTLINE}\n  - Hoe\n    - oiled\n\n${BLOCK}`)
    })

    it('writes a Template and the text above the block', async () => {
        const g = await graph('g-append-map-template')
        await seed(g, 'Meeting', '- Notes on [[{{title}}]]{{cursor}}\n  - [ ] send the minutes')
        await setFrontmatter(g, { concept: 'Meeting', patch: { template: true } })
        const before = `${OUTLINE}\n\n${BLOCK}\n`
        await seed(g, 'Garden', before)
        await appendDocument(g, { concept: 'Garden', template: 'Meeting', text: '- and more' })
        const after = await text(g, 'Garden')
        expect(after).toBe(`${OUTLINE}\n- Notes on [[Garden]]\n  - [ ] send the minutes\n- and more\n\n${BLOCK}\n`)
        expect(records(after)).toEqual(records(before))
    })

    it('writes above the first block of a page that holds two, and on a page that holds only a block', async () => {
        const g = await graph('g-append-map-two')
        const second = '```mindmap.map\n- {place: w9x3f, v: 1, px: 40, py: 80}\n```'
        const before = `${OUTLINE}\n\n${BLOCK}\n\n${second}`
        await seed(g, 'Garden', before)
        await appendDocument(g, { concept: 'Garden', text: '- Carrots' })
        const after = await text(g, 'Garden')
        expect(after).toBe(`${OUTLINE}\n- Carrots\n\n${BLOCK}\n\n${second}`)
        expect(records(after)).toEqual(records(before))

        await seed(g, 'Shed', BLOCK)
        await appendDocument(g, { concept: 'Shed', text: '- Hoe' })
        expect(await text(g, 'Shed')).toBe(`- Hoe\n\n${BLOCK}`)
    })

    it('appends at the end of a page with no Mind Map Block, whatever other fenced block it ends with', async () => {
        const g = await graph('g-append-map-none')
        await seed(g, 'Kitchen', '- Beans\n\n```js\nplant()\n```')
        await appendDocument(g, { concept: 'Kitchen', text: '- Carrots' })
        expect(await text(g, 'Kitchen')).toBe('- Beans\n\n```js\nplant()\n```\n- Carrots\n')
        // The block's opening line quoted inside another fenced block is that block's text.
        await seed(g, 'Shed', '- Hoe\n\n````markdown\n```mindmap.map\n- {map: 1, layout: right}\n```\n````\n')
        await appendDocument(g, { concept: 'Shed', text: '- Rake' })
        expect(await text(g, 'Shed')).toBe('- Hoe\n\n````markdown\n```mindmap.map\n- {map: 1, layout: right}\n```\n````\n- Rake\n')
    })

    it('refuses text whose open fenced block would take in the Mind Map Block, and writes nothing', async () => {
        const g = await graph('g-append-map-refuse')
        const before = `${OUTLINE}\n\n${BLOCK}`
        await seed(g, 'Garden', before)
        // Four backticks and no closing line: the block's own three would not end it.
        const error = await rejectsWith(appendDocument(g, { concept: 'Garden', text: '- Carrots\n````\nrows' }), 'invalid_argument')
        expect(error.message).toContain('closing line')
        expect(await text(g, 'Garden')).toBe(before)
        // A fenced block the text closes is ordinary text above the map's.
        await appendDocument(g, { concept: 'Garden', text: '- Carrots\n  ````\n  rows\n  ````' })
        expect(await text(g, 'Garden')).toBe(`${OUTLINE}\n- Carrots\n  \`\`\`\`\n  rows\n  \`\`\`\`\n\n${BLOCK}`)
    })
})

describe('line endings (ADR 0112)', () => {
    it('writes line feeds only, whatever line endings the agent sent', async () => {
        const g = await graph('g-line-endings')
        await seed(g, 'Log', '- one')
        await editDocument(g, { concept: 'Log', old: '- one', new: '- one\r\n- two' })
        await appendDocument(g, { concept: 'Log', text: '- three\r- four' })
        expect(await text(g, 'Log')).toBe('- one\n- two\n- three\n- four\n')
        await createPage(g, { title: 'Win', text: '- a\r\n  - b' })
        expect(await text(g, 'Win')).toBe('- a\n  - b')
    })
})

describe('frontmatter', () => {
    it('reads the body as text and the block as data, on either backend', async () => {
        const g = await graph('g-frontmatter-read')
        await seed(g, 'Post', '- body line')
        await setFrontmatter(g, { concept: 'Post', patch: { public: true, publications: ['blog'], date: '2026-01-31', author: 'Sidney Jones' } })

        const read = await readDocument(g, 'Post')
        expect(read.text).toBe('- body line')
        expect(read.frontmatter).toEqual({ public: true, publications: ['blog'], date: '2026-01-31', author: 'Sidney Jones' })
        // What the store writes above the block for identity is not the agent's to see.
        expect(read.frontmatter).not.toHaveProperty('title')
        // The index strips the block too, so a hit's line is a line of the text returned.
        await indexed(g, async () => (await search(g, { query: 'body' })).results.length > 0)
        const hit = (await search(g, { query: 'body' })).results[0]!.hits[0]!
        expect(read.text.split('\n')[hit.line]).toContain('body line')
    })

    it('patches by merging: named keys change, null removes, the rest stays', async () => {
        const g = await graph('g-frontmatter-patch')
        await seed(g, 'Post', '- body')
        await setFrontmatter(g, { concept: 'Post', patch: { date: '2026-01-31', draft: true, tags: ['a', 'b'] } })
        const result = await setFrontmatter(g, { concept: 'Post', patch: { draft: null, author: 'Sidney Jones' } })
        expect(result.frontmatter).toEqual({ date: '2026-01-31', tags: ['a', 'b'], author: 'Sidney Jones' })
        expect((await readDocument(g, 'Post')).text).toBe('- body')
        // Body edits still anchor on the body, offsets translated past the block.
        await editDocument(g, { concept: 'Post', old: '- body', new: '- body edited' })
        expect((await readDocument(g, 'Post')).text).toBe('- body edited')
        expect((await readDocument(g, 'Post')).frontmatter).toEqual({ date: '2026-01-31', tags: ['a', 'b'], author: 'Sidney Jones' })
    })

    it('validates the publishing keys and refuses the keys other tools own', async () => {
        const g = await graph('g-frontmatter-refuse')
        await seed(g, 'Post', '- body')
        await rejectsWith(setFrontmatter(g, { concept: 'Post', patch: { title: 'Other' } }), 'identity_key')
        await rejectsWith(setFrontmatter(g, { concept: 'Post', patch: { aliases: ['x'] } }), 'identity_key')
        await rejectsWith(setFrontmatter(g, { concept: 'Post', patch: { publication: { id: 'blog' } } }), 'identity_key')
        await rejectsWith(setFrontmatter(g, { concept: 'Post', patch: { publications: ['Not An Id'] } }), 'invalid_argument')
        await rejectsWith(setFrontmatter(g, { concept: 'Post', patch: { public: 'yes' } }), 'invalid_argument')
        await rejectsWith(setFrontmatter(g, { concept: 'Nope', patch: { public: true } }), 'not_found')
        expect((await readDocument(g, 'Post')).frontmatter).toEqual({})

        // Public with nowhere to go keeps the key, written bare, as the prompt it is (ADR 0082,
        // ADR 0108): a bare key reads as null.
        expect((await setFrontmatter(g, { concept: 'Post', patch: { public: true, publications: [] } })).frontmatter).toEqual({ public: true, publications: null })
        // Not public, the empty list is removed rather than kept as a prompt.
        expect((await setFrontmatter(g, { concept: 'Post', patch: { public: false, publications: [] } })).frontmatter).toEqual({ public: false })
    })

    it('refuses a protected page', async () => {
        const g = await graph('g-frontmatter-protected')
        await seed(g, 'Bank', PROTECTED)
        await rejectsWith(setFrontmatter(g, { concept: 'Bank', patch: { public: true } }), 'protected_document')
    })

    it('create_page takes frontmatter under the same rules', async () => {
        const g = await graph('g-create-frontmatter')
        expect(await createPage(g, { title: 'Post', text: '- first', frontmatter: { public: true, publications: ['blog'], date: '2026-02-01' } })).toEqual({ concept: 'Post', created: true })
        const read = await readDocument(g, 'Post')
        expect(read.text).toBe('- first')
        expect(read.frontmatter).toEqual({ public: true, publications: ['blog'], date: '2026-02-01' })
        await rejectsWith(createPage(g, { title: 'Other', frontmatter: { title: 'x' } }), 'identity_key')
    })
})

describe('plan_rename and rename', () => {
    /** Physics with a scoped page and two documents linking to it, indexed. */
    async function physics(id: string): Promise<HeadlessGraph> {
        const g = await graph(id)
        await seed(g, 'Physics', '- the subject')
        await seed(g, '[[Physics]] Quantum', '- q')
        await seed(g, 'Notes', '- see [[Physics]] and [[[[Physics]] Quantum]]')
        await seed(g, 'Diary', '- read about [[physics]] today')
        await seed(g, 'Aside', '- unrelated')
        await indexed(g, async () => (await backlinks(g, 'Physics')).sources.length >= 3)
        return g
    }

    it('plans: cascade, referencing documents by name, no merge, and the protected count', async () => {
        const g = await physics('g-plan')
        await seed(g, 'Bank', PROTECTED)
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'bank' && c.protected))

        const plan = await planRename(g, { from: 'physics', to: 'Physical Science' })
        expect(plan.from).toBe('Physics')
        expect(plan.refusal).toBeNull()
        expect(plan.direct).toMatchObject({ from: 'Physics', to: 'Physical Science', hasDocument: true, merges: false })
        expect(plan.cascade.map((s) => s.to)).toEqual(['[[Physical Science]] Quantum'])
        expect(plan.referencingDocuments.sort()).toEqual(['Diary', 'Notes'])
        expect(plan.merges).toEqual([])
        expect(plan.protectedDocuments).toBe(1)
        await rejectsWith(planRename(g, { from: 'Nope', to: 'X' }), 'not_found')
    })

    it('rewrites every link by default, carries the scoped page, and names what it rewrote', async () => {
        const g = await physics('g-rename-rewrite')
        const result = await rename(g, { from: 'Physics', to: 'Physical Science' })
        expect(result).toMatchObject({ concept: 'Physical Science', strategy: 'rewrite', merged: 0 })
        expect(result.rewrittenDocuments.sort()).toEqual(['Diary', 'Notes'])
        expect(result.cascaded).toEqual([{ from: '[[Physics]] Quantum', to: '[[Physical Science]] Quantum' }])
        expect((await readDocument(g, 'Notes')).text).toBe('- see [[Physical Science]] and [[[[Physical Science]] Quantum]]')
        expect((await readDocument(g, 'Diary')).text).toBe('- read about [[Physical Science]] today')
        expect((await readDocument(g, 'Aside')).text).toBe('- unrelated')
        const names = (await listDocuments(g)).documents.map((d) => d.concept)
        expect(names).toContain('Physical Science')
        expect(names).toContain('[[Physical Science]] Quantum')
        expect(names).not.toContain('Physics')
        // No alias was added: the old name is gone from the graph.
        expect((await listDocuments(g)).documents.find((d) => d.concept === 'Physical Science')?.aliases).toEqual([])
    })

    it('with strategy alias, leaves the links and keeps the old name resolving', async () => {
        const g = await physics('g-rename-alias')
        const result = await rename(g, { from: 'Physics', to: 'Physical Science', strategy: 'alias' })
        expect(result.rewrittenDocuments).toEqual([])
        expect((await readDocument(g, 'Notes')).text).toContain('[[Physics]]')
        expect((await readDocument(g, 'Physics')).concept).toBe('Physical Science')
        expect((await listDocuments(g)).documents.find((d) => d.concept === 'Physical Science')?.aliases).toEqual(['Physics'])
    })

    it('refuses a merge until it is confirmed, then joins the documents', async () => {
        const g = await physics('g-rename-merge')
        await seed(g, 'Natural Philosophy', '- old name for it')
        const plan = await planRename(g, { from: 'Physics', to: 'Natural Philosophy' })
        expect(plan.merges).toEqual([{ from: 'Physics', into: 'Natural Philosophy' }])
        const refused = await rejectsWith(rename(g, { from: 'Physics', to: 'Natural Philosophy' }), 'merge_requires_confirmation')
        expect(refused.message).toContain('confirm_merge')
        expect((await listDocuments(g)).documents.map((d) => d.concept)).toContain('Physics')

        const result = await rename(g, { from: 'Physics', to: 'Natural Philosophy', confirm_merge: true })
        expect(result).toMatchObject({ concept: 'Natural Philosophy', merged: 1 })
        const joined = (await readDocument(g, 'Natural Philosophy')).text
        expect(joined).toContain('- old name for it')
        expect(joined).toContain('- the subject')
        expect((await listDocuments(g)).documents.map((d) => d.concept)).not.toContain('Physics')
    })

    it('carries an alias that names the concept as a scope, and reports it in the plan and the result', async () => {
        // ADR 0038, amended 2026-10-03: an alias is a concept string like a title, so a scope
        // rename moves it too, or the rewritten [[[[Physical Science]] lab]] would name nothing.
        const g = await physics('g-rename-scoped-alias')
        await seed(g, 'Lab', '- the lab')
        await setAliases(g, { concept: 'Lab', aliases: ['[[Physics]] lab'] })
        await seed(g, 'Visit', '- went to [[[[Physics]] lab]]')

        const plan = await planRename(g, { from: 'Physics', to: 'Physical Science' })
        expect(plan.aliases).toEqual([{ document: 'Lab', from: '[[Physics]] lab', to: '[[Physical Science]] lab' }])

        const result = await rename(g, { from: 'Physics', to: 'Physical Science' })
        expect(result.aliasesRewritten).toEqual(['Lab'])
        expect((await listDocuments(g)).documents.find((d) => d.concept === 'Lab')?.aliases).toEqual(['[[Physical Science]] lab'])
        expect((await readDocument(g, 'Visit')).text).toBe('- went to [[[[Physical Science]] lab]]')
        expect((await readDocument(g, '[[Physical Science]] lab')).concept).toBe('Lab')
    })

    it('refuses a rename whose alias rewrite would land on a name another document has', async () => {
        const g = await physics('g-rename-scoped-alias-taken')
        await seed(g, 'Lab', '- the lab')
        await setAliases(g, { concept: 'Lab', aliases: ['[[Physics]] lab'] })
        await seed(g, '[[Physical Science]] lab', '- another')
        const refused = await rejectsWith(rename(g, { from: 'Physics', to: 'Physical Science' }), 'invalid_argument')
        expect(refused.message).toContain('already a name of')
        expect((await listDocuments(g)).documents.find((d) => d.concept === 'Lab')?.aliases).toEqual(['[[Physics]] lab'])
    })

    it('a merge into a document a tool has read keeps the absorbed body', async () => {
        // On a folder graph every document a tool reads stays open, and a merge written to the
        // file alone was overwritten by the open buffer's next save (review, 2026-10-03).
        const g = await graph('g-rename-merge-read')
        await seed(g, 'Garden', '- Garden')
        await seed(g, '[[Garden]] y', '- absorbed body')
        await seed(g, '[[Orchard]] y', '- survivor')
        await readDocument(g, '[[Orchard]] y')
        await rename(g, { from: 'Garden', to: 'Orchard', strategy: 'alias', confirm_merge: true })
        const merged = (await readDocument(g, '[[Orchard]] y')).text
        expect(merged).toContain('- absorbed body')
        expect(merged).toContain('- survivor')
    })

    it('renames a concept that has no page by rewriting its links', async () => {
        const g = await graph('g-rename-pageless')
        await seed(g, 'Notes', '- see [[Physcis]]')
        await indexed(g, async () => (await backlinks(g, 'Physcis')).sources.length === 1)
        const result = await rename(g, { from: 'Physcis', to: 'Physics' })
        expect(result.rewrittenDocuments).toEqual(['Notes'])
        expect((await readDocument(g, 'Notes')).text).toBe('- see [[Physics]]')
    })

    it('refuses a journal entry, a protected page, an empty name and an unknown strategy', async () => {
        const g = await graph('g-rename-refuse')
        await g.store.createJournal('2026-06-02', '- a day')
        await seed(g, 'Bank', PROTECTED)
        await seed(g, 'Plain', '- p')
        await g.settle()
        await rejectsWith(rename(g, { from: '2026-06-02', to: 'Tuesday' }), 'invalid_argument')
        // A day is its journal entry's name (ADR 0056); a page never takes one.
        const toDay = await rejectsWith(rename(g, { from: 'Plain', to: '2026-06-03' }), 'invalid_argument')
        expect(toDay.message).toContain('“2026-06-03” is a date')
        await rejectsWith(rename(g, { from: 'Bank', to: 'Vault' }), 'protected_document')
        await rejectsWith(rename(g, { from: 'Plain', to: '  ' }), 'invalid_argument')
        await rejectsWith(rename(g, { from: 'Plain', to: 'Other', strategy: 'merge' as never }), 'invalid_argument')
        await rejectsWith(rename(g, { from: 'Nope', to: 'Other' }), 'not_found')
    })

    it('refuses a protected page as the new name, as protected_document', async () => {
        const g = await graph('g-rename-onto-protected')
        await seed(g, 'Bank', PROTECTED)
        await seed(g, 'Plain', '- p')
        await g.settle()
        await rejectsWith(planRename(g, { from: 'Plain', to: 'bank' }), 'protected_document')
        await rejectsWith(rename(g, { from: 'Plain', to: 'Bank', confirm_merge: true }), 'protected_document')
        expect(await text(g, 'Plain')).toBe('- p')
    })

    it('carries a protected scoped page along without naming it, and counts it instead', async () => {
        const g = await physics('g-rename-protected-cascade')
        await seed(g, '[[Physics]] Secret', PROTECTED)
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === '[[physics]] secret' && c.protected))

        const plan = await planRename(g, { from: 'Physics', to: 'Physical Science' })
        expect(plan.cascade.map((s) => s.from)).toEqual(['[[Physics]] Quantum'])
        expect(plan.protectedDocuments).toBe(1)
        expect(JSON.stringify(plan)).not.toContain('Secret')

        const result = await rename(g, { from: 'Physics', to: 'Physical Science' })
        expect(result.cascaded).toEqual([{ from: '[[Physics]] Quantum', to: '[[Physical Science]] Quantum' }])
        expect(JSON.stringify(result)).not.toContain('Secret')
        // The rename still moved it, as a person's rename would.
        expect(g.store.listDocuments().map((d) => d.concept)).toContain('[[Physical Science]] Secret')
    })
})

describe('set_aliases', () => {
    it('replaces the list, drops the document\'s own name and duplicates, and refuses a taken name', async () => {
        const g = await graph('g-aliases')
        await seed(g, 'Kanban', '- board')
        await seed(g, 'Scrum', '- sprints')
        await g.store.setAliases('Scrum', ['Sprints'])
        await g.settle()

        expect(await setAliases(g, { concept: 'Kanban', aliases: ['Board', ' board ', 'kanban', 'Cards'] })).toEqual({ concept: 'Kanban', aliases: ['Board', 'Cards'] })
        expect((await readDocument(g, 'cards')).concept).toBe('Kanban')

        const refused = await rejectsWith(setAliases(g, { concept: 'Kanban', aliases: ['Scrum'] }), 'name_taken')
        expect(refused.message).toContain('"Scrum"')
        await rejectsWith(setAliases(g, { concept: 'Kanban', aliases: ['sprints'] }), 'name_taken')
        // The refusal changed nothing.
        expect((await listDocuments(g)).documents.find((d) => d.concept === 'Kanban')?.aliases).toEqual(['Board', 'Cards'])

        expect(await setAliases(g, { concept: 'Kanban', aliases: [] })).toEqual({ concept: 'Kanban', aliases: [] })
        await rejectsWith(setAliases(g, { concept: 'Nope', aliases: ['x'] }), 'not_found')
    })

    it('refuses a protected page', async () => {
        const g = await graph('g-aliases-protected')
        await seed(g, 'Bank', PROTECTED)
        await rejectsWith(setAliases(g, { concept: 'Bank', aliases: ['Vault'] }), 'protected_document')
    })

    it('refuses a protected page\'s alias as an alias elsewhere, without naming the page', async () => {
        const g = await graph('g-aliases-protected-holder')
        await seed(g, 'Bank', PROTECTED)
        await g.store.setAliases('Bank', ['Vault'])
        await seed(g, 'Kanban', '- board')
        await g.settle()
        const refused = await rejectsWith(setAliases(g, { concept: 'Kanban', aliases: ['vault'] }), 'protected_document')
        expect(refused.message).not.toContain('Bank')
    })
})

describe('assets', () => {
    // A 1×1 PNG and a small text file, written to a temporary directory the tools read from.
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    async function files(): Promise<{ dir: string; png: string; txt: string }> {
        const dir = await mkdtemp(join(tmpdir(), 'etherpk-mcp-assets-'))
        const png = join(dir, 'Diagram One.png')
        const txt = join(dir, 'notes.txt')
        await writeFile(png, PNG)
        await writeFile(txt, 'plain text')
        return { dir, png, txt }
    }

    it('uploads a file, returns the markdown to embed, and reuses bytes the graph already holds', async () => {
        const g = await graph('g-assets-upload')
        const { png, txt } = await files()

        const image = await uploadAsset(g, { path: png })
        expect(image.reference).toMatch(/^\.\.\/assets\/diagram-one\..+\.png$/)
        expect(image).toMatchObject({ name: 'diagram-one.png', type: 'image/png', bytes: PNG.byteLength, width: 1, height: 1, reused: false })
        expect(image.markdown).toBe(`![diagram-one](${image.reference})`)

        const again = await uploadAsset(g, { path: png, name: 'Same Bytes.png' })
        expect(again.reused).toBe(true)
        expect(again.reference).toBe(image.reference)

        const text = await uploadAsset(g, { path: txt })
        expect(text.markdown).toBe(`[notes](${text.reference})`)
        expect(text.type).toBe('text/plain')
        expect(text).not.toHaveProperty('width')

        await rejectsWith(uploadAsset(g, { path: join(tmpdir(), 'no-such-file.png') }), 'invalid_argument')
    })

    it('refuses to upload a hidden file, a folder, or a link to either', async () => {
        const g = await graph('g-assets-refused')
        const { dir } = await files()
        await mkdir(join(dir, '.ssh'))
        await writeFile(join(dir, '.ssh', 'id_ed25519'), 'key')
        await symlink(join(dir, '.ssh', 'id_ed25519'), join(dir, 'key.png'))

        expect((await rejectsWith(uploadAsset(g, { path: join(dir, '.ssh', 'id_ed25519') }), 'invalid_argument')).message).toContain('hidden')
        await rejectsWith(uploadAsset(g, { path: join(dir, 'key.png') }), 'invalid_argument')
        await rejectsWith(uploadAsset(g, { path: dir }), 'invalid_argument')
    })

    it('writes a read asset only under the downloads directory', async () => {
        const g = await graph('g-assets-out-dir')
        const { dir, png } = await files()
        const image = await uploadAsset(g, { path: png })

        await rejectsWith(readAsset(g, { reference: image.reference, out_dir: join(dir, 'elsewhere') }), 'invalid_argument')
        await rejectsWith(readAsset(g, { reference: image.reference, out_dir: '../elsewhere' }), 'invalid_argument')
        const read = await readAsset(g, { reference: image.reference, out_dir: 'nested/out' })
        expect(read.path.startsWith(join(g.assets!.downloadsDir, 'nested', 'out'))).toBe(true)
        // What was read back out can go back in: the downloads directory is the graph's own.
        expect((await uploadAsset(g, { path: read.path })).reused).toBe(true)
    })

    it('serves and lists an asset before and after a document references it', async () => {
        const g = await graph('g-assets-reach')
        const { png } = await files()
        const image = await uploadAsset(g, { path: png })

        // No document names it yet: it is listed as unused, and read back all the same.
        const early = await readAsset(g, { reference: image.reference, out_dir: 'out' })
        expect(early.documents).toEqual([])
        expect(await readFile(early.path)).toEqual(PNG)
        expect((await listAssets(g)).assets).toEqual([
            expect.objectContaining({ reference: image.reference, name: 'diagram-one.png', type: 'image/png', kind: 'image', bytes: PNG.byteLength, documents: [], unused: true }),
        ])

        // Referenced from a page: listed once, with the page, and no longer unused.
        await seed(g, 'Post', `- see ${image.markdown}`)
        await indexed(g, async () => (await listAssets(g)).assets[0]?.documents.length === 1)
        const listed = await listAssets(g)
        expect(listed.assets).toEqual([expect.objectContaining({ reference: image.reference, name: 'diagram-one.png', type: 'image/png', kind: 'image', documents: ['Post'] })])
        expect(listed.assets[0]).not.toHaveProperty('unused')
        expect(listed.assets[0]!.bytes).toBe(PNG.byteLength)
        expect(Number.isNaN(Date.parse(listed.assets[0]!.added!))).toBe(false)
        expect((await listAssets(g, { concept: 'Post' })).assets.map((a) => a.reference)).toEqual([image.reference])
        const read = await readAsset(g, { reference: image.reference, out_dir: 'out' })
        expect(read.documents).toEqual([{ concept: 'Post', kind: 'page' }])
        expect(read.path).toBe(early.path) // same bytes, same file
        // The name alone is enough.
        expect((await readAsset(g, { reference: image.reference.split('/').pop()!, out_dir: 'out' })).path).toBe(early.path)
    })

    it('serves and lists an image a drawing names, with its size in pixels, which is how an agent places marks on it', async () => {
        const g = await graph('g-assets-drawing')
        const saved = await g.assets!.store.save({ name: 'garden-plan.png', bytes: new Uint8Array(PNG) as Uint8Array<ArrayBuffer>, type: 'image/png' })
        const line = JSON.stringify({ type: 'image', customData: { asset: saved.ref }, x: 0, y: 0, width: 200, height: 100 })
        await seed(g, 'Post', ['```excalidraw.drawing', '{"type":"excalidraw.drawing","version":1,"id":"k1"}', line, '```'].join('\n'))
        await indexed(g, async () => (await listAssets(g)).assets[0]?.documents.length === 1)
        expect((await listAssets(g)).assets).toEqual([expect.objectContaining({ reference: saved.ref, documents: ['Post'] })])
        const read = await readAsset(g, { reference: saved.ref, out_dir: 'out' })
        expect(read).toMatchObject({ width: 1, height: 1, documents: [{ concept: 'Post', kind: 'page' }] })
    })

    it('lets an agent add an image to a drawing by adding a line, leaving the lines already there', async () => {
        const g = await graph('g-assets-drawing-edit')
        const { png } = await files()
        const image = await uploadAsset(g, { path: png })
        const header = '{"type":"excalidraw.drawing","version":1,"id":"k1"}'
        const shape = '{"id":"r1","type":"rectangle","version":3,"versionNonce":7,"x":0,"y":0,"width":10,"height":10}'
        await seed(g, 'Post', ['Before', '```excalidraw.drawing', header, shape, '```', 'After'].join('\n'))
        const line = JSON.stringify({ type: 'image', customData: { asset: image.reference }, x: 0, y: 0, width: image.width, height: image.height })
        await editDocument(g, { concept: 'Post', old: shape, new: `${shape}\n${line}` })
        expect((await readDocument(g, 'Post')).text).toBe(['Before', '```excalidraw.drawing', header, shape, line, '```', 'After'].join('\n'))
    })

    it('lists and serves an asset no readable document references, marked unused', async () => {
        const g = await graph('g-assets-orphan')
        // Put bytes in the store behind the tools' back, as another device or a person would.
        const saved = await g.assets!.store.save({ name: 'pond-liner.png', bytes: new Uint8Array(PNG) as Uint8Array<ArrayBuffer>, type: 'image/png' })
        await seed(g, 'Post', '- nothing here')
        await indexed(g, async () => (await backlinks(g, 'Post')) !== undefined)

        expect((await listAssets(g)).assets).toEqual([expect.objectContaining({ reference: saved.ref, name: 'pond-liner.png', kind: 'image', documents: [], unused: true })])
        const read = await readAsset(g, { reference: saved.ref, out_dir: 'out' })
        expect(read.documents).toEqual([])
        expect(await readFile(read.path)).toEqual(PNG)
        // One document's listing is that document's files, never the unused ones.
        expect((await listAssets(g, { concept: 'Post' })).assets).toEqual([])
        await rejectsWith(readAsset(g, { reference: '../assets/never-added.00000000.png' }), 'asset_not_found')
        await rejectsWith(readAsset(g, { reference: 'https://example.com/x.png' }), 'invalid_argument')
        await rejectsWith(listAssets(g, { concept: 'Nope' }), 'not_found')
    })

    it('lists and serves a file a protected page references, and never names the page', async () => {
        const g = await graph('g-assets-in-protected')
        const saved = await g.assets!.store.save({ name: 'tenancy.png', bytes: new Uint8Array(PNG) as Uint8Array<ArrayBuffer>, type: 'image/png' })
        await seed(g, 'Bank', PROTECTED)
        await seed(g, 'Post', '- nothing here')
        await indexed(g, async () => (await backlinks(g, 'Post')) !== undefined)

        const listed = await listAssets(g)
        expect(listed.assets).toEqual([expect.objectContaining({ reference: saved.ref, documents: [], unused: true })])
        expect(JSON.stringify(listed)).not.toContain('Bank')
        const read = await readAsset(g, { reference: saved.ref, out_dir: 'out' })
        expect(read.documents).toEqual([])
        expect(JSON.stringify(read)).not.toContain('Bank')
    })

    it('answers the referenced files alone, and says so, when the files of the graph cannot be listed', async () => {
        const g = await graph('g-assets-not-listed')
        const { png } = await files()
        const image = await uploadAsset(g, { path: png })
        await g.assets!.store.save({ name: 'pond-liner.txt', bytes: new TextEncoder().encode('liner') as Uint8Array<ArrayBuffer>, type: 'text/plain' })
        await seed(g, 'Post', `- see ${image.markdown}`)
        await indexed(g, async () => (await listAssets(g)).assets.some((a) => a.documents.length === 1))
        const offline: HeadlessGraph = { ...g, assets: { ...g.assets!, list: () => Promise.reject(new Error('fetch failed')) } }

        const listed = await listAssets(offline)
        expect(listed.assets.map((a) => a.name)).toEqual(['diagram-one.png'])
        expect(listed.incomplete).toBe('The files of the graph could not be listed just now, so a file that no document references is missing from this answer.')
        expect(await listAssets(g)).not.toHaveProperty('incomplete')
    })

    it('answers a protected page\'s assets as a name nothing has', async () => {
        const g = await graph('g-assets-protected')
        await seed(g, 'Bank', PROTECTED)
        const refused = await rejectsWith(listAssets(g, { concept: 'Bank' }), 'not_found')
        expect(refused.message).toBe('No document is named "Bank".')
    })
})

describe('read_documents and journal ranges', () => {
    it('reads several at once, reporting a protected or unknown one in its place', async () => {
        const g = await graph('g-read-many')
        await seed(g, 'Alpha', '- a')
        await seed(g, 'Beta', '- b')
        await seed(g, 'Bank', PROTECTED)
        await g.store.setAliases('Beta', ['B'])
        await g.settle()

        const result = await readDocuments(g, { concepts: ['alpha', 'B', 'Bank', 'Nope'] })
        expect(result.documents).toEqual([
            expect.objectContaining({ concept: 'Alpha', text: '- a', frontmatter: {}, truncated: false }),
            expect.objectContaining({ concept: 'Beta', text: '- b' }),
            { concept: 'Bank', error: 'not_found', message: 'No document is named "Bank".' },
            { concept: 'Nope', error: 'not_found', message: expect.stringContaining('Nope') },
        ])
        await rejectsWith(readDocuments(g, { concepts: [] }), 'invalid_argument')
        await rejectsWith(readDocuments(g, { concepts: Array.from({ length: 21 }, (_, i) => `D${i}`) }), 'too_many')
    })

    it('lists the journal entries of a range of days', async () => {
        const g = await graph('g-journal-range')
        for (const day of ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-10']) await g.store.createJournal(day, `- ${day}`)
        await seed(g, 'Page', '- not a day')
        await g.settle()

        expect((await listDocuments(g, { from: '2026-06-02', to: '2026-06-03' })).documents.map((d) => d.concept)).toEqual(['2026-06-03', '2026-06-02'])
        expect((await listDocuments(g, { from: '2026-06-03' })).documents.map((d) => d.concept)).toEqual(['2026-06-10', '2026-06-03'])
        expect((await listDocuments(g, { to: '2026-06-01' })).documents.map((d) => d.concept)).toEqual(['2026-06-01'])
        await rejectsWith(listDocuments(g, { from: 'yesterday' }), 'invalid_argument')
    })
})

describe('set_task', () => {
    async function withTasks(id: string): Promise<HeadlessGraph> {
        const g = await graph(id)
        await seed(g, 'Plan', '- intro\n- [ ] #P2 write the plan\n  - [ ] #W #D-2026-07-01 wait for review\n- [x] done already')
        await indexed(g, async () => (await tasks(g, { concept: 'Plan', statuses: ['open', 'doing', 'waiting', 'done', 'cancelled'] })).total === 3)
        return g
    }

    it('changes status exclusively, sets and clears priority and dates, and reads back as the index does', async () => {
        const g = await withTasks('g-set-task')
        const listed = await tasks(g, { concept: 'Plan' })
        const write = listed.tasks.find((t) => t.text.endsWith('write the plan'))!
        expect(write.line).toBe(1)

        // `expect` as tasks returned it (tags included) or the bare text both pass the guard.
        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'doing', due: '2026-08-01' }, expect: write.text })).toMatchObject({ status: 'doing', priority: 2, due: '2026-08-01', changed: true })
        expect((await readDocument(g, 'Plan')).text.split('\n')[1]).toBe('- [ ] #P2 #D #D-2026-08-01 write the plan')

        // waiting replaces doing; the nested task keeps its indent and loses its due date.
        expect(await setTask(g, { concept: 'Plan', line: 2, changes: { status: 'doing', due: null } })).toMatchObject({ status: 'doing', due: null })
        expect((await readDocument(g, 'Plan')).text.split('\n')[2]).toBe('  - [ ] #D wait for review')

        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'cancelled', priority: null } })).toMatchObject({ status: 'cancelled', priority: null })
        expect((await readDocument(g, 'Plan')).text.split('\n')[1]).toBe('- [x] #C #D-2026-08-01 write the plan')

        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'open', priority: 1 } })).toMatchObject({ status: 'open', priority: 1 })
        expect((await readDocument(g, 'Plan')).text.split('\n')[1]).toBe('- [ ] #P1 #D-2026-08-01 write the plan')

        expect(await setTask(g, { concept: 'Plan', line: 3, changes: { status: 'open' } })).toMatchObject({ status: 'open', text: 'done already' })
        // The index follows: the task is open again.
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 3)
    })

    it('refuses a line that is not the task it was given, and never edits then', async () => {
        const g = await withTasks('g-set-task-moved')
        await rejectsWith(setTask(g, { concept: 'Plan', line: 0, changes: { status: 'done' } }), 'task_moved')
        await rejectsWith(setTask(g, { concept: 'Plan', line: 1, changes: { status: 'done' }, expect: 'something else' }), 'task_moved')
        await rejectsWith(setTask(g, { concept: 'Plan', line: 99, changes: { status: 'done' } }), 'task_moved')
        await rejectsWith(setTask(g, { concept: 'Plan', line: 1, changes: { due: 'next week' } }), 'invalid_argument')
        await rejectsWith(setTask(g, { concept: 'Plan', line: 1, changes: { priority: 4 as never } }), 'invalid_argument')
        expect((await readDocument(g, 'Plan')).text.split('\n')[1]).toBe('- [ ] #P2 write the plan')
        await seed(g, 'Bank', PROTECTED)
        await rejectsWith(setTask(g, { concept: 'Bank', line: 0, changes: { status: 'done' } }), 'protected_document')
    })

    it('ticks the tasks nested under a task moved to done, and unticks them when it is reopened', async () => {
        const g = await withTasks('g-set-task-nested')
        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'done' } })).toMatchObject({
            status: 'done',
            nested: [{ line: 2, text: '#W #D-2026-07-01 wait for review', done: true }],
        })
        expect((await readDocument(g, 'Plan')).text.split('\n').slice(1, 3)).toEqual(['- [x] #P2 write the plan', '  - [x] #W #D-2026-07-01 wait for review'])

        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'open' } })).toMatchObject({ nested: [{ line: 2, done: false }] })
        expect((await readDocument(g, 'Plan')).text.split('\n')[2]).toBe('  - [ ] #W #D-2026-07-01 wait for review')

        // Cancelling says nothing about whether the nested tasks are done.
        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'cancelled' } })).toMatchObject({ nested: [] })
        expect((await readDocument(g, 'Plan')).text.split('\n')[2]).toBe('  - [ ] #W #D-2026-07-01 wait for review')
    })

    it('archives the tasks nested under an archived task, and moves a task to test', async () => {
        const g = await withTasks('g-set-task-archive')
        expect(await setTask(g, { concept: 'Plan', line: 1, changes: { status: 'archived' } })).toMatchObject({
            status: 'archived',
            nested: [{ line: 2, text: '#A #D-2026-07-01 wait for review', done: true }],
        })
        expect((await readDocument(g, 'Plan')).text.split('\n').slice(1, 3)).toEqual(['- [x] #P2 #A write the plan', '  - [x] #A #D-2026-07-01 wait for review'])
        await indexed(g, async () => (await tasks(g, { concept: 'Plan', statuses: ['archived'] })).total === 2)

        expect(await setTask(g, { concept: 'Plan', line: 3, changes: { status: 'test' } })).toMatchObject({ status: 'test', text: '#T done already' })
        expect((await readDocument(g, 'Plan')).text.split('\n')[3]).toBe('- [ ] #T done already')
    })
})

// A Mind Map's bullets end with written ids (` ^w9x3f`, ADR 0238), which name them for the map and
// are none of their words: the index reads the page without them, so the tools that answer from it
// show none. On any other page the same letters are text.
describe('the written ids of a Mind Map', () => {
    const OUTLINE = '- Garden ^b2n6d\n  - [ ] #P1 Sharpen the spade ^w9x3f\n  - [ ] Mend the fence ^c6d2e ^f8g4h'

    /** A Mind Map and a page that is none, with the same outline, once the index has read both. */
    async function withMap(id: string): Promise<HeadlessGraph> {
        const g = await graph(id)
        await seed(g, 'Garden plan', OUTLINE)
        await setFrontmatter(g, { concept: 'Garden plan', patch: { mindmap: true } })
        await seed(g, 'Garden notes', OUTLINE)
        await indexed(g, async () => {
            const listed = await tasks(g)
            return listed.total === 4 && listed.tasks.filter((t) => t.concept === 'Garden plan').every((t) => !t.text.includes('^'))
        })
        return g
    }

    it('are left out of the tasks `tasks` lists, and kept on a page that is no Mind Map', async () => {
        const g = await withMap('g-map-tasks')
        const byLine = <T extends { line: number }>(list: T[]) => [...list].sort((a, b) => a.line - b.line)
        expect(byLine((await tasks(g, { concept: 'Garden plan' })).tasks).map((t) => [t.line, t.text, t.breadcrumb])).toEqual([
            [1, '#P1 Sharpen the spade', ['Garden']],
            [2, 'Mend the fence', ['Garden']],
        ])
        expect(byLine((await tasks(g, { concept: 'Garden notes' })).tasks).map((t) => [t.line, t.text, t.breadcrumb])).toEqual([
            [1, '#P1 Sharpen the spade ^w9x3f', ['Garden ^b2n6d']],
            [2, 'Mend the fence ^c6d2e ^f8g4h', ['Garden ^b2n6d']],
        ])
    })

    it('are not what a search finds a Mind Map by', async () => {
        const g = await withMap('g-map-search')
        await indexed(g, async () => (await search(g, { query: 'spade' })).results.length === 2)
        expect((await search(g, { query: 'w9x3f' })).results.map((result) => result.concept)).toEqual(['Garden notes'])
    })

    it('stay on the line when set_task changes a task by the text `tasks` listed', async () => {
        const g = await withMap('g-map-set-task')
        const spade = (await tasks(g, { concept: 'Garden plan' })).tasks.find((t) => t.text.endsWith('Sharpen the spade'))!
        const line = async () => (await readDocument(g, 'Garden plan')).text.split('\n')[spade.line]

        // `expect` as `tasks` listed it, as the bare words, and as the line holds it all pass the guard.
        expect(await setTask(g, { concept: 'Garden plan', line: spade.line, expect: spade.text, changes: { status: 'doing' } })).toMatchObject({ status: 'doing', changed: true })
        expect(await line()).toBe('  - [ ] #P1 #D Sharpen the spade ^w9x3f')
        expect(await setTask(g, { concept: 'Garden plan', line: spade.line, expect: 'Sharpen the spade', changes: { status: 'open' } })).toMatchObject({ status: 'open', changed: true })
        expect(await setTask(g, { concept: 'Garden plan', line: spade.line, expect: '#P1 Sharpen the spade ^w9x3f', changes: { priority: 2 } })).toMatchObject({ priority: 2 })
        expect(await line()).toBe('  - [ ] #P2 Sharpen the spade ^w9x3f')
        await rejectsWith(setTask(g, { concept: 'Garden plan', line: spade.line, expect: 'Mend the fence', changes: { status: 'done' } }), 'task_moved')

        // The reference `tasks` gave finds the task too.
        expect(await setTask(g, { reference: spade.reference, changes: { status: 'done' } })).toMatchObject({ line: spade.line, status: 'done' })
        expect(await line()).toBe('  - [x] #P2 Sharpen the spade ^w9x3f')
    })
})

// A Task Reference (ADR 0114): a task handed to an agent by position and words, found again after
// lines are added above it and its tags change, and never acted on when its words no longer match.
describe('task references', () => {
    async function withTask(id: string): Promise<{ g: HeadlessGraph; reference: string }> {
        const g = await graph(id)
        await seed(g, 'Plan', '# Launch\n- Call with [[Acme]]\n  - [ ] #P1 Send the quote\n    - pricing from March\n- [ ] Book the train')
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 2)
        const listed = await tasks(g, { concept: 'Plan' })
        const reference = listed.tasks.find((t) => t.text.endsWith('Send the quote'))!.reference
        return { g, reference }
    }

    it('comes with every task listed, as an etherpk: reference naming its document, line and words', async () => {
        const { g, reference } = await withTask('g-ref-list')
        expect(reference).toMatch(new RegExp(`^etherpk:${at(g)}/d/Plan#task=2-[0-9a-f]{12}$`))
    })

    it('lists the subtasks at any depth with what changes them, and none for a task with none (ADR 0174)', async () => {
        const g = await graph('g-ref-subtasks')
        await seed(g, 'Shed', '- [ ] #P1 Build the shed\n  - measure the floor\n  - [x] Cut the timber\n    - [ ] #D Sharpen the saw\n  - ```\n    - [ ] not a task\n    ```\n- [ ] Buy milk')
        await indexed(g, async () => (await tasks(g, { concept: 'Shed' })).total === 3)
        const listed = await tasks(g, { concept: 'Shed', statuses: ['open', 'doing', 'done'] })
        const reference = (text: string) => listed.tasks.find((t) => t.text === text)!.reference

        const shed = await readTask(g, { reference: reference('#P1 Build the shed') })
        expect(shed.subtasks).toEqual([
            { text: 'Cut the timber', status: 'done', line: 2, depth: 1, reference: reference('Cut the timber') },
            { text: '#D Sharpen the saw', status: 'doing', line: 3, depth: 2, reference: reference('#D Sharpen the saw') },
        ])
        expect((await readTask(g, { reference: reference('Buy milk') })).subtasks).toEqual([])

        // Each one's reference is one set_task takes.
        await setTask(g, { reference: shed.subtasks[1].reference, changes: { status: 'done' } })
        expect((await readDocument(g, 'Shed')).text).toContain('- [x] Sharpen the saw')
    })

    it('is read from the text Copy agent instruction writes, and from the web address an earlier version wrote', async () => {
        const { g, reference } = await withTask('g-ref-forms')
        const copied = ['EtherPK task from the graph "Work" (g)', 'Task: Send the quote', `Reference: ${reference}`, 'This is not a web address.'].join('\n\n')
        expect(await readTask(g, { reference: copied })).toMatchObject({ line: 2, text: '#P1 Send the quote' })
        expect(await readTask(g, { reference: `Send the quote\nhttps://app.example.com${reference.slice('etherpk:'.length)}` })).toMatchObject({ line: 2 })
    })

    it('lists the Free Tags of each task, wherever they are written, and leaves its text as written', async () => {
        const g = await graph('g-free-tags')
        await seed(g, 'Plan', '- [ ] #bug #P1 Fix the gate #needs-oil\n- [ ] Book the train')
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 2)
        const listed = await tasks(g, { concept: 'Plan' })
        expect(listed.tasks.map((t) => [t.text, t.priority, t.freeTags])).toEqual([
            ['#bug #P1 Fix the gate #needs-oil', 1, ['bug', 'needs-oil']],
            ['Book the train', null, []],
        ])
        expect(await readTask(g, { reference: listed.tasks[0].reference })).toMatchObject({ text: '#bug #P1 Fix the gate #needs-oil', priority: 1, freeTags: ['bug', 'needs-oil'] })
    })

    it('gives the task\'s text with its tags, as tasks lists it, set_task answers it and the line holds it', async () => {
        const g = await graph('g-ref-text-tags')
        await seed(g, 'Plan', '- [ ] #P2 #W #D-2026-07-01 Paint the fence #garden\n- [ ] Book the train')
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 2)
        const listed = (await tasks(g, { concept: 'Plan' })).tasks[0]
        const read = await readTask(g, { reference: listed.reference })
        expect(read.text).toBe('#P2 #W #D-2026-07-01 Paint the fence #garden')
        expect(read.text).toBe(listed.text)
        // The text finds the task's line, so an agent can edit it or pass it back as expect.
        expect((await readDocument(g, 'Plan')).text.split('\n')[read.line]).toBe(`- [ ] ${read.text}`)
        const changed = await setTask(g, { concept: 'Plan', line: read.line, expect: read.text, changes: { status: 'doing' } })
        expect(changed.text).toBe('#P2 #D #D-2026-07-01 Paint the fence #garden')
        expect((await readTask(g, { reference: changed.reference })).text).toBe(changed.text)
    })

    it('lists the assets the task and its detail show, so an agent can look at them', async () => {
        const g = await graph('g-ref-assets')
        await seed(
            g,
            'Plan',
            '- [ ] Paint the shed ![colour](../assets/colour.webp)\n  - before\n    ![shed|400](../assets/shed.webp)\n  - ![colour](../assets/colour.webp)\n- [ ] Book the train ![map](../assets/map.webp)',
        )
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 2)
        const reference = (await tasks(g, { concept: 'Plan' })).tasks.find((t) => t.text.startsWith('Paint'))!.reference
        expect((await readTask(g, { reference })).assets).toEqual(['../assets/colour.webp', '../assets/shed.webp'])
    })

    it('reads the task with what is above it and what is nested under it', async () => {
        const { g, reference } = await withTask('g-ref-read')
        expect(await readTask(g, { reference: `Send the quote\n${reference}` })).toMatchObject({
            concept: 'Plan',
            line: 2,
            text: '#P1 Send the quote',
            status: 'open',
            priority: 1,
            breadcrumb: ['Launch', 'Call with [[Acme]]'],
            detail: '    - pricing from March',
            foundBy: 'at_line',
            reference,
        })
    })

    it('finds the task after lines are added above it and its tags change, and moves it', async () => {
        const { g, reference } = await withTask('g-ref-moved')
        await editDocument(g, { concept: 'Plan', old: '# Launch', new: '# Launch\n- A new line' })
        expect(await setTask(g, { reference, changes: { status: 'doing' } })).toMatchObject({ line: 3, status: 'doing', changed: true })
        expect((await readDocument(g, 'Plan')).text.split('\n')[3]).toBe('  - [ ] #P1 #D Send the quote')
        expect(await readTask(g, { reference })).toMatchObject({ line: 3, status: 'doing', foundBy: 'moved' })
    })

    it("writes a note as a Task Comment under the task's Comments bullet, starting one as its last child", async () => {
        const { g, reference } = await withTask('g-ref-note')
        expect(await addTaskNote(g, { reference, text: 'Sent it by email' })).toMatchObject({ line: 2, noteLine: 5 })
        expect(await addTaskNote(g, { reference, text: '- Attached the price list\n  - v2' })).toMatchObject({ noteLine: 6 })
        expect((await readDocument(g, 'Plan')).text.split('\n')).toEqual([
            '# Launch',
            '- Call with [[Acme]]',
            '  - [ ] #P1 Send the quote',
            '    - pricing from March',
            '    - Comments',
            '      - Sent it by email',
            '      - Attached the price list',
            '        - v2',
            '- [ ] Book the train',
        ])
        expect(await readTask(g, { reference })).toMatchObject({ comments: ['Sent it by email', 'Attached the price list\n  - v2'] })
    })

    it('adds to a Comments bullet that is not the last child, and leaves a note written before Comments existed where it is', async () => {
        const g = await graph('g-ref-note-existing')
        await seed(g, 'Plan', '- [ ] Paint the shed\n  - Sent the colour earlier\n  - Comments\n    - asked for blue\n  - buy brushes')
        await indexed(g, async () => (await tasks(g, { concept: 'Plan' })).total === 1)
        const reference = (await tasks(g, { concept: 'Plan' })).tasks[0].reference
        await addTaskNote(g, { reference, text: 'Bought the paint' })
        expect((await readDocument(g, 'Plan')).text).toBe('- [ ] Paint the shed\n  - Sent the colour earlier\n  - Comments\n    - asked for blue\n    - Bought the paint\n  - buy brushes')
    })

    it('refuses once the words are edited, and refuses what is not a reference', async () => {
        const { g, reference } = await withTask('g-ref-edited')
        await editDocument(g, { concept: 'Plan', old: 'Send the quote', new: 'Send the new quote' })
        await rejectsWith(readTask(g, { reference }), 'task_not_found')
        // The tools know only this copy, so the refusal leaves room for an edit still on its way.
        await expect(readTask(g, { reference })).rejects.toThrow('or the change has not reached this device yet')
        await rejectsWith(setTask(g, { reference, changes: { status: 'done' } }), 'task_not_found')
        expect((await readDocument(g, 'Plan')).text).toContain('- [ ] #P1 Send the new quote')
        await rejectsWith(readTask(g, { reference: 'Send the quote' }), 'invalid_argument')
    })

    it('reads a reference into a protected page as not found, and refuses a write there as protected_document', async () => {
        const g = await graph('g-ref-protected')
        await seed(g, 'Bank', PROTECTED)
        await g.settle()
        const reference = taskReferenceId({ graph: servedAddress(g), document: 'Bank', line: 0, fingerprint: await taskFingerprint('pay the bill') })
        await rejectsWith(readTask(g, { reference }), 'task_not_found')
        await rejectsWith(setTask(g, { reference, changes: { status: 'done' } }), 'protected_document')
        await rejectsWith(addTaskNote(g, { reference, text: 'paid' }), 'protected_document')
        expect(await text(g, 'Bank')).toBe(PROTECTED_TEXT)
    })

    it('checks a reference against the graph served: a synced graph by id, a folder by its name', async () => {
        const { g, reference } = await withTask('g-ref-graph')
        expect(reference.startsWith(`etherpk:${at(g)}/d/`)).toBe(true)
        const other = g.backend.kind === 'synced' ? '/graph/sync/another-graph' : '/graph/folder/another-folder'
        await rejectsWith(readTask(g, { reference: reference.replace(at(g), other) }), 'other_graph')
    })

    it('still reads a reference of the shape before ADR 0192, checking only a synced id', async () => {
        const { g, reference } = await withTask('g-ref-old')
        const old = (id: string) => reference.replace(at(g), `/g/${id}`)
        if (g.backend.kind === 'synced') {
            expect(await readTask(g, { reference: old(g.graphId) })).toMatchObject({ line: 2, foundBy: 'at_line' })
            await rejectsWith(readTask(g, { reference: old('another-graph') }), 'other_graph')
        } else {
            expect(await readTask(g, { reference: old('another-graph') })).toMatchObject({ line: 2, foundBy: 'at_line' })
        }
    })
})

describe('graph_info', () => {
    it('says what the agent is connected to', async () => {
        const g = await graph('g-info')
        await seed(g, 'Alpha', '- a')
        await seed(g, 'Bank', PROTECTED)
        await g.store.createJournal('2026-06-02', '- day')
        await g.settle()
        await indexed(g, () => g.index.allConcepts().some((c) => c.key === 'bank' && c.protected))

        const info = await graphInfo(g)
        expect(info.documents).toEqual({ pages: 2, journals: 1, protected: 1 })
        expect(info.assets).toEqual({ available: true })
        expect(info.semantic.state).toBe('not-opened')
        expect(['synced', 'folder']).toContain(info.backend.kind)
    })
})

describe('search modes', () => {
    const meaning = () => Promise.resolve(fakeEmbeddingModel({ synonyms: { loop: 'storm', stop: 'backoff' } }))

    it('answers by meaning with mode semantic once the store is built, and says how complete it is', async () => {
        const g = await graph('g-semantic', { embeddingModel: meaning })
        await seed(g, 'Sync Reliability', '# Relay reconnect\n- the reconnect storm is bounded by backoff')
        await seed(g, 'Baking', '- chocolate cake')
        await indexed(g, () => g.index.allConcepts().length >= 2)
        const semantic = await g.semantic()
        await semantic.build()

        // No word in common with the passage; the fake's synonyms stand in for the model's meaning.
        const found = await search(g, { query: 'how do I stop the sync loop', mode: 'semantic' })
        expect(found.mode).toBe('semantic')
        expect(found.results.map((r) => r.concept)).toEqual(['Sync Reliability'])
        expect(found.results[0].passages[0]).toMatchObject({ line: 0, endLine: 1, breadcrumb: [] })
        expect(found.results[0].passages[0].text).toContain('reconnect storm')
        expect(found.results[0].similarity).toBeGreaterThan(0)
        expect(found).toMatchObject({ hasMore: false, complete: true, embedded: 2, total: 2 })

        // The text group answers nothing for the same words, which is the point of the mode.
        expect((await search(g, { query: 'how do I stop the sync loop' })).results).toEqual([])

        const hybrid = await search(g, { query: 'reconnect storm', mode: 'hybrid' })
        expect(hybrid.mode).toBe('hybrid')
        expect(hybrid.text.results.map((r) => r.concept)).toEqual(['Sync Reliability'])
        expect(hybrid.semantic.results.map((r) => r.concept)).toEqual(['Sync Reliability'])
    })

    it('embeds new and changed passages as they land, without being asked', async () => {
        const g = await graph('g-follow', { embeddingModel: meaning })
        await seed(g, 'A', '- alpha')
        const semantic = await g.semantic()
        await semantic.build()
        await createPage(g, { title: 'B', text: '- gamma delta epsilon' })
        await indexed(g, async () => (await search(g, { query: 'gamma delta epsilon', mode: 'semantic' })).results.some((r) => r.concept === 'B'))
        await editDocument(g, { concept: 'A', old: '- alpha', new: '- zeta eta theta' })
        await indexed(g, async () => (await search(g, { query: 'zeta eta theta', mode: 'semantic' })).results.some((r) => r.concept === 'A'))
        expect(await semantic.status()).toEqual({ available: true, total: 2, embedded: 2 })
    })

    it('refuses semantic mode with semantic_unavailable when no model is configured; text still answers', async () => {
        const g = await graph('g-no-semantic')
        await seed(g, 'A', '- alpha')
        const error = await rejectsWith(search(g, { query: 'alpha', mode: 'semantic' }), 'semantic_unavailable')
        expect(error.message).toContain('not available')
        expect((await search(g, { query: 'alpha' })).results.map((r) => r.concept)).toEqual(['A'])
        await rejectsWith(search(g, { query: 'alpha', mode: 'hybrid' }), 'semantic_unavailable')
    })

    it('never embeds a protected document', async () => {
        const calls: string[][] = []
        const g = await graph('g-semantic-protected', { embeddingModel: () => Promise.resolve(fakeEmbeddingModel({ calls })) })
        await seed(g, 'Bank', PROTECTED)
        await seed(g, 'Open', '- visible note')
        await indexed(g, () => g.index.conceptExists('Open') && g.index.allConcepts().some((c) => c.key === 'bank' && c.protected))
        const semantic = await g.semantic()
        await semantic.build()
        expect(await semantic.status()).toEqual({ available: true, total: 1, embedded: 1 })
        expect(calls.flat().join('\n')).not.toContain('AQQAAAG')
    })
})

describe('semantic refusals', () => {
    it('passes the model loader\'s own words through, so the agent can relay the setup command', async () => {
        const g = await graph('g-refusal', { embeddingModel: () => Promise.reject(new Error('run `semantic setup` on this computer once')) })
        await seed(g, 'A', '- alpha')
        const error = await rejectsWith(search(g, { query: 'alpha', mode: 'semantic' }), 'semantic_unavailable')
        expect(error.message).toContain('semantic setup')
        // A loader that fails is asked again next time, so setup done mid-session is picked up.
        const g2 = await graph('g-retry', {
            embeddingModel: (() => {
                let calls = 0
                return () => (++calls === 1 ? Promise.reject(new Error('not yet')) : Promise.resolve(fakeEmbeddingModel()))
            })(),
        })
        await seed(g2, 'B', '- beta gamma')
        await rejectsWith(search(g2, { query: 'beta gamma', mode: 'semantic' }), 'semantic_unavailable')
        const semantic = await g2.semantic()
        await semantic.build()
        expect((await search(g2, { query: 'beta gamma', mode: 'semantic' })).results.map((r) => r.concept)).toEqual(['B'])
    })
})

describe('deleted and rewritten notes', () => {
    it('stop answering by meaning once the index and the store have followed the change', async () => {
        const g = await graph('g-forget', { embeddingModel: () => Promise.resolve(fakeEmbeddingModel()) })
        await seed(g, 'Secret Plan', '- moving house in october')
        await seed(g, 'Stays', '- garden tomatoes')
        await indexed(g, () => g.index.conceptExists('Secret Plan') && g.index.conceptExists('Stays'))
        const semantic = await g.semantic()
        await indexed(g, async () => (await semantic.status()).embedded === 2)
        expect((await search(g, { query: 'moving house october', mode: 'semantic' })).results.map((r) => r.concept)).toEqual(['Secret Plan'])

        await g.store.deleteDocument('Secret Plan')
        await g.settle()
        await indexed(g, async () => (await semantic.status()).total === 1)
        expect((await search(g, { query: 'moving house october', mode: 'semantic' })).results).toEqual([])
        await indexed(g, async () => (await g.index.semantic.sweep(semantic.model.id)) === 0)

        await editDocument(g, { concept: 'Stays', old: '- garden tomatoes', new: '- greenhouse cucumbers' })
        await indexed(g, async () => (await search(g, { query: 'greenhouse cucumbers', mode: 'semantic' })).results.length === 1)
        expect((await search(g, { query: 'garden tomatoes', mode: 'semantic' })).results).toEqual([])
    })
})

describe('the Graph View tools', () => {
    /** A small garden: Plants and Monstera link each other's neighbours, Alone links nothing. */
    async function garden(id: string) {
        const g = await graph(id)
        await seed(g, 'Plants', '- [[Monstera]] likes bright [[Light]]\n- repot in fresh [[Soil]]')
        await seed(g, 'Monstera', '- needs [[Light]] and [[Water]]')
        await seed(g, 'Light', '- see [[Plants]]')
        await seed(g, 'Water', '- rain is best')
        await seed(g, 'Alone', '- nothing links here')
        await seed(g, 'Notes', '- buy [[Soil]] and [[Compost]]')
        await indexed(g, async () => (await g.index.linkGraph()).links.length === 8)
        return g
    }

    it('graph_insights names the Hubs, the Pageless Concepts asked for most and the Isolated Documents', async () => {
        const g = await garden('g-insights')
        const insights = await graphInsights(g, {})
        expect(insights.hubs.slice(0, 2)).toEqual([
            { concept: 'Light', documents: 2 },
            { concept: 'Soil', documents: 2 },
        ])
        expect(insights.pageless).toEqual([
            { concept: 'Soil', documents: 2 },
            { concept: 'Compost', documents: 1 },
        ])
        expect(insights.isolated).toEqual({ total: 1, concepts: ['Alone'], truncated: false })
        // Compost is mentioned by one document, so the picture it describes leaves it out.
        expect(insights.shown).toEqual({ concepts: 7, lines: 6 })
        expect(Array.isArray(insights.clusters)).toBe(true)
        expect(Array.isArray(insights.bridges)).toBe(true)
    })

    it('graph_insights caps each list and can show every Pageless Concept', async () => {
        const g = await garden('g-insights-limit')
        const insights = await graphInsights(g, { limit: 1, pageless: 'all' })
        expect(insights.hubs).toHaveLength(1)
        expect(insights.pageless).toHaveLength(1)
        expect(insights.shown.concepts).toBe(8)
    })

    it('graph_path finds the fewest steps between two concepts, by any of their names', async () => {
        const g = await garden('g-path')
        expect(await graphPath(g, { from: 'water', to: 'Soil' })).toEqual({ from: 'Water', to: 'Soil', path: ['Water', 'Monstera', 'Plants', 'Soil'], steps: 3 })
        expect(await graphPath(g, { from: 'Alone', to: 'Plants' })).toEqual({ from: 'Alone', to: 'Plants', path: null, steps: null })
        await rejectsWith(graphPath(g, { from: 'Nowhere', to: 'Plants' }), 'not_found')
    })

    it('leaves a protected page out of the picture: no Hub, no page asked for, no end or step of a path', async () => {
        const g = await garden('g-graph-protected')
        // Two documents link Bank, which would make it a Hub; were it dropped as a name only, it
        // would read as a page worth writing. Bank is the only thing joining Shed to the garden.
        await seed(g, 'Bank', PROTECTED)
        await seed(g, '[[Plants]] Secret', PROTECTED)
        await seed(g, 'Ledger', '- pay the [[Bank]]')
        await seed(g, 'Shed', '- the [[Bank]] and the [[Soil]]')
        await indexed(g, async () => (await g.index.linkGraph()).concepts.filter((c) => c.protected).length === 2 && (await g.index.linkGraph()).links.length === 12)

        for (const options of [{}, { pageless: 'all' as const, limit: 50 }]) {
            const insights = await graphInsights(g, options)
            expect(JSON.stringify(insights)).not.toMatch(/Bank|Secret/)
            expect(insights.pageless.map((row) => row.concept)).not.toContain('Bank')
        }
        expect((await graphInsights(g, {})).isolated.concepts).toEqual(['Alone', 'Ledger'])

        await rejectsWith(graphPath(g, { from: 'Bank', to: 'Plants' }), 'not_found')
        await rejectsWith(graphPath(g, { from: 'Ledger', to: '[[Plants]] Secret' }), 'not_found')
        expect(await graphPath(g, { from: 'Ledger', to: 'Shed' })).toEqual({ from: 'Ledger', to: 'Shed', path: null, steps: null })
        expect((await graphPath(g, { from: 'Shed', to: 'Plants' })).path).toEqual(['Shed', 'Soil', 'Plants'])
    })

    it('graph_path says so when an end is a journal entry and journal entries are left out', async () => {
        const g = await garden('g-path-journal')
        await appendDocument(g, { concept: '2026-06-02', text: '- watered the [[Monstera]]' })
        await indexed(g, async () => (await g.index.linkGraph()).links.length === 9)
        expect((await graphPath(g, { from: '2026-06-02', to: 'Water' })).path).toEqual(['2026-06-02', 'Monstera', 'Water'])
        const refused = await rejectsWith(graphPath(g, { from: '2026-06-02', to: 'Water', journals: false }), 'invalid_argument')
        expect(refused.message).toContain('journal entry')
    })
})
})

// On a folder graph a rename rebuilds the block of every page it rewrites from its parsed YAML.
// A block that does not parse would lose every key from the file, the only copy, so the plan is
// refused and the agent gets a correctable error rather than an internal one.
describe('rename on a folder graph with a block that does not parse', () => {
    it('refuses with invalid_argument, naming the page, and writes nothing', async () => {
        const adapter = createMemoryDirectoryAdapter({ now: () => (clock += 1000) })
        await adapter.ensureSkeleton()
        const broken = '---\ntags: [a]\nstatus: draft\ntags: [b]\n---\n- body\n'
        await adapter.write('pages', 'Draft.md', broken)
        const g = await openHeadlessFolder({ adapter, name: 'g-rename-unreadable', graphId: `g-rename-unreadable-${Math.floor(performance.now() * 1000)}` })
        open.push(g)
        await g.settle()

        const refused = await rename(g, { from: 'Draft', to: 'Final' }).then(
            () => null,
            (error: unknown) => error,
        )
        expect(refused).toBeInstanceOf(ToolError)
        expect((refused as ToolError).code).toBe('invalid_argument')
        expect((refused as ToolError).message).toContain('“Draft” cannot be renamed while its frontmatter is not valid YAML')
        expect((await adapter.read('pages', 'Draft.md')).text).toBe(broken)
        expect(await adapter.exists('pages', 'Final.md')).toBe(false)
    })
})

// On a synced graph an asset's identity is the id in its reference, and the name before the id is
// whichever name that reference was written with (ADR 0054): two uploads of the same bytes under
// two names are one stored file with two names. Each name a document uses is listed.
describe('list_assets on a synced graph, where references name stored files by id', () => {
    afterEach(async () => {
        await Promise.all(open.splice(0).map((g) => g.dispose()))
    })

    it('lists each name a document uses, even when two names share one stored file', async () => {
        const relay = createLoopbackRelay()
        const g = await openHeadlessGraph({
            graphId: `g-assets-shared-id-${Math.floor(performance.now() * 1000)}`,
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-assets-shared-id'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            presenceName: 'Agent on test',
            connect: relay.connect,
            assets: { store: createAssetStore(createMemoryDirectoryAdapter({ now: () => (clock += 1000) })), identify: assetIdFromRef },
        })
        open.push(g)
        const shared = '11111111-2222-4333-8444-555555555555'
        const other = '66666666-7777-4888-9999-000000000000'
        await g.store.createPage('Garden', `- [before](../assets/garden-before.${shared}.json)\n- [after](../assets/garden-after.${shared}.json)`)
        await g.store.createPage('Kitchen', `- ![light](../assets/kitchen-light.${other}.png)\n- ![dark](../assets/kitchen-dark.${shared}.png)\n- again ![light](../assets/kitchen-light.${other}.png)`)
        await g.settle()

        const names = (listed: Awaited<ReturnType<typeof listAssets>>) => listed.assets.map((a) => [a.name, a.documents])
        expect(names(await listAssets(g))).toEqual([
            ['garden-after.json', ['Garden']],
            ['garden-before.json', ['Garden']],
            ['kitchen-dark.png', ['Kitchen']],
            ['kitchen-light.png', ['Kitchen']],
        ])
        expect((await listAssets(g)).total).toBe(4)
        expect(names(await listAssets(g, { concept: 'Garden' }))).toEqual([
            ['garden-after.json', ['Garden']],
            ['garden-before.json', ['Garden']],
        ])
        expect(names(await listAssets(g, { concept: 'Kitchen' }))).toEqual([
            ['kitchen-dark.png', ['Kitchen']],
            ['kitchen-light.png', ['Kitchen']],
        ])
    })
})
