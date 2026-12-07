import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { armourProtected, createGraphKeyring, createProtectionRecord, keyFingerprint, newKdfParams, openProtected, sealProtected } from '#lib/crypto/index.js'
import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'
import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'
import { type GraphSync, createGraphSync } from '#lib/sync/graph-sync.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { fixedSyncToken } from '#lib/sync/sync-token.js'
import { openGraphCache } from '#lib/sync/local-cache.js'
import type { ProtectionRecord } from '#lib/crypto/index.js'
import { filesystemProtectionStore, inMemoryProtectionStore } from '#lib/document/protection/protection-store.js'

import { proposeFrontmatter } from '#lib/document/frontmatter/proposal.js'
import { mirrorFileText } from '#lib/storage/synced/local-mirror.js'
import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'
import { extensionPersonalRecords, personalRecordsFileText, readPersonalRecordsFile, syncedPersonalRecords } from '#lib/extensions/personal-records.js'
import { readOwnPersonalRecordsFiles } from '#lib/extensions/personal-records-files.js'

import { convertSource } from './convert'
import { materializeToFilesystem } from './materialize-filesystem'
import { materializeToServer } from './materialize-server'
import type { ImportProgress, SourceFile } from './types'

function src(path: string, content: string | Uint8Array<ArrayBuffer>): SourceFile {
    return { path, data: new Blob([content]) }
}

const RECORD: ProtectionRecord = {
    v: 1,
    fingerprint: 'ZmluZ2VycHJpbnQ',
    kdf: { m: 8192, t: 1, p: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA' },
    wrapped: 'd3JhcHBlZA',
}

describe('materializeToFilesystem', () => {
    it('writes skeleton, documents, assets, settings, and the report page, ticking progress', async () => {
        const progress: ImportProgress[] = []
        const onProgress = (p: ImportProgress) => progress.push(p)
        const graph = await convertSource(
            [
                src('journals/2026-07-16.md', '- today'),
                src('pages/Foo.md', '---\ntitle: Foo\naliases:\n  - F\n---\nsee ![x](../assets/pic.a1b2c3d4.png)'),
                src('assets/pic.a1b2c3d4.png', new Uint8Array([1, 2, 3])),
                src('etherpk/settings.json', '{"defaultCodeLanguage": "ts", "junk": true}'),
                src('etherpk/quick-notes.json', '[{"id":"n1","text":"Ring the dentist","createdAt":100}]'),
                src('etherpk/dictionary.txt', 'Kubernetes\n'),
                src('etherpk/bookmarks.json', '[{"id":"b1","concept":"Foo","line":0,"text":"see","createdAt":100}]'),
            ],
            'etherpk',
            { onProgress },
        )
        expect(progress.filter((p) => p.label === 'Converting documents').at(-1)).toEqual({
            label: 'Converting documents',
            done: 2,
            total: 2,
        })
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-07-16', control: { onProgress } })
        // Two converted documents + the report page, then the one asset.
        expect(progress.filter((p) => p.label === 'Writing documents').at(-1)).toEqual({
            label: 'Writing documents',
            done: 3,
            total: 3,
        })
        // Assets are measured in BYTES, not files: three bytes of one asset here. A file
        // counter makes a graph with a few large assets look stalled.
        expect(progress.filter((p) => p.label === 'Writing assets').at(-1)).toEqual({
            label: 'Writing assets',
            done: 3,
            total: 3,
            unit: 'bytes',
        })

        expect((await adapter.list('journals')).map((e) => e.name)).toEqual(['2026-07-16.md'])
        const pages = (await adapter.list('pages')).map((e) => e.name).sort()
        expect(pages).toEqual(['Foo.md', 'Import Report 2026-07-16.md'])
        expect((await adapter.read('pages', 'Foo.md')).text).toContain('aliases:')
        expect((await adapter.list('assets')).map((e) => e.name)).toEqual(['pic.a1b2c3d4.png'])
        const settings = JSON.parse((await adapter.read('etherpk', 'settings.json')).text)
        expect(settings).toEqual({ defaultCodeLanguage: 'ts' }) // sanitized - junk key gone
        // Quick Notes travel too, unioned by id with what the folder held (ADR 0078): a second
        // import of the same export adds nothing.
        const notesOf = async () => JSON.parse((await adapter.read('etherpk', 'quick-notes.json')).text) as unknown[]
        expect(await notesOf()).toEqual([{ id: 'n1', text: 'Ring the dentist', createdAt: 100 }])
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-07-17' })
        expect(await notesOf()).toHaveLength(1)
        // Bookmarks too, unioned by id (ADR 0159): the second import above added none.
        expect(JSON.parse((await adapter.read('etherpk', 'bookmarks.json')).text)).toEqual([
            { id: 'b1', concept: 'Foo', line: 0, text: 'see', createdAt: 100 },
        ])
        // The Graph Dictionary too, as a union (ADR 0095): a word already held is not doubled.
        expect((await adapter.read('etherpk', 'dictionary.txt')).text).toBe('Kubernetes\n')
        const report = (await adapter.read('pages', 'Import Report 2026-07-16.md')).text
        expect(report).toContain('from an EtherPK source')
    })

    it('writes the records an extension kept for the person, and a second import of the same export adds nothing', async () => {
        const graph = await convertSource(
            [src('pages/Garden.md', '- water the beans'), src('etherpk/records.garden.beds.json', personalRecordsFileText({ 'bed:1': { plants: ['beans'] } }))],
            'etherpk',
        )
        let clock = 0
        const adapter = createMemoryDirectoryAdapter({ now: () => ++clock })
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-12-04' })
        const file = await adapter.read('etherpk', 'records.garden.beds.json')
        expect(readPersonalRecordsFile(file.text)).toEqual({ 'bed:1': { plants: ['beans'] } })
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-12-05' })
        expect((await adapter.read('etherpk', 'records.garden.beds.json')).lastModified).toBe(file.lastModified)
    })
})

describe('materializeToFilesystem and the protection record (ADR 0093)', () => {
    it('adopts the source’s record as the new folder’s own', async () => {
        const graph = await convertSource([src('pages/Router.md', 'x'), src('etherpk/protection.json', JSON.stringify(RECORD))], 'etherpk')
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-09-22' })
        expect(await filesystemProtectionStore(adapter).read()).toEqual({ kind: 'ok', record: RECORD })
    })

    it('writes no record when the source had none', async () => {
        const graph = await convertSource([src('pages/A.md', 'x')], 'etherpk')
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await materializeToFilesystem(graph, adapter, { format: 'etherpk', reportDate: '2026-09-22' })
        expect(await filesystemProtectionStore(adapter).read()).toEqual({ kind: 'missing' })
    })
})

describe('materializeToServer and the person’s Bookmarks (ADR 0159)', () => {
    async function graphSync() {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-bookmarks-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-bookmarks',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23004',
            keyring: createGraphKeyring('g-bookmarks'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()
        return { graph, dispose: () => (graph.dispose(), cache.dispose()) }
    }

    const garden = { id: 'b1', concept: 'Garden', line: 0, text: 'water the beans', createdAt: 100 }
    const files = () => [src('pages/Garden.md', '- water the beans'), src('etherpk/bookmarks.json', JSON.stringify([garden]))]

    it('adds them to the importing member’s own list, unioned by id', async () => {
        const converted = await convertSource(files(), 'etherpk')
        const { graph, dispose } = await graphSync()
        const held = { ...garden, label: 'Beans' }
        graph.bookmarks('member-1').apply({ put: [held], remove: [] })
        await materializeToServer(
            { ...converted, bookmarks: [...converted.bookmarks!, { ...garden, id: 'b2', line: 1, createdAt: 200 }] },
            { graph, assetStore: null, name: 'G', memberKey: 'member-1' },
            { format: 'etherpk', reportDate: '2026-10-29' },
        )
        // The held copy is kept, the new one added, and no other member's list gains any.
        expect(graph.bookmarks('member-1').list()).toEqual([held, { ...garden, id: 'b2', line: 1, createdAt: 200 }])
        expect(graph.bookmarks('member-2').list()).toEqual([])
        dispose()
    })

    it('leaves them out when it does not know whose they are', async () => {
        const converted = await convertSource(files(), 'etherpk')
        const { graph, dispose } = await graphSync()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G' }, { format: 'etherpk', reportDate: '2026-10-29' })
        expect(graph.registry().size).toBe(2) // the page and the report: the import itself went ahead
        expect([...graph.docSync('018f47a0-7b5d-7cc5-b5c1-f0fbcde23004').doc.share.keys()].filter((k) => k.startsWith('bookmarks:'))).toEqual([])
        dispose()
    })

    const listsSource = () => [
        src('pages/Garden.md', '- water the beans'),
        src('etherpk/settings.json', '{"defaultCodeLanguage": "ts", "favourites": ["Garden", "Kitchen"]}'),
        src('etherpk/quick-notes.json', '[{"id":"n1","text":"buy flour","createdAt":100}]'),
    ]

    it('puts the source’s Favourites and Quick Notes into the importing member’s own lists, not the shared ones', async () => {
        // An Export carries the exporting person's lists (ADR 0159), so they become the lists of
        // the person who imports it. Left in the shared settings, every Member's first open would
        // copy them into their own list.
        const converted = await convertSource(listsSource(), 'etherpk')
        const { graph, dispose } = await graphSync()
        graph.favourites('member-1').replace(['Kitchen', 'Pantry'])
        await materializeToServer(converted, { graph, assetStore: null, name: 'G', memberKey: 'member-1' }, { format: 'etherpk', reportDate: '2026-10-29' })

        // The person's list keeps what it held, in its order, and gains what it did not.
        expect(graph.favourites('member-1').list()).toEqual(['Kitchen', 'Pantry', 'Garden'])
        expect(graph.quickNotesOf('member-1').list()).toEqual([{ id: 'n1', text: 'buy flour', createdAt: 100 }])
        expect(graph.getMeta().settings).toEqual({ defaultCodeLanguage: 'ts' })
        expect(graph.quickNotes().list()).toEqual([])
        expect(graph.favourites('member-2').list()).toEqual([])
        dispose()
    })

    const recordsSource = () => [
        src('pages/Garden.md', '- water the beans'),
        src('etherpk/records.garden.beds.json', personalRecordsFileText({ 'bed:1': { plants: ['beans'] }, 'bed:2': 'sown' })),
    ]

    it('puts the records an extension kept into the importing member’s own documents, merged by key, and an Export carries them back out', async () => {
        const converted = await convertSource(recordsSource(), 'etherpk')
        const { graph, dispose } = await graphSync()
        const records = extensionPersonalRecords(syncedPersonalRecords({ graph, memberKey: 'member-1' }), 'garden')
        const held = await records.open('beds')
        held.set('bed:2', 'held')
        await materializeToServer(converted, { graph, assetStore: null, name: 'G', memberKey: 'member-1' }, { format: 'etherpk', reportDate: '2026-12-04' })

        // A record the member already held is kept; the new one is added.
        expect(held.keys().sort()).toEqual(['bed:1', 'bed:2'])
        expect(held.get('bed:1')).toEqual({ plants: ['beans'] })
        expect(held.get('bed:2')).toBe('held')
        expect(await records.names()).toEqual(['beds'])
        expect(graph.personalRecordsIndex('member-2').names()).toEqual([])
        held.close()

        // The member's Export writes the collection back as the file it came from, merged.
        expect(await readOwnPersonalRecordsFiles(graph, 'member-1')).toEqual([
            { name: 'records.garden.beds.json', text: personalRecordsFileText({ 'bed:2': 'held', 'bed:1': { plants: ['beans'] } }) },
        ])
        dispose()
    })

    it('leaves the records out when it does not know whose they are', async () => {
        const converted = await convertSource(recordsSource(), 'etherpk')
        const { graph, dispose } = await graphSync()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G' }, { format: 'etherpk', reportDate: '2026-12-04' })
        expect(graph.registry().size).toBe(2) // the page and the report: the import itself went ahead
        expect([...graph.docSync('018f47a0-7b5d-7cc5-b5c1-f0fbcde23004').doc.share.keys()].filter((k) => k.startsWith('personalRecords:'))).toEqual([])
        dispose()
    })

    it('keeps them in the shared lists when it does not know whose they are, as before per-person lists', async () => {
        const converted = await convertSource(listsSource(), 'etherpk')
        const { graph, dispose } = await graphSync()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G' }, { format: 'etherpk', reportDate: '2026-10-29' })
        expect(graph.getMeta().settings).toEqual({ defaultCodeLanguage: 'ts', favourites: ['Garden', 'Kitchen'] })
        expect(graph.quickNotes().list()).toEqual([{ id: 'n1', text: 'buy flour', createdAt: 100 }])
        dispose()
    })
})

describe('materializeToServer and the protection record (ADR 0093)', () => {
    async function graphSync() {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-protection-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-protection',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23001',
            keyring: createGraphKeyring('g-protection'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()
        return { graph, dispose: () => (graph.dispose(), cache.dispose()) }
    }

    function reportText(graph: Awaited<ReturnType<typeof graphSync>>['graph']): string {
        let text = ''
        graph.registry().forEach((entry, docId) => {
            if (entry.kind === 'page' && entry.title?.startsWith('Import Report')) text = graph.docSync(docId).doc.getText('content').toString()
        })
        return text
    }

    it('stores the record in the store it is given, under the new graph', async () => {
        const converted = await convertSource([src('pages/Router.md', 'x'), src('etherpk/protection.json', JSON.stringify(RECORD))], 'etherpk')
        const { graph, dispose } = await graphSync()
        const protection = inMemoryProtectionStore()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G', protection }, { format: 'etherpk', reportDate: '2026-09-22' })
        expect(await protection.read()).toEqual({ kind: 'ok', record: RECORD })
        expect(reportText(graph)).not.toContain('protection record')
        dispose()
    })

    it('gives each journal entry the document id derived from its day (ADR 0157)', async () => {
        const converted = await convertSource([src('journals/2026-03-14.md', '- water the beans'), src('pages/Garden.md', 'x')], 'etherpk')
        const { graph, dispose } = await graphSync()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G' }, { format: 'etherpk', reportDate: '2026-09-22' })
        const journalId = await graph.journalDocId('2026-03-14')
        expect(graph.registry().get(journalId)).toEqual({ kind: 'journal', date: '2026-03-14' })
        expect(graph.docSync(journalId).doc.getText('content').toString()).toContain('- water the beans')
        dispose()
    })

    it('names a vault that would not take the record in the Import Report, and still imports the documents', async () => {
        const converted = await convertSource([src('pages/Router.md', 'x'), src('etherpk/protection.json', JSON.stringify(RECORD))], 'etherpk')
        const { graph, dispose } = await graphSync()
        const refusing = { ...inMemoryProtectionStore(), write: async () => { throw new Error('vault locked') } }
        await materializeToServer(converted, { graph, assetStore: null, name: 'G', protection: refusing }, { format: 'etherpk', reportDate: '2026-09-22' })
        expect(reportText(graph)).toContain('protection record could not be stored')
        expect(reportText(graph)).toContain('vault locked')
        expect(graph.registry().size).toBe(2) // the page and the report
        dispose()
    })
})

describe('materializeToServer', () => {
    it('creates registry entries, strips frontmatter, rewrites asset refs, sets meta', async () => {
        const converted = await convertSource(
            [
                src('journals/2026-07-16.md', '- today'),
                src('pages/Foo.md', '---\ntitle: Foo\naliases:\n  - F\npublic: true\n---\nsee ![pic](../assets/pic.a1b2c3d4.png)'),
                src('assets/pic.a1b2c3d4.png', new Uint8Array([1, 2, 3])),
                src('etherpk/settings.json', '{"defaultCodeLanguage": "ts"}'),
                src('etherpk/quick-notes.json', '[{"id":"n1","text":"Ring the dentist","createdAt":100}]'),
            ],
            'etherpk',
        )

        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-test-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-import',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23000',
            keyring: createGraphKeyring('g-import'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()

        const uploads: string[] = []
        const fakeAssetStore: AssetStore = {
            async save({ name }): Promise<SavedAsset> {
                uploads.push(name)
                return {
                    ref: `../assets/pic.11111111-2222-3333-4444-555555555555.png`,
                    name: 'pic.11111111-2222-3333-4444-555555555555.png',
                    stem: 'pic',
                    isImage: true,
                }
            },
            async readBytes() {
                return null
            },
            async resolve() {
                return null
            },
            dispose() {},
        }

        const progress: ImportProgress[] = []
        await materializeToServer(
            converted,
            { graph, assetStore: fakeAssetStore, name: 'Imported Graph' },
            { format: 'etherpk', reportDate: '2026-07-16', control: { onProgress: (p: ImportProgress) => progress.push(p) } },
        )

        expect(uploads).toEqual(['pic.a1b2c3d4.png'])
        // Bytes, not files - and reconciled on completion, so a store that reports no
        // byte deltas (this fake) still ends the phase at 100% rather than at zero.
        expect(progress.filter((p) => p.label === 'Uploading assets').at(-1)).toEqual({
            label: 'Uploading assets',
            done: 3,
            total: 3,
            unit: 'bytes',
        })
        expect(progress.filter((p) => p.label === 'Preparing documents').at(-1)).toEqual({
            label: 'Preparing documents',
            done: 3,
            total: 3,
        })
        // Encrypting and sending is reported on its own, because it is where the time goes on a
        // large graph: leaving it inside the ack phase left the counter at "0 of 2401" for minutes.
        expect(progress.filter((p) => p.label === 'Sending changes').at(-1)).toEqual({
            label: 'Sending changes',
            done: 4,
            total: 4,
        })
        // Counted, and ack-gated: 3 documents (2 + the report page) plus the graph-root doc.
        // Reaching `total` means the SERVER confirmed them, not merely that the socket did.
        expect(progress.at(-1)).toEqual({ label: 'Syncing changes', done: 4, total: 4 })

        const registry = graph.registry()
        const byConcept = new Map<string, string>()
        registry.forEach((entry, docId) => {
            byConcept.set(entry.kind === 'journal' ? (entry.date ?? '') : (entry.title ?? ''), docId)
        })
        expect([...byConcept.keys()].sort()).toEqual(['2026-07-16', 'Foo', 'Import Report 2026-07-16'])

        // The title goes into the registry only; the aliases go there too and stay in a block that
        // other keys keep, so the block agrees with the registry (ADR 0061).
        const fooText = graph.docSync(byConcept.get('Foo')!).doc.getText('content').toString()
        expect(fooText.startsWith('---\naliases:\n  - F\npublic: true\n---\n')).toBe(true)
        expect(fooText).not.toContain('title:')
        expect(fooText).toContain('![pic](../assets/pic.11111111-2222-3333-4444-555555555555.png)')
        expect(registry.get(byConcept.get('Foo')!)?.aliases).toEqual(['F'])

        // Nothing was dropped, so the report says nothing about frontmatter.
        const reportText = graph
            .docSync(byConcept.get('Import Report 2026-07-16')!)
            .doc.getText('content')
            .toString()
        expect(reportText).not.toContain('Frontmatter')

        expect(graph.getMeta().name).toBe('Imported Graph')
        expect(graph.getMeta().settings).toEqual({ defaultCodeLanguage: 'ts' })
        expect(graph.quickNotes().list()).toEqual([{ id: 'n1', text: 'Ring the dentist', createdAt: 100 }])

        graph.dispose()
        cache.dispose()
    })

    it('names the failing asset when an upload dies', async () => {
        const converted = await convertSource(
            [src('pages/Foo.md', 'see ![pic](../assets/pic.png)'), src('assets/pic.png', new Uint8Array([1]))],
            'etherpk',
        )
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-fail-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-fail',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23001',
            keyring: createGraphKeyring('g-fail'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()
        const failingStore: AssetStore = {
            async save() {
                throw new TypeError('Failed to fetch')
            },
            async readBytes() {
                return null
            },
            async resolve() {
                return null
            },
            dispose() {},
        }
        // One dead upload no longer forfeits the graph (2026-08-29): the asset is skipped and
        // named, and the documents - which are the import - survive.
        const result = await materializeToServer(
            converted,
            { graph, assetStore: failingStore, name: 'Doomed' },
            { format: 'etherpk', reportDate: '2026-07-16' },
        )
        expect(result.skippedAssets).toEqual([
            expect.objectContaining({ fileName: 'pic.png', detail: expect.stringContaining('Failed to fetch') }),
        ])
        graph.dispose()
        cache.dispose()
    })
})

/**
 * A synced import keeps the aliases in a block that other keys keep. Stripped from it, the block
 * would disagree with the page's registry entry and the first edit to it would clear the aliases.
 * Each route in here imports a real converter's output into a real GraphSync, then edits the block
 * the way a person adding a property would and asks what the block now proposes.
 */
describe('materializeToServer keeps imported aliases in a kept block', () => {
    async function importSynced(files: SourceFile[], format: 'obsidian' | 'logseq' | 'etherpk') {
        const converted = await convertSource(files, format)
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-aliases-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-aliases',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23002',
            keyring: createGraphKeyring('g-aliases'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()
        await materializeToServer(converted, { graph, assetStore: null, name: 'G' }, { format, reportDate: '2026-09-24' })
        return { graph, dispose: () => (graph.dispose(), cache.dispose()) }
    }

    /** The page's stored text and what its block proposes against the registry, before and after an edit to it. */
    function afterBlockEdit(graph: GraphSync, concept: string) {
        let docId: string | null = null
        graph.registry().forEach((entry, id) => {
            if (entry.kind === 'page' && entry.title === concept) docId = id
        })
        if (docId === null) throw new Error(`no page ${concept}`)
        const entry = graph.registry().get(docId)!
        const registry = { kind: 'page' as const, concept, aliases: entry.aliases ?? [] }
        const content = graph.docSync(docId).doc.getText('content')
        const imported = content.toString()
        const proposedOnImport = proposeFrontmatter({ text: imported, registry, backend: 'server' })
        content.insert('---\n'.length, 'reviewed: true\n')
        const edited = content.toString()
        return {
            registryAliases: registry.aliases,
            imported,
            proposedOnImport,
            proposedAfterEdit: proposeFrontmatter({ text: edited, registry, backend: 'server' }),
        }
    }

    it('from an Obsidian vault: a note with tags and aliases', async () => {
        const { graph, dispose } = await importSynced(
            [src('Home.md', '---\ntags: [dashboard]\naliases: [Start, Index]\n---\n# Home\n')],
            'obsidian',
        )
        const home = afterBlockEdit(graph, 'Home')
        expect(home.registryAliases).toEqual(['Start', 'Index'])
        expect(home.imported).toContain('aliases:\n  - Start\n  - Index\n')
        expect(home.imported).toContain('tags:\n  - dashboard\n')
        expect(home.imported).not.toContain('title:')
        expect(home.proposedOnImport).toEqual([])
        expect(home.proposedAfterEdit).toEqual([])
        dispose()
    })

    it('from an Obsidian vault written before 1.4: `alias:` as comma-separated text', async () => {
        const { graph, dispose } = await importSynced(
            [src('Home.md', '---\ntags: [dashboard]\nalias: Start, Index\n---\n# Home\n')],
            'obsidian',
        )
        const home = afterBlockEdit(graph, 'Home')
        expect(home.registryAliases).toEqual(['Start', 'Index'])
        expect(home.imported).toContain('aliases:\n  - Start\n  - Index\n')
        expect(home.imported).not.toMatch(/^alias:/m)
        expect(home.proposedOnImport).toEqual([])
        expect(home.proposedAfterEdit).toEqual([])
        dispose()
    })

    it('from a Logseq graph: a page with alias:: and another property', async () => {
        const { graph, dispose } = await importSynced(
            [src('pages/Home.md', 'alias:: Start, Index\nstatus:: draft\n- body\n')],
            'logseq',
        )
        const home = afterBlockEdit(graph, 'Home')
        expect(home.registryAliases).toEqual(['Start', 'Index'])
        expect(home.imported).toContain('aliases:\n  - Start\n  - Index\n')
        expect(home.imported).toContain('status: draft\n')
        expect(home.proposedOnImport).toEqual([])
        expect(home.proposedAfterEdit).toEqual([])
        dispose()
    })

    it('from an Obsidian vault: a note whose block holds nothing but aliases keeps showing them', async () => {
        const { graph, dispose } = await importSynced([src('Home.md', '---\naliases: [Start]\n---\n# Home\n')], 'obsidian')
        const home = afterBlockEdit(graph, 'Home')
        expect(home.registryAliases).toEqual(['Start'])
        expect(home.imported).toMatch(/^---\naliases:\n {2}- Start\n---\n/)
        expect(home.proposedOnImport).toEqual([])
        dispose()
    })

    it('from a Logseq graph: a page with alias:: alone keeps showing it', async () => {
        const { graph, dispose } = await importSynced([src('pages/Home.md', 'alias:: Start\n- body\n')], 'logseq')
        const home = afterBlockEdit(graph, 'Home')
        expect(home.registryAliases).toEqual(['Start'])
        expect(home.imported).toMatch(/^---\naliases:\n {2}- Start\n---\n/)
        expect(home.proposedOnImport).toEqual([])
        dispose()
    })

    it('from a Local Mirror folder rebuilt as a new synced graph', async () => {
        // The mirror writes the registry's identity into the block beside the document's own keys;
        // importing that folder back must not lose the aliases the block carries.
        const mirrored = mirrorFileText(
            { docId: 'd1', kind: 'page', concept: 'Project Phoenix', aliases: ['Phoenix', 'PX'] },
            'Project Phoenix.md',
            '---\nowner: Ann\npublic: true\npublications:\n  - docs\n---\n- body\n',
        )
        const { graph, dispose } = await importSynced([src('pages/Project Phoenix.md', mirrored)], 'etherpk')
        const phoenix = afterBlockEdit(graph, 'Project Phoenix')
        expect(phoenix.registryAliases).toEqual(['Phoenix', 'PX'])
        expect(phoenix.imported).toContain('aliases:\n  - Phoenix\n  - PX\n')
        expect(phoenix.imported).toContain('owner: Ann\n')
        expect(phoenix.proposedOnImport).toEqual([])
        expect(phoenix.proposedAfterEdit).toEqual([])
        dispose()
    })
})

/**
 * A synced import gives every asset a new reference and rewrites documents to match, which plain
 * text replacement cannot do inside a protected document's fence. With the Protection Key the
 * wizard unwrapped from the passphrase, the fence is opened, repointed and sealed again.
 */
describe('materializeToServer and the references inside protected documents', () => {
    const PASSPHRASE = 'correct horse battery staple'
    const OLD_REF = '../assets/scan.a1b2c3d4.png'
    const NEW_REF = '../assets/scan.11111111-2222-3333-4444-555555555555.png'
    // The cheapest parameters a record may carry: the importer refuses anything cheaper.
    const FAST_KDF = { m: 8 * 1024, t: 1, p: 1 }

    /** A source graph whose protected page embeds its one image, sealed under `sealedUnder` (the record's key by default). */
    async function protectedSource(opts: { sealedUnder?: Uint8Array } = {}) {
        const { record, key } = await createProtectionRecord(PASSPHRASE, { ...newKdfParams(), ...FAST_KDF })
        const sealing = opts.sealedUnder ?? key
        const envelope = armourProtected(
            await sealProtected({ key: sealing, fingerprint: await keyFingerprint(sealing), plaintext: `- ![scan](${OLD_REF})`, writtenAt: 1 }),
        )
        const converted = await convertSource(
            [
                src('pages/Vault Secrets.md', ['---', 'title: Vault Secrets', '---', '```etherpk-cipher', envelope, '```'].join('\n')),
                src('assets/scan.a1b2c3d4.png', new Uint8Array([1, 2, 3])),
                src('etherpk/protection.json', JSON.stringify(record)),
            ],
            'etherpk',
        )
        return { converted, key, envelope }
    }

    async function importInto(converted: Awaited<ReturnType<typeof protectedSource>>['converted'], protectionKey?: Uint8Array) {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`import-sealed-refs-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-sealed-refs',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23003',
            keyring: createGraphKeyring('g-sealed-refs'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        await graph.ready()
        const assetStore: AssetStore = {
            save: async () => ({ ref: NEW_REF, name: NEW_REF.slice('../assets/'.length), stem: 'scan', isImage: true }),
            readBytes: async () => null,
            resolve: async () => null,
            dispose() {},
        }
        await materializeToServer(
            converted,
            { graph, assetStore, name: 'Rebuilt', protection: inMemoryProtectionStore(), ...(protectionKey ? { protectionKey } : {}) },
            { format: 'etherpk', reportDate: '2026-09-27' },
        )
        const textOf = (concept: string) => {
            let text = ''
            graph.registry().forEach((entry, docId) => {
                if (entry.kind === 'page' && entry.title?.startsWith(concept)) text = graph.docSync(docId).doc.getText('content').toString()
            })
            return text
        }
        return { page: textOf('Vault Secrets'), report: textOf('Import Report'), dispose: () => (graph.dispose(), cache.dispose()) }
    }

    /** What the page's one fence holds, opened with `key`. */
    async function sealedText(page: string, key: Uint8Array): Promise<string> {
        const fence = documentProtection(page).fences[0]
        return (await openProtected({ key, envelope: fence.winner! })).plaintext
    }

    it('repoints the reference inside with the key, and seals it again', async () => {
        const { converted, key } = await protectedSource()
        const imported = await importInto(converted, key.slice())

        expect(imported.page).toContain('```etherpk-cipher')
        expect(imported.page).not.toContain('scan.')
        expect(await sealedText(imported.page, key)).toBe(`- ![scan](${NEW_REF})`)
        expect(imported.report).not.toContain('will not display')
        imported.dispose()
    })

    it('without the key, carries the document as it was and says its images will not display', async () => {
        const { converted, key, envelope } = await protectedSource()
        const imported = await importInto(converted)

        expect(imported.page).toContain(envelope)
        expect(await sealedText(imported.page, key)).toBe(`- ![scan](${OLD_REF})`)
        expect(imported.report).toContain('Images and files embedded in protected documents will not display')
        expect(imported.report).toContain('passphrase')
        imported.dispose()
    })

    it('leaves content sealed under another key as it was, and names the document', async () => {
        const otherKey = crypto.getRandomValues(new Uint8Array(32))
        const { converted, key, envelope } = await protectedSource({ sealedUnder: otherKey })
        const imported = await importInto(converted, key.slice())

        expect(imported.page).toContain(envelope)
        expect(imported.report).toContain('[[Vault Secrets]]')
        expect(imported.report).toContain('sealed under a key other than this graph’s')
        imported.dispose()
    })
})

/**
 * The Journal Template a Logseq, Obsidian or AS Notes source names travels the way an EtherPK
 * source's Graph Settings do (ADR 0145): in the converted graph's `settings`, written by the
 * materialiser to the new graph, beside the Template page it names.
 */
describe('the Journal Template through Import', () => {
    const sources: Array<[format: 'logseq' | 'obsidian' | 'asnotes', files: SourceFile[], template: string]> = [
        [
            'logseq',
            [src('logseq/config.edn', '{:default-templates {:journals "Daily"}}'), src('pages/Garden.md', '- Daily\n  template:: Daily\n  - water the beans')],
            '[[Templates]] Daily',
        ],
        [
            'obsidian',
            [
                src('.obsidian/templates.json', '{"folder": "Templates"}'),
                src('.obsidian/daily-notes.json', '{"template": "Templates/Daily"}'),
                src('Templates/Daily.md', '- water the beans'),
            ],
            'Daily',
        ],
        ['asnotes', [src('.asnotes/index.db', new Uint8Array([1])), src('templates/Journal.md', '- water the beans')], '[[Templates]] Journal'],
    ]

    for (const [format, files, template] of sources) {
        it(`writes a ${format} source's Journal Template to a folder's settings, beside the Template`, async () => {
            const converted = await convertSource(files, format)
            const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
            await materializeToFilesystem(converted, adapter, { format, reportDate: '2026-10-14' })
            expect(JSON.parse((await adapter.read('etherpk', 'settings.json')).text)).toEqual({ journalTemplate: template })
            const pages = await Promise.all((await adapter.list('pages')).map(async (e) => parseFrontmatter((await adapter.read('pages', e.name)).text).data))
            expect(pages.find((data) => data.title === template)?.template).toBe(true)
        })
    }

    it('writes no settings file when the source names no Journal Template', async () => {
        const converted = await convertSource([src('pages/Garden.md', '- water the beans')], 'logseq')
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await materializeToFilesystem(converted, adapter, { format: 'logseq', reportDate: '2026-10-14' })
        await expect(adapter.read('etherpk', 'settings.json')).rejects.toThrow()
    })

    it('sets the Journal Template in a synced graph’s settings', async () => {
        const converted = await convertSource(sources[0][1], 'logseq')
        const cache = await openGraphCache(`import-journal-template-${Math.floor(performance.now() * 1000)}`)
        const graph = createGraphSync({
            graphId: 'g-journal-template',
            rootDocId: '018f47a0-7b5d-7cc5-b5c1-f0fbcde23002',
            keyring: createGraphKeyring('g-journal-template'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: createLoopbackRelay().connect,
            debounceMs: 5,
        })
        await graph.ready()
        await materializeToServer(converted, { graph, assetStore: null, name: 'Garden' }, { format: 'logseq', reportDate: '2026-10-14' })
        expect(graph.getMeta().settings).toEqual({ journalTemplate: '[[Templates]] Daily' })
        const titles: string[] = []
        graph.registry().forEach((entry) => {
            if (entry.kind === 'page' && entry.title) titles.push(entry.title)
        })
        expect(titles).toContain('[[Templates]] Daily')
        graph.dispose()
        cache.dispose()
    })
})
