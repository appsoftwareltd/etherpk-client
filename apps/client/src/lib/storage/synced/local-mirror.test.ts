import { describe, expect, it, vi } from 'vitest'
import { parseGraphThemeFile } from '#lib/storage/fs/theme-files.js'
import type { ProtectionRecord } from '#lib/crypto/index.js'

import type { Bookmark } from '#lib/document/bookmarks/bookmarks.js'
import type { GraphTheme } from '#lib/document/publish/theme/graph-theme.js'
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'

import { RelayUnansweredError } from '#lib/sync/graph-sync.js'

import { AGENTS_MD_FILE, CLAUDE_MD_FILE, buildMirrorAgentsMdSection } from '#lib/storage/fs/agents-md.js'

import { MIRROR_MARKER_FILE, parseMirrorMarker } from './mirror-marker'
import { assetIdFromRef } from './server-asset-store'
import {
    type MirrorAssetResult,
    type MirrorSource,
    type MirrorStatus,
    type MirrorText,
    OFFLINE_MESSAGE,
    assetFileFates,
    classifyMirrorFailure,
    createLocalMirror,
    isMirrorMetadataFileName,
} from './local-mirror'

interface FakeDocument {
    docId: string
    kind: 'journal' | 'page'
    concept: string
    aliases?: string[]
    text: string
    /** Whether the store could confirm this text; false is a document still catching up. */
    settled?: boolean
}

interface FakeSource extends MirrorSource {
    /** Announce a change the way the store does: named for content, unnamed for the registry. */
    fire(concept?: string): void
    readCalls: string[][]
}

function source(docs: FakeDocument[], overrides: Partial<MirrorSource> = {}): FakeSource {
    const listeners = new Set<(change?: { concept: string }) => void>()
    const readCalls: string[][] = []
    return {
        readCalls,
        listDocuments: () => docs.map(({ docId, kind, concept, aliases }) => ({ docId, kind, concept, aliases })),
        async readTexts(docIds, onProgress) {
            readCalls.push([...docIds])
            const out = new Map<string, MirrorText>()
            for (const docId of docIds) {
                const doc = docs.find((entry) => entry.docId === docId)
                if (doc) out.set(docId, { text: doc.text, settled: doc.settled ?? true })
                onProgress?.(out.size, docIds.length)
            }
            return out
        },
        confirmRegistry: async () => true,
        onChange(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        fire(concept) {
            for (const listener of listeners) listener(concept ? { concept } : undefined)
        },
        ...overrides,
    }
}

/** A clock that only moves when a write asks it to, so an untouched file keeps its mtime. */
function tickingAdapter(): DirectoryAdapter {
    let clock = 0
    return createMemoryDirectoryAdapter({ now: () => ++clock })
}

async function textOf(adapter: DirectoryAdapter, subdir: 'journals' | 'pages', name: string): Promise<string> {
    return (await adapter.read(subdir, name)).text
}

async function namesIn(adapter: DirectoryAdapter, subdir: 'journals' | 'pages' | 'assets'): Promise<string[]> {
    return (await adapter.list(subdir)).map((entry) => entry.name).sort()
}

describe('local mirror', () => {
    it('writes materialized documents as plain markdown (journals + titled pages)', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([
                { docId: 'j1', kind: 'journal', concept: '2026-07-14', text: '- did a thing\n' },
                { docId: 'p1', kind: 'page', concept: 'Quantum Mechanics', text: 'The theory of the very small.\n' },
            ]),
            adapter,
        )
        await mirror.sync()

        expect(await textOf(adapter, 'journals', '2026-07-14.md')).toBe('- did a thing\n')
        expect(await textOf(adapter, 'pages', 'Quantum Mechanics.md')).toBe(
            '---\ntitle: Quantum Mechanics\n---\nThe theory of the very small.\n',
        )
        mirror.dispose()
    })

    it('merges the registry identity into a block the text already carries (ADR 0061)', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([
                {
                    docId: 'p1',
                    kind: 'page',
                    concept: 'Quantum Mechanics',
                    aliases: ['QM'],
                    text: '---\npublic: true\n---\nbody\n',
                },
                { docId: 'p2', kind: 'page', concept: 'Plain', text: 'no block here\n' },
                { docId: 'j1', kind: 'journal', concept: '2026-07-14', aliases: ['Launch day'], text: '- did a thing\n' },
                { docId: 'j2', kind: 'journal', concept: '2026-07-15', text: '- quiet\n' },
            ]),
            adapter,
        )
        await mirror.sync()

        expect(await textOf(adapter, 'pages', 'Quantum Mechanics.md')).toBe(
            '---\ntitle: Quantum Mechanics\npublic: true\naliases:\n  - QM\n---\nbody\n',
        )
        expect(await textOf(adapter, 'pages', 'Plain.md')).toBe('---\ntitle: Plain\n---\nno block here\n')
        expect(await textOf(adapter, 'journals', '2026-07-14.md')).toBe(
            '---\naliases:\n  - Launch day\n---\n- did a thing\n',
        )
        expect(await textOf(adapter, 'journals', '2026-07-15.md')).toBe('- quiet\n')
        mirror.dispose()
    })

    it('re-syncs when the source changes, and names only the document that changed', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' },
            { docId: 'p2', kind: 'page', concept: 'Other', text: 'untouched' },
        ]
        const feed = source(docs)
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
        await mirror.sync()
        expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('first')
        const untouchedAt = (await adapter.list('pages')).find((entry) => entry.name === 'Other.md')!.lastModified

        docs[0].text = 'second version'
        feed.fire('Doc')
        await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second version'))

        // The other document was neither re-read nor rewritten: a keystroke is one file.
        expect(feed.readCalls.at(-1)).toEqual(['p1'])
        expect((await adapter.list('pages')).find((entry) => entry.name === 'Other.md')!.lastModified).toBe(untouchedAt)
        mirror.dispose()
    })

    it('leaves a file alone when its bytes would not change', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'same' }]
        const feed = source(docs)
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
        await mirror.sync()
        const writtenAt = (await adapter.list('pages'))[0].lastModified

        // A change fires but the materialized text is identical - a git working tree must not
        // see every file's mtime move on every edit elsewhere in the graph.
        feed.fire('Doc')
        await mirror.sync()
        expect((await adapter.list('pages'))[0].lastModified).toBe(writtenAt)
        mirror.dispose()
    })

    it('is faithful: a document removed from the graph is deleted from the mirror', async () => {
        const adapter = tickingAdapter()
        const both = source([
            { docId: 'p1', kind: 'page', concept: 'Alpha', text: 'a' },
            { docId: 'p2', kind: 'page', concept: 'Beta', text: 'b' },
        ])
        const first = createLocalMirror(both, adapter)
        await first.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Alpha.md', 'Beta.md'])
        first.dispose()

        const second = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Alpha', text: 'a' }]), adapter)
        await second.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Alpha.md'])
        second.dispose()
    })

    it('deletes nothing while the registry is unconfirmed', async () => {
        const adapter = tickingAdapter()
        const seeded = createLocalMirror(
            source([
                { docId: 'p1', kind: 'page', concept: 'Alpha', text: 'a' },
                { docId: 'p2', kind: 'page', concept: 'Beta', text: 'b' },
            ]),
            adapter,
        )
        await seeded.sync()
        seeded.dispose()

        // Offline, "not in the registry" does not mean "deleted from the graph": the cached
        // registry can be a partial one, and a delete here is not recoverable from the folder.
        const offline = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Alpha', text: 'a' }], {
                confirmRegistry: async () => false,
            }),
            adapter,
        )
        await offline.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Alpha.md', 'Beta.md'])
        offline.dispose()
    })

    it('skips a document whose content could not be confirmed, rather than emptying its file', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Alpha', text: 'real content' }]
        const good = createLocalMirror(source(docs), adapter)
        await good.sync()
        good.dispose()

        // A second session on a warm cache used to read this document as empty and write that
        // over the real body. An unsettled read is now a skip, and the tab is told which.
        const cold = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Alpha', text: '', settled: false }]),
            adapter,
        )
        await cold.sync()
        expect(await textOf(adapter, 'pages', 'Alpha.md')).toContain('real content')
        expect(cold.status().skipped).toEqual(['Alpha'])
        cold.dispose()
    })

    it('writes both documents of a duplicated concept, and reports the collision', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([
                { docId: 'b', kind: 'page', concept: 'Foo', text: 'second body' },
                { docId: 'a', kind: 'page', concept: 'Foo', text: 'first body' },
            ]),
            adapter,
        )
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Foo (2).md', 'Foo.md'])
        expect(await textOf(adapter, 'pages', 'Foo.md')).toContain('first body')
        expect(await textOf(adapter, 'pages', 'Foo (2).md')).toContain('second body')
        expect(mirror.status().collisions).toEqual([{ concept: 'Foo', fileName: 'Foo (2).md' }])
        mirror.dispose()
    })

    it('names a journal moved off its date, so the file still says which day it is', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([
                { docId: 'b', kind: 'journal', concept: '2026-09-09', text: '- second' },
                { docId: 'a', kind: 'journal', concept: '2026-09-09', text: '- first' },
            ]),
            adapter,
        )
        await mirror.sync()
        expect(await textOf(adapter, 'journals', '2026-09-09.md')).toBe('- first')
        expect(await textOf(adapter, 'journals', '2026-09-09 (2).md')).toBe('---\ntitle: 2026-09-09\n---\n- second')
        mirror.dispose()
    })

    it('follows a renamed document to its new file and takes the old one away', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Old', text: 'body' }]
        const feed = source(docs)
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Old.md'])

        docs[0].concept = 'New'
        feed.fire()
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['New.md'])
        expect(await textOf(adapter, 'pages', 'New.md')).toBe('---\ntitle: New\n---\nbody')
        mirror.dispose()
    })

    it('rewrites a file that was edited or deleted behind its back', async () => {
        const adapter = tickingAdapter()
        const feed = source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }])
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
        await mirror.sync()

        // Editing a mirrored file is pointless by design (ADR 0008): the server is master.
        await adapter.write('pages', 'Doc.md', 'hand edited\n')
        await mirror.sync()
        expect(await textOf(adapter, 'pages', 'Doc.md')).toBe('---\ntitle: Doc\n---\nbody')

        await adapter.remove('pages', 'Doc.md')
        await mirror.sync()
        expect(await textOf(adapter, 'pages', 'Doc.md')).toBe('---\ntitle: Doc\n---\nbody')
        mirror.dispose()
    })

    describe('renaming', () => {
        /** A folder as the old mirror left it: lower-cased, hyphenated, each file claiming its title. */
        async function oldStyleFolder(entries: Array<[name: string, title: string, body: string]>) {
            const adapter = tickingAdapter()
            for (const [name, title, body] of entries) {
                await adapter.write('pages', name, `---\ntitle: ${title}\n---\n${body}`)
            }
            return adapter
        }

        it('renames a file the old rule wrote, keeping its content and leaving no stray', async () => {
            const adapter = await oldStyleFolder([['herb-garden.md', 'Herb Garden', 'body']])
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Herb Garden', text: 'body' }]),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'pages')).toEqual(['Herb Garden.md'])
            expect(await textOf(adapter, 'pages', 'Herb Garden.md')).toBe('---\ntitle: Herb Garden\n---\nbody')
            mirror.dispose()
        })

        it('renames a file whose name differs only in case, removing the old one first', async () => {
            // On a case-insensitive filesystem `accessibility.md` and `Accessibility.md` are the
            // same file: writing the new name lands in the old file, and removing the old name
            // afterwards would destroy the result. The old file goes first, so the order the
            // adapter sees is remove then write.
            const adapter = await oldStyleFolder([['accessibility.md', 'Accessibility', 'body']])
            const order: string[] = []
            const watched: DirectoryAdapter = {
                ...adapter,
                remove: async (subdir, name) => {
                    order.push(`remove ${name}`)
                    return adapter.remove(subdir, name)
                },
                write: async (subdir, name, text) => {
                    order.push(`write ${name}`)
                    return adapter.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Accessibility', text: 'body' }]),
                watched,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'pages')).toEqual(['Accessibility.md'])
            expect(order).toEqual(['remove accessibility.md', 'write Accessibility.md'])
            mirror.dispose()
        })

        it('removes the old file after the new one is written, so a failure leaves a copy', async () => {
            const adapter = await oldStyleFolder([['old-name.md', 'Old Name', 'body']])
            const order: string[] = []
            const watched: DirectoryAdapter = {
                ...adapter,
                remove: async (subdir, name) => {
                    order.push(`remove ${name}`)
                    return adapter.remove(subdir, name)
                },
                write: async (subdir, name, text) => {
                    order.push(`write ${name}`)
                    return adapter.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Old Name', text: 'body' }]),
                watched,
            )
            await mirror.sync()
            expect(order).toEqual(['write Old Name.md', 'remove old-name.md'])
            mirror.dispose()
        })

        it('renames even while the registry is unconfirmed: the old file is this document\'s own', async () => {
            const adapter = await oldStyleFolder([['herb-garden.md', 'Herb Garden', 'body']])
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Herb Garden', text: 'body' }], {
                    confirmRegistry: async () => false,
                }),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'pages')).toEqual(['Herb Garden.md'])
            mirror.dispose()
        })

        it('leaves an unconfirmed document on its old file, and lets nothing else take that name', async () => {
            // `foo-bar.md` is the only copy of "Foo Bar", whose content cannot be confirmed this
            // pass. "foo-bar" wants exactly that name. Writing it there would destroy the copy.
            const adapter = await oldStyleFolder([['foo-bar.md', 'Foo Bar', 'the only copy']])
            const mirror = createLocalMirror(
                source([
                    { docId: 'p1', kind: 'page', concept: 'Foo Bar', text: '', settled: false },
                    { docId: 'p2', kind: 'page', concept: 'foo-bar', text: 'newcomer' },
                ]),
                adapter,
            )
            await mirror.sync()
            expect(await textOf(adapter, 'pages', 'foo-bar.md')).toContain('the only copy')
            expect(mirror.status().skipped.sort()).toEqual(['Foo Bar', 'foo-bar'])
            mirror.dispose()
        })

        it('reports the migration as writes, not as collisions', async () => {
            const adapter = await oldStyleFolder([
                ['accessibility.md', 'Accessibility', 'a'],
                ['7-zip.md', '7-Zip', 'z'],
            ])
            const mirror = createLocalMirror(
                source([
                    { docId: 'p1', kind: 'page', concept: 'Accessibility', text: 'a' },
                    { docId: 'p2', kind: 'page', concept: '7-Zip', text: 'z' },
                ]),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'pages')).toEqual(['7-Zip.md', 'Accessibility.md'])
            expect(mirror.status().collisions).toEqual([])
            mirror.dispose()
        })
    })


    describe('assets', () => {
        const ID = '11111111-1111-4111-8111-111111111111'
        const OTHER = '99999999-9999-4999-8999-999999999999'
        const NAME = `diagram.${ID}.png`
        const REF = `../assets/${NAME}`
        const BYTES = new Uint8Array([1, 2, 3])

        /** An asset source over a graph that holds `ids`, naming each one after its own id. */
        function assetsOf(ids: string[], fetched: (id: string) => MirrorAssetResult = () => ({ bytes: BYTES, fileName: `asset.${ids[0]}.png` })) {
            const fetches: string[] = []
            return {
                fetches,
                listGraphAssets: async () => ids,
                assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                fetchAsset: async (assetId: string) => {
                    fetches.push(assetId)
                    return fetched(assetId)
                },
            }
        }

        it('downloads an asset the documents reference, under the name they use', async () => {
            const adapter = tickingAdapter()
            const graph = assetsOf([ID])
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: `![d](${REF})\n` }], graph),
                adapter,
            )
            await mirror.sync()
            expect(graph.fetches).toEqual([ID])
            expect((await adapter.readBinary('assets', NAME)).bytes).toEqual(BYTES)
            mirror.dispose()
        })

        it('backs up an asset no document references, under the name its own metadata carries', async () => {
            // An [[Orphaned Asset]] is part of the graph and counts against the account's
            // storage, so the copy the user owns has to hold it. Reference scanning could never
            // see one, and could never see an attachment used only inside a protected document.
            const adapter = tickingAdapter()
            const graph = assetsOf([ID], () => ({ bytes: BYTES, fileName: `orphan.${ID}.png` }))
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'no links here\n' }], graph),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'assets')).toEqual([`orphan.${ID}.png`])
            mirror.dispose()
        })

        it('does not download one it already holds', async () => {
            const adapter = tickingAdapter()
            await adapter.writeBinary('assets', NAME, BYTES)
            const graph = assetsOf([ID])
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: `![d](${REF})\n` }], graph),
                adapter,
            )
            await mirror.sync()
            expect(graph.fetches).toEqual([])
            mirror.dispose()
        })

        it('copies from the folder when a reference changes its name, rather than downloading again', async () => {
            const adapter = tickingAdapter()
            await adapter.writeBinary('assets', NAME, BYTES)
            const graph = assetsOf([ID])
            const renamed = `sketch.${ID}.png`
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: `![d](../assets/${renamed})\n` }], graph),
                adapter,
            )
            await mirror.sync()
            expect(graph.fetches).toEqual([])
            expect((await adapter.readBinary('assets', renamed)).bytes).toEqual(BYTES)
            // The name nothing points at any more goes, but never the last copy of a live asset.
            expect(await namesIn(adapter, 'assets')).toEqual([renamed])
            mirror.dispose()
        })

        it('reports one it could not fetch, and leaves the documents alone', async () => {
            const adapter = tickingAdapter()
            const mirror = createLocalMirror(
                source(
                    [{ docId: 'p1', kind: 'page', concept: 'Doc', text: `![d](${REF})\n` }],
                    assetsOf([ID], () => 'unavailable'),
                ),
                adapter,
            )
            await mirror.sync()
            expect(mirror.status().missingAssets).toEqual([NAME])
            expect(await textOf(adapter, 'pages', 'Doc.md')).toContain(REF)
            mirror.dispose()
        })

        it('names a link the graph cannot resolve, and the document holding it', async () => {
            // "Retried on the next full pass" was said of these too, so a graph whose documents
            // point at files an Import could not carry across reported 195 attachments as pending
            // for ever, and Mirror now changed nothing (2026-09-09).
            const adapter = tickingAdapter()
            const mirror = createLocalMirror(
                source(
                    [{ docId: 'p1', kind: 'page', concept: 'Doc', text: '![o](../assets/old-import.png)\n' }],
                    assetsOf([ID]),
                ),
                adapter,
            )
            await mirror.sync()
            expect(mirror.status().danglingLinks).toEqual([{ name: 'old-import.png', concept: 'Doc' }])
            expect(mirror.status().missingAssets).toEqual([])
            mirror.dispose()
        })

        it('removes a file once the graph no longer holds its asset', async () => {
            // Which is what cleaning up orphans from Settings does: the asset leaves the server's
            // list, so the next pass takes the folder's copy with it.
            const adapter = tickingAdapter()
            const held = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body\n' }], assetsOf([ID])),
                adapter,
            )
            await held.sync()
            expect(await namesIn(adapter, 'assets')).toHaveLength(1)
            held.dispose()

            const cleaned = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body\n' }], assetsOf([])),
                adapter,
            )
            await cleaned.sync()
            expect(await namesIn(adapter, 'assets')).toEqual([])
            cleaned.dispose()
        })

        it('leaves alone a file whose name is not one the mirror writes', async () => {
            // A folder picked by mistake - a website project, a Markdown vault - keeps its images
            // in assets/ too. The mirror only ever writes `<stem>.<uuid>.<ext>`, so a name without
            // that shape cannot be a copy it made, and deleting it would destroy the user's own
            // files.
            const adapter = tickingAdapter()
            await adapter.writeBinary('assets', 'photo.jpg', BYTES)
            await adapter.writeBinary('assets', 'logo.svg', BYTES)
            // A bare id carries no stem, so the mirror never wrote it either.
            await adapter.writeBinary('assets', `${OTHER}.png`, BYTES)
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body\n' }], assetsOf([])),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'assets')).toEqual([`${OTHER}.png`, 'logo.svg', 'photo.jpg'])
            // And they are not counted as the graph's attachments.
            expect(mirror.status().assets).toBe(0)
            mirror.dispose()
        })

        it('decides every file in assets/ with one rule, which the takeover dialog shares', () => {
            const idOf = (name: string) => assetIdFromRef(`../assets/${name}`)
            const names = [
                'photo.jpg',
                `${OTHER}.png`,
                `old.${OTHER}.png`,
                `diagram.${ID}.png`,
                `sketch.${ID}.png`,
            ]
            const wanted = new Map([[ID, new Set([`sketch.${ID}.png`])]])
            expect(Object.fromEntries(assetFileFates(names, idOf, new Set([ID]), wanted))).toEqual({
                // Not a name the mirror writes: never touched.
                'photo.jpg': 'foreign',
                [`${OTHER}.png`]: 'foreign',
                // The mirror's shape, for an asset the graph does not hold.
                [`old.${OTHER}.png`]: 'not-held',
                // A second copy of a held asset under a name no document uses, now that the
                // name the documents use is present.
                [`diagram.${ID}.png`]: 'stale-name',
                [`sketch.${ID}.png`]: 'held',
            })
            // Without the documents' references (the takeover dialog), a held file is only "held".
            expect(assetFileFates([`diagram.${ID}.png`], idOf, new Set([ID]), null).get(`diagram.${ID}.png`)).toBe('held')
        })

        it('still removes a file in its own name shape whose asset the graph does not hold', async () => {
            const adapter = tickingAdapter()
            await adapter.writeBinary('assets', `left-over.${OTHER}.png`, BYTES)
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body\n' }], assetsOf([])),
                adapter,
            )
            await mirror.sync()
            expect(await namesIn(adapter, 'assets')).toEqual([])
            mirror.dispose()
        })

        it('touches nothing when the graph is offline and its assets cannot be listed', async () => {
            const adapter = tickingAdapter()
            await adapter.writeBinary('assets', NAME, BYTES)
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body\n' }], {
                    listGraphAssets: async () => null,
                    assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                    fetchAsset: async () => 'unavailable' as const,
                }),
                adapter,
            )
            await mirror.sync()
            // Reconciling against a list that could not be fetched is the one unrecoverable move.
            expect(await namesIn(adapter, 'assets')).toEqual([NAME])
            mirror.dispose()
        })
    })


    it('carries Graph Settings and the graph name, so the folder is a complete export', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', settings: { defaultMaxImageDisplaySize: '300' } }),
            }),
            adapter,
        )
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'settings.json')).text)).toEqual({
            defaultMaxImageDisplaySize: '300',
        })
        expect(JSON.parse((await adapter.read('etherpk', 'graph.json')).text)).toEqual({ name: 'My Graph' })
        mirror.dispose()
    })

    it('rewrites settings.json when the person’s favourites empty, so it never keeps the shared list another Member’s favourites were in', async () => {
        // A folder mirrored before per-person lists (ADR 0159) holds the shared favourites. The
        // settings the source gives now carry the person's own list, left out when it is empty.
        const adapter = tickingAdapter()
        await adapter.write('etherpk', 'settings.json', `${JSON.stringify({ favourites: ['Garden', 'Cellar'] }, null, 2)}\n`)
        let settings: Record<string, unknown> | undefined = undefined
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', settings }),
            }),
            adapter,
        )
        // Not known (no lists read yet): the file is left as it is.
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'settings.json')).text)).toEqual({ favourites: ['Garden', 'Cellar'] })
        settings = {}
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'settings.json')).text)).toEqual({})
        mirror.dispose()

        // A folder with no settings.json does not grow an empty one.
        const fresh = tickingAdapter()
        const second = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], { metadata: () => ({ name: 'My Graph', settings: {} }) }),
            fresh,
        )
        await second.sync()
        expect((await fresh.list('etherpk')).map((e) => e.name)).not.toContain('settings.json')
        second.dispose()
    })

    it('carries Quick Notes as etherpk/quick-notes.json, and rewrites it only when they change', async () => {
        const adapter = tickingAdapter()
        let notes = [{ id: 'a', text: 'Ring the dentist', createdAt: 100 }]
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', quickNotes: notes }),
            }),
            adapter,
        )
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'quick-notes.json')).text)).toEqual(notes)
        const written = (await adapter.read('etherpk', 'quick-notes.json')).lastModified
        await mirror.sync()
        expect((await adapter.read('etherpk', 'quick-notes.json')).lastModified).toBe(written)
        notes = []
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'quick-notes.json')).text)).toEqual([])
        mirror.dispose()
    })

    it('carries the person’s PDF Bookmarks as etherpk/pdf-bookmarks.json', async () => {
        const adapter = tickingAdapter()
        const mark = { id: 'x', hash: 'a'.repeat(64), target: 'guide.pdf', name: 'guide.pdf', page: 2, createdAt: 1 }
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], { metadata: () => ({ name: 'My Graph', pdfBookmarks: [mark] }) }),
            adapter,
        )
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'pdf-bookmarks.json')).text)).toEqual([mark])
    })

    it('carries the person’s PDF annotations, and takes away a file no PDF names', async () => {
        const adapter = tickingAdapter()
        const name = `pdf-${'a'.repeat(64)}.json`
        const gone = `pdf-${'b'.repeat(64)}.json`
        await adapter.write('etherpk', gone, '{}')
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                pdfStates: async () => [{ name, text: '{"version":1}\n' }],
            }),
            adapter,
        )
        await mirror.sync()
        const names = (await adapter.list('etherpk')).map((e) => e.name)
        expect(names).toContain(name)
        expect(names).not.toContain(gone)
    })

    it('carries the person’s EBook bookmarks and highlights, and takes away a file no EBook names, leaving a PDF’s alone', async () => {
        const adapter = tickingAdapter()
        const name = `ebook-${'a'.repeat(64)}.json`
        const gone = `ebook-${'b'.repeat(64)}.json`
        const pdf = `pdf-${'c'.repeat(64)}.json`
        await adapter.write('etherpk', gone, '{}')
        await adapter.write('etherpk', pdf, '{}')
        const mark = { id: 'x', hash: 'a'.repeat(64), target: 'garden.epub', name: 'garden.epub', cfi: 'epubcfi(/6/4!/4/2:1)', fraction: 0.5, createdAt: 1 }
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                ebookStates: async () => [{ name, text: '{"version":1}\n' }],
                metadata: () => ({ name: 'My Graph', ebookBookmarks: [mark] }),
            }),
            adapter,
        )
        await mirror.sync()
        const names = (await adapter.list('etherpk')).map((e) => e.name)
        expect(names).toContain(name)
        expect(names).toContain(pdf)
        expect(names).not.toContain(gone)
        expect(JSON.parse((await adapter.read('etherpk', 'ebook-bookmarks.json')).text)).toEqual([mark])
    })

    it('names a person\'s PDF and EBook state as skipped when it cannot be brought up to date', async () => {
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], { pdfStates: async () => null, ebookStates: async () => null }),
            tickingAdapter(),
        )
        await mirror.sync()
        expect(mirror.status().skipped).toEqual(['Your annotations on PDFs', 'Your highlights on EBooks'])
    })

    it('carries the person’s records from extensions, and takes away a records file no collection names, leaving a PDF’s alone', async () => {
        const adapter = tickingAdapter()
        const name = 'records.garden.beds.json'
        const gone = 'records.garden.sheds.json'
        const pdf = `pdf-${'c'.repeat(64)}.json`
        await adapter.write('etherpk', gone, '{}')
        await adapter.write('etherpk', pdf, '{}')
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                personalRecords: async () => [{ name, text: '{"version":1,"records":{"a":1}}\n' }],
            }),
            adapter,
        )
        await mirror.sync()
        const names = (await adapter.list('etherpk')).map((e) => e.name)
        expect(names).toContain(name)
        expect(names).toContain(pdf)
        expect(names).not.toContain(gone)
        expect((await adapter.read('etherpk', name)).text).toBe('{"version":1,"records":{"a":1}}\n')
    })

    it('names the person’s records as skipped, and leaves their files alone, when they cannot be brought up to date', async () => {
        const adapter = tickingAdapter()
        await adapter.write('etherpk', 'records.garden.beds.json', '{}')
        const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], { personalRecords: async () => null }), adapter)
        await mirror.sync()
        expect(mirror.status().skipped).toEqual(['Your records from extensions'])
        expect((await adapter.list('etherpk')).map((e) => e.name)).toContain('records.garden.beds.json')
    })

    it('leaves PDF annotation files alone when they cannot be read just now', async () => {
        const adapter = tickingAdapter()
        const held = `pdf-${'a'.repeat(64)}.json`
        await adapter.write('etherpk', held, '{}')
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], { pdfStates: async () => null }),
            adapter,
        )
        await mirror.sync()
        expect((await adapter.list('etherpk')).map((e) => e.name)).toContain(held)
    })

    it('carries the person’s Bookmarks as etherpk/bookmarks.json, and rewrites it only when they change', async () => {
        const adapter = tickingAdapter()
        let bookmarks: Bookmark[] | undefined = undefined
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', ...(bookmarks ? { bookmarks } : {}) }),
            }),
            adapter,
        )
        // Not known (no member, or not read yet): no file is written.
        await mirror.sync()
        expect((await adapter.list('etherpk')).map((e) => e.name)).not.toContain('bookmarks.json')
        bookmarks = [{ id: 'a', concept: 'Garden', line: 2, text: 'water the beans', createdAt: 100 }]
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'bookmarks.json')).text)).toEqual(bookmarks)
        const written = (await adapter.read('etherpk', 'bookmarks.json')).lastModified
        await mirror.sync()
        expect((await adapter.read('etherpk', 'bookmarks.json')).lastModified).toBe(written)
        bookmarks = []
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'bookmarks.json')).text)).toEqual([])
        mirror.dispose()
    })

    it('counts etherpk/bookmarks.json among the files the mirror itself writes', () => {
        expect(isMirrorMetadataFileName('bookmarks.json')).toBe(true)
        expect(isMirrorMetadataFileName('quick-notes.json')).toBe(true)
        expect(isMirrorMetadataFileName('notes.json')).toBe(false)
    })

    it('carries the Graph Dictionary as etherpk/dictionary.txt, and writes no file for a graph without words', async () => {
        const adapter = tickingAdapter()
        let words: string[] = []
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', spellingDictionary: words }),
            }),
            adapter,
        )
        await mirror.sync()
        expect((await adapter.list('etherpk')).map((e) => e.name)).not.toContain('dictionary.txt')
        words = ['zebra', 'Kubernetes']
        await mirror.sync()
        expect((await adapter.read('etherpk', 'dictionary.txt')).text).toBe('Kubernetes\nzebra\n')
        words = []
        await mirror.sync()
        expect((await adapter.read('etherpk', 'dictionary.txt')).text).toBe('')
        mirror.dispose()
    })

    it('carries themes as etherpk/theme-<id>.jsonc and removes the file of a theme the graph no longer has', async () => {
        const adapter = tickingAdapter()
        let themes: GraphTheme[] = [{ id: 'mine', name: 'Mine', files: { 'theme.json': '{"name":"mine","contract":1}' } }]
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', themes }),
            }),
            adapter,
        )
        await mirror.sync()
        expect(parseGraphThemeFile((await adapter.read('etherpk', 'theme-mine.jsonc')).text, 'mine')).toEqual(themes[0])
        const written = (await adapter.read('etherpk', 'theme-mine.jsonc')).lastModified
        await mirror.sync()
        expect((await adapter.read('etherpk', 'theme-mine.jsonc')).lastModified).toBe(written)
        themes = [{ id: 'other', name: 'Other', files: {} }]
        await mirror.sync()
        expect((await adapter.list('etherpk')).map((e) => e.name).filter((n) => n.startsWith('theme-'))).toEqual(['theme-other.jsonc'])
        mirror.dispose()
    })

    it('writes both of two documents with one name on the pass that first confirms the earlier one', async () => {
        // Found by the exclusion property test (2026-12-03). The second document was written as
        // `Garden (2).md` while the first could not be confirmed. Once it could, the plan read that
        // file as the first document's, removed it to free the name, and wrote only the first: the
        // second was missing from the folder until the next pass.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p0', kind: 'page', concept: 'Garden', text: 'first\n', settled: false },
            { docId: 'p2', kind: 'page', concept: 'Garden', text: 'second\n' },
        ]
        const mirror = createLocalMirror(source(docs), adapter)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden (2).md'])

        docs[0].settled = true
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden (2).md', 'Garden.md'])
        expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('first')
        expect(await textOf(adapter, 'pages', 'Garden (2).md')).toContain('second')
        expect(mirror.status()).toMatchObject({ documents: 2, skipped: [] })
        mirror.dispose()
    })

    it('keeps every document of three with one name when the earliest is confirmed last', async () => {
        // Found by the exclusion property test (2026-12-03). With three documents of one title, the
        // plan read the second one's file as the first's. The first was written to its own name and
        // then removed "its old file", which the second had just been written to.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p1', kind: 'page', concept: 'Attic', text: 'first\n', settled: false },
            { docId: 'p2', kind: 'page', concept: 'Attic', text: 'second\n' },
            { docId: 'p3', kind: 'page', concept: 'Attic', text: 'third\n' },
        ]
        const mirror = createLocalMirror(source(docs), adapter)
        await mirror.sync()
        docs[0].settled = true
        await mirror.sync()

        const names = await namesIn(adapter, 'pages')
        expect(names).toHaveLength(3)
        const texts = await Promise.all(names.map((name) => textOf(adapter, 'pages', name)))
        expect(texts.map((text) => text.split('---\n')[2]).sort()).toEqual(['first\n', 'second\n', 'third\n'])
        mirror.dispose()
    })

    it('leaves no second file behind when a name is written in another case', async () => {
        // Found by the exclusion property test (2026-12-03). On a filesystem that tells `garden (2).md`
        // from `Garden (2).md`, writing one beside the other left both, and the mirror never saw
        // the older one again: its model of the folder holds one file for each name without case.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p0', kind: 'page', concept: 'Garden', text: 'beans\n' },
            { docId: 'p1', kind: 'page', concept: 'Cellar', text: 'jars\n' },
        ]
        const mirror = createLocalMirror(source(docs), adapter)
        await mirror.sync()
        docs.push({ docId: 'p2', kind: 'page', concept: 'Garden', text: 'peas\n' })
        await mirror.sync()
        docs[1].concept = 'garden'
        await mirror.sync()
        docs[0].concept = 'Cellar'
        await mirror.sync()

        const names = await namesIn(adapter, 'pages')
        expect(names).toHaveLength(3)
        expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(3)
        mirror.dispose()
    })

    it('ends with one file for each of two documents of one title and one text, whatever case the old files were in', async () => {
        const adapter = tickingAdapter()
        await adapter.ensureSkeleton()
        await adapter.write('pages', 'garden.md', '---\ntitle: Garden\n---\nbeans\n')
        await adapter.write('pages', 'Garden (2).md', '---\ntitle: Garden\n---\nbeans\n')
        // The plan pairs the first with `garden.md`, which is renamed, and the second with
        // `Garden (2).md`, which is already its name.
        const docs: FakeDocument[] = [
            { docId: 'p0', kind: 'page', concept: 'Garden', text: 'beans\n' },
            { docId: 'p1', kind: 'page', concept: 'Garden', text: 'beans\n' },
        ]
        const mirror = createLocalMirror(source(docs), adapter)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden (2).md', 'Garden.md'])
        mirror.dispose()
    })

    it('removes the file of a deleted document that shared its name with others', async () => {
        // Found by the exclusion property test (2026-12-03). The plan read the deleted document's
        // file as the old file of one that was not due a write, and a document's old file was kept
        // whenever its content had not been read on the pass, so the stray stayed for good.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p0', kind: 'page', concept: 'Garden', text: 'beans\n' },
            { docId: 'p1', kind: 'page', concept: 'garden', text: 'jars\n' },
        ]
        const mirror = createLocalMirror(source(docs), adapter)
        await mirror.sync()
        docs.push({ docId: 'p2', kind: 'page', concept: 'Garden', text: 'peas\n' })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toHaveLength(3)

        docs.pop()
        await mirror.sync()
        const names = await namesIn(adapter, 'pages')
        expect(names).toHaveLength(2)
        expect((await Promise.all(names.map((name) => textOf(adapter, 'pages', name)))).join('')).not.toContain('peas')
        mirror.dispose()
    })

    it('carries the copier’s protection record as etherpk/protection.json, and removes it only when the graph has none (ADR 0093)', async () => {
        const RECORD: ProtectionRecord = {
            v: 1,
            fingerprint: 'ZmluZ2VycHJpbnQ',
            kdf: { m: 8192, t: 1, p: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA' },
            wrapped: 'd3JhcHBlZA',
        }
        const adapter = tickingAdapter()
        let protection: ProtectionRecord | null | undefined = RECORD
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                metadata: () => ({ name: 'My Graph', protection }),
            }),
            adapter,
        )
        await mirror.sync()
        expect(JSON.parse((await adapter.read('etherpk', 'protection.json')).text)).toEqual(RECORD)
        const written = (await adapter.read('etherpk', 'protection.json')).lastModified
        await mirror.sync()
        expect((await adapter.read('etherpk', 'protection.json')).lastModified).toBe(written)
        // Not knowable right now (a vault that could not be read) is not the same as none.
        protection = undefined
        await mirror.sync()
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(true)
        protection = null
        await mirror.sync()
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(false)
        mirror.dispose()
    })

    describe('failure', () => {
        function failingAdapter(error: Error): DirectoryAdapter {
            const inner = tickingAdapter()
            return { ...inner, write: async () => { throw error } }
        }

        it('pauses and says so when the folder permission is gone', async () => {
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]),
                failingAdapter(new DOMException('denied', 'NotAllowedError')),
            )
            await mirror.sync()
            expect(mirror.status().paused).toEqual({
                kind: 'permission',
                message: 'EtherPK no longer has permission to write to this folder.',
            })
            expect(mirror.status().running).toBe(false)
            mirror.dispose()
        })

        it('pauses when the folder itself has gone', async () => {
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]),
                failingAdapter(new DOMException('missing', 'NotFoundError')),
            )
            await mirror.sync()
            expect(mirror.status().paused?.kind).toBe('folder')
            mirror.dispose()
        })

        it('retries an ordinary failure before giving up, and resumes on request', async () => {
            const adapter = tickingAdapter()
            let failures = 1
            const flaky: DirectoryAdapter = {
                ...adapter,
                write: async (subdir, name, text) => {
                    if (failures-- > 0) throw new Error('disk was busy')
                    return adapter.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]),
                flaky,
                { retryDelaysMs: [0] },
            )
            await mirror.sync()
            await vi.waitFor(async () => expect(await namesIn(adapter, 'pages')).toEqual(['Doc.md']))
            expect(mirror.status().paused).toBeUndefined()
            mirror.dispose()
        })

        it('says, while a retry waits, that it is waiting for the Sync Server', async () => {
            let reads = 0
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }], {
                    async readTexts() {
                        reads += 1
                        throw new RelayUnansweredError('the sync relay did not answer a watermark check')
                    },
                }),
                tickingAdapter(),
                { retryDelaysMs: [60_000] },
            )
            await mirror.sync()
            expect(reads).toBe(1)
            expect(mirror.status().paused).toBeUndefined()
            expect(mirror.status().retrying).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE })
            mirror.dispose()
        })

        it('pauses as offline, in words, when the Sync Server stays out of reach', async () => {
            let reachable = false
            const adapter = tickingAdapter()
            const docs = [{ docId: 'p1', kind: 'page' as const, concept: 'Doc', text: 'body' }]
            const plain = source(docs)
            const mirror = createLocalMirror(
                source(docs, {
                    async readTexts(docIds, onProgress) {
                        if (!reachable) throw new RelayUnansweredError('the sync relay did not answer a watermark check')
                        return plain.readTexts(docIds, onProgress)
                    },
                }),
                adapter,
                { retryDelaysMs: [] },
            )
            await mirror.sync()
            expect(mirror.status().paused).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE })
            expect(mirror.status().retrying).toBeUndefined()

            reachable = true
            mirror.resume()
            await vi.waitFor(async () => expect(await namesIn(adapter, 'pages')).toEqual(['Doc.md']))
            expect(mirror.status().paused).toBeUndefined()
            mirror.dispose()
        })

        it('gives up after its retries, then writes everything once resumed', async () => {
            const adapter = tickingAdapter()
            let failing = true
            const flaky: DirectoryAdapter = {
                ...adapter,
                write: async (subdir, name, text) => {
                    if (failing) throw new Error('disk was busy')
                    return adapter.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]),
                flaky,
                { retryDelaysMs: [] },
            )
            await mirror.sync()
            expect(mirror.status().paused?.kind).toBe('error')

            failing = false
            mirror.resume()
            await vi.waitFor(async () => expect(await namesIn(adapter, 'pages')).toEqual(['Doc.md']))
            expect(mirror.status().paused).toBeUndefined()
            mirror.dispose()
        })
    })

    describe('progress', () => {
        it('reports each phase of a full pass, so a long one can be shown', async () => {
            const adapter = tickingAdapter()
            const mirror = createLocalMirror(
                source(
                    [
                        {
                            docId: 'p1',
                            kind: 'page',
                            concept: 'One',
                            text: '![d](../assets/a.22222222-2222-4222-8222-222222222222.png)',
                        },
                        { docId: 'p2', kind: 'page', concept: 'Two', text: 'body' },
                    ],
                    {
                        listGraphAssets: async () => ['22222222-2222-4222-8222-222222222222'],
                        assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                        fetchAsset: async () => ({ bytes: new Uint8Array([1]), fileName: 'a.png' }),
                    },
                ),
                adapter,
            )
            const seen: Array<{ kind: string; phase: string; done: number; total: number }> = []
            mirror.onStatus((status: MirrorStatus) => {
                if (status.pass) {
                    seen.push({ kind: status.pass.kind, ...status.pass.progress })
                }
            })
            await mirror.sync()

            // The four phases a pass does, in the order it does them.
            expect([...new Set(seen.map((entry) => entry.phase))]).toEqual(['scanning', 'reading', 'writing', 'assets'])
            expect(seen.every((entry) => entry.kind === 'full')).toBe(true)
            expect(seen.some((entry) => entry.phase === 'reading' && entry.done === 2 && entry.total === 2)).toBe(true)
            expect(seen.some((entry) => entry.phase === 'writing' && entry.done === 2 && entry.total === 2)).toBe(true)
            expect(seen.some((entry) => entry.phase === 'assets' && entry.done === 1 && entry.total === 1)).toBe(true)
            // Nothing claims to be running once the pass is over.
            expect(mirror.status().pass).toBeUndefined()
            mirror.dispose()
        })

        it('marks a one-document rewrite as targeted, so nothing announces it', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' }]
            const feed = source(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            await mirror.sync()

            const kinds: string[] = []
            mirror.onStatus((status) => {
                if (status.pass) kinds.push(status.pass.kind)
            })
            docs[0].text = 'second'
            feed.fire('Doc')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'))
            expect(kinds.length).toBeGreaterThan(0)
            expect(kinds.every((kind) => kind === 'targeted')).toBe(true)
            mirror.dispose()
        })
    })

    describe('lifecycle', () => {
        /** A source whose text reads can be held open, so a pass can be caught mid-flight. */
        function slowSource(docs: FakeDocument[]) {
            let release: () => void = () => {}
            const gate = new Promise<void>((resolve) => (release = resolve))
            const feed = source(docs)
            const readTexts = feed.readTexts
            feed.readTexts = async (docIds, onProgress) => {
                await gate
                return readTexts(docIds, onProgress)
            }
            return { feed, release: () => release() }
        }

        it('marks the pass start asked for as requested, and the full pass a change set off during it as not', async () => {
            // On load the graph's metadata settles while the first pass runs (the protection record
            // is read, the person's lists arrive), and each such change takes a full pass of its own.
            // A host that showed every full pass told the person twice that the folder was mirrored.
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' }]
            const { feed, release } = slowSource(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            const passes: Array<{ kind: string; requested: boolean }> = []
            let last: { kind: string; requested: boolean } | undefined
            mirror.onStatus((status) => {
                const now = status.pass && { kind: status.pass.kind, requested: status.pass.requested }
                if (now && (now.kind !== last?.kind || now.requested !== last?.requested || !last)) passes.push(now)
                last = now
            })
            mirror.start() // held at its read
            await new Promise((resolve) => setTimeout(resolve, 20))
            feed.fire() // an unnamed change: settings, the protection record, a registry move
            release()
            await vi.waitFor(() => expect(passes).toHaveLength(2))
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            expect(passes).toEqual([
                { kind: 'full', requested: true },
                { kind: 'full', requested: false },
            ])
            mirror.dispose()
        })

        it('marks a resume and Mirror now as requested too, and a failed pass’s retry still', async () => {
            const adapter = tickingAdapter()
            let failures = 1
            const flaky: DirectoryAdapter = {
                ...adapter,
                write: async (subdir, name, text) => {
                    if (failures > 0) {
                        failures--
                        throw new Error('disk was busy')
                    }
                    return adapter.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]), flaky, {
                debounceMs: 0,
                retryDelaysMs: [0],
            })
            // One entry per pass: the first status that carries it.
            const requested: boolean[] = []
            let inPass = false
            mirror.onStatus((status) => {
                if (status.pass && !inPass) requested.push(status.pass.requested)
                inPass = status.pass !== undefined
            })
            mirror.start()
            // The first pass fails on its write and is retried: the retry is still the pass start asked for.
            await vi.waitFor(async () => expect(await namesIn(adapter, 'pages')).toEqual(['Doc.md']))
            await mirror.sync()
            mirror.stop()
            mirror.resume()
            await vi.waitFor(() => expect(requested).toHaveLength(4))
            expect(requested).toEqual([true, true, true, true])
            mirror.dispose()
        })

        it('resolves Mirror now only once a full pass has actually ended', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' }]
            const { feed, release } = slowSource(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start() // a pass is now in flight, held at its read

            let settled = false
            const now = mirror.sync().then(() => (settled = true))
            await new Promise((resolve) => setTimeout(resolve, 20))
            // Still waiting: the pass under way has not ended, so neither has "Mirror now".
            expect(settled).toBe(false)
            release()
            await now
            expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('first')
            expect(mirror.status().lastSyncAt).toBeDefined()
            mirror.dispose()
        })

        it('stops where it is when stopped mid-pass, and finishes the job when started again', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [
                { docId: 'p1', kind: 'page', concept: 'One', text: 'one' },
                { docId: 'p2', kind: 'page', concept: 'Two', text: 'two' },
            ]
            const { feed, release } = slowSource(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            const first = mirror.sync()
            mirror.stop()
            release()
            await first
            // Nothing was written after the stop, and the pass does not count as a sync.
            expect(await namesIn(adapter, 'pages')).toEqual([])
            expect(mirror.status().lastSyncAt).toBeUndefined()

            await mirror.sync()
            expect(await namesIn(adapter, 'pages')).toEqual(['One.md', 'Two.md'])
            mirror.dispose()
        })

        it('writes nothing once disposed, even with a read still in flight', async () => {
            const adapter = tickingAdapter()
            const { feed, release } = slowSource([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }])
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            const pass = mirror.sync()
            mirror.dispose()
            release()
            await pass
            expect(await namesIn(adapter, 'pages')).toEqual([])
        })

        it('does not start over the top of a pause; resume is the way back', async () => {
            const mirror = createLocalMirror(
                source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'body' }]),
                { ...tickingAdapter(), write: async () => { throw new DOMException('denied', 'NotAllowedError') } },
            )
            await mirror.sync()
            expect(mirror.status().paused?.kind).toBe('permission')
            mirror.start()
            expect(mirror.status().running).toBe(false)
            expect(mirror.status().paused?.kind).toBe('permission')
            mirror.dispose()
        })

        it('folds a pass waiting on the debounce into Mirror now', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' }]
            const feed = source(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 60_000 })
            await mirror.sync()
            docs[0].text = 'second'
            feed.fire('Doc') // scheduled a minute out
            await mirror.sync() // ...but "now" means now
            expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second')
            mirror.dispose()
        })
    })

    describe('cost', () => {
        const ID = '44444444-4444-4444-8444-444444444444'
        function countingAssets() {
            let listings = 0
            return {
                listings: () => listings,
                listGraphAssets: async () => {
                    listings += 1
                    return [ID]
                },
                assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                fetchAsset: async () => ({ bytes: new Uint8Array([1]), fileName: `a.${ID}.png` }),
            }
        }

        it('asks the server for its assets on a full pass, but not for a keystroke', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first' }]
            const graph = countingAssets()
            const feed = source(docs, graph)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            await mirror.sync()
            expect(graph.listings()).toBe(1)

            // A content change that references nothing new costs no server call and no listing.
            docs[0].text = 'second'
            feed.fire('Doc')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'))
            expect(graph.listings()).toBe(1)

            // The full pass already backed the asset up under its own name, unreferenced.
            expect(await namesIn(adapter, 'assets')).toEqual([`a.${ID}.png`])

            // A change that pastes it in under a new name does cost the pass, because the folder
            // has to hold the name the document now uses.
            docs[0].text = `second ![a](../assets/pasted.${ID}.png)`
            feed.fire('Doc')
            await vi.waitFor(async () => expect(await namesIn(adapter, 'assets')).toContain(`pasted.${ID}.png`))
            expect(graph.listings()).toBe(2)
            mirror.dispose()
        })

        it('fetches the assets again when a protected document changes, whose references it cannot read', async () => {
            // A protected document is mirrored as ciphertext: an image pasted into it adds no
            // reference the mirror can see, so any change to one may have added an attachment.
            const adapter = tickingAdapter()
            const sealed = (body: string) => '```etherpk-cipher\n' + body + '\n```'
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Vault', text: sealed('AQQAAAGZaLmAAGZha2UtZW52ZWxvcGU') }]
            const graph = countingAssets()
            const feed = source(docs, graph)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            await mirror.sync()
            expect(graph.listings()).toBe(1)

            docs[0].text = sealed('AQQAAAGZaLmAAG5ldy1lbnZlbG9wZS13aXRoLWFuLWltYWdl')
            feed.fire('Vault')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Vault.md')).toContain('AG5ldy1lbnZl'))
            await vi.waitFor(() => expect(graph.listings()).toBe(2))
            mirror.dispose()
        })

        it('announces progress in steps, not once per file', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = Array.from({ length: 120 }, (_, n) => ({
                docId: `p${n}`,
                kind: 'page' as const,
                concept: `Page ${n}`,
                text: `body ${n}`,
            }))
            const mirror = createLocalMirror(source(docs), adapter)
            let announcements = 0
            mirror.onStatus(() => (announcements += 1))
            await mirror.sync()
            // Four phases over 120 documents: well under one announcement per document.
            expect(announcements).toBeLessThan(40)
            expect(await namesIn(adapter, 'pages')).toHaveLength(120)
            mirror.dispose()
        })
    })


    describe('edits made elsewhere', () => {
        /**
         * A graph edited on another device. A browser tab hears live updates only for the
         * documents it shows, so an edit elsewhere to any other document fires no change here;
         * the only way to learn of it is to ask the server, which `docsBehind` stands in for.
         * Reading a document catches it up, as the store's `readTexts` does.
         */
        function editedElsewhere(docs: FakeDocument[]) {
            const behind = new Set<string>()
            const asked: string[][] = []
            let reachable = true
            const base = source(docs)
            const src: FakeSource = {
                ...base,
                async readTexts(docIds, onProgress) {
                    const out = await base.readTexts(docIds, onProgress)
                    for (const docId of docIds) behind.delete(docId)
                    return out
                },
                async docsBehind(docIds) {
                    asked.push([...docIds])
                    return reachable ? docIds.filter((docId) => behind.has(docId)) : null
                },
            }
            return {
                src,
                asked,
                edit(docId: string, text: string) {
                    docs.find((doc) => doc.docId === docId)!.text = text
                    behind.add(docId)
                },
                setReachable(value: boolean) {
                    reachable = value
                },
            }
        }

        it('Mirror now writes a document edited on another device that this tab never opened', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([
                { docId: 'p1', kind: 'page', concept: 'Guest Notes', text: 'first\n' },
                { docId: 'p2', kind: 'page', concept: 'Other', text: 'other\n' },
            ])
            const mirror = createLocalMirror(graph.src, adapter)
            await mirror.sync()
            expect(await textOf(adapter, 'pages', 'Guest Notes.md')).toContain('first')

            // No change event: this tab is not subscribed to a document it is not showing.
            graph.edit('p1', 'first\nremote edit\n')
            await mirror.sync()

            expect(await textOf(adapter, 'pages', 'Guest Notes.md')).toContain('remote edit')
            // A full pass asks about every document, not only the ones it is about to write.
            expect(graph.asked.at(-1)?.sort()).toEqual(['p1', 'p2'])
            expect(mirror.status().changesElsewhereUnchecked).toBe(false)
            mirror.dispose()
        })

        it('asks on a timer while it runs, so the folder catches up without Mirror now', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 20 })
            mirror.start()
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('first'))

            graph.edit('p1', 'second\n')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'), {
                timeout: 2000,
            })
            mirror.dispose()
        })

        it('does not announce a write for a timed check that finds nothing', async () => {
            // The toolbar dot turns amber for every pass it hears about. A check every couple of
            // minutes that changes nothing must not blink it.
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            let now = 1
            const mirror = createLocalMirror(graph.src, adapter, {
                debounceMs: 0,
                catchUpIntervalMs: 10,
                now: () => now,
            })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBe(1))
            const syncing: boolean[] = []
            mirror.onStatus((status) => syncing.push(status.syncing))
            now = 2
            const checks = graph.asked.length
            await vi.waitFor(() => expect(graph.asked.length).toBeGreaterThan(checks + 1))
            // A check that answered moves "last checked" on, and never says it is writing.
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBe(2))
            expect(syncing).not.toContain(true)
            mirror.dispose()
        })

        it('does not call the folder checked while the server cannot be asked', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            graph.setReachable(false)
            const mirror = createLocalMirror(graph.src, adapter)
            await mirror.sync()
            // Offline, a document edited elsewhere may be missing, so the status must not say
            // the folder matches the graph.
            expect(mirror.status().changesElsewhereUnchecked).toBe(true)

            graph.setReachable(true)
            await mirror.sync()
            expect(mirror.status().changesElsewhereUnchecked).toBe(false)
            mirror.dispose()
        })

        it('asks again sooner after a check the server could not answer', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            graph.setReachable(false)
            const mirror = createLocalMirror(graph.src, adapter, {
                debounceMs: 0,
                catchUpIntervalMs: 60_000,
                catchUpRetryMs: 10,
            })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().changesElsewhereUnchecked).toBe(true))
            graph.setReachable(true)
            await vi.waitFor(() => expect(mirror.status().changesElsewhereUnchecked).toBe(false), { timeout: 2000 })
            mirror.dispose()
        })

        it('does not run its timed check in the middle of a retry backoff', async () => {
            // A failed pass waits out a backoff before its retry. A timed check armed before the
            // failure must not start a pass inside that wait.
            const adapter = tickingAdapter()
            let failNext = false
            let failed = false
            const failing: DirectoryAdapter = {
                ...adapter,
                async write(subdir, name, text) {
                    if (failNext) {
                        failNext = false
                        failed = true
                        throw new Error('disk hiccup')
                    }
                    return adapter.write(subdir, name, text)
                },
            }
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }]
            const graph = editedElsewhere(docs)
            const mirror = createLocalMirror(graph.src, failing, {
                debounceMs: 0,
                catchUpIntervalMs: 150,
                retryDelaysMs: [700],
            })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBeDefined(), { interval: 5 })

            // A keystroke's targeted pass, while the timed check is armed, fails to write.
            docs[0].text = 'second\n'
            failNext = true
            graph.src.fire('Doc')
            await vi.waitFor(() => expect(failed).toBe(true), { interval: 5 })
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false), { interval: 5 })
            const asked = graph.asked.length
            await new Promise((resolve) => setTimeout(resolve, 350))
            expect(graph.asked.length).toBe(asked)

            // The retry itself still runs, and writes the change.
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'), {
                timeout: 2000,
            })
            mirror.dispose()
        })

        it('stops asking once stopped', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 10 })
            mirror.start()
            await vi.waitFor(() => expect(graph.asked.length).toBeGreaterThan(1))
            mirror.stop()
            const asked = graph.asked.length
            await new Promise((resolve) => setTimeout(resolve, 60))
            expect(graph.asked.length).toBe(asked)
            mirror.dispose()
        })

        it('a keystroke’s pass does not ask the server about edits elsewhere', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }]
            const graph = editedElsewhere(docs)
            const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 60_000 })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBeDefined())
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            expect(graph.asked).toHaveLength(1)

            docs[0].text = 'second\n'
            graph.src.fire('Doc')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'))
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            expect(graph.asked).toHaveLength(1)
            mirror.dispose()
        })

        it('a timed check the server cannot answer announces no write and does not call the folder checked', async () => {
            const adapter = tickingAdapter()
            const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
            graph.setReachable(false)
            let now = 1
            const mirror = createLocalMirror(graph.src, adapter, {
                debounceMs: 0,
                catchUpIntervalMs: 60_000,
                catchUpRetryMs: 10,
                now: () => now,
            })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBe(1))
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            const syncing: boolean[] = []
            mirror.onStatus((status) => syncing.push(status.syncing))
            now = 2
            const checks = graph.asked.length
            await vi.waitFor(() => expect(graph.asked.length).toBeGreaterThan(checks + 1))

            expect(syncing).not.toContain(true)
            expect(mirror.status().lastSyncAt).toBe(1)
            mirror.dispose()
        })

        /**
         * Fake the mirror's timers only: a pass hashes what it writes with Web Crypto, which no fake
         * clock moves, so these wait for a pass on real event-loop turns instead.
         */
        function fakeMirrorTimers() {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        }
        async function until(done: () => boolean | Promise<boolean>): Promise<void> {
            for (let turn = 0; turn < 2_000; turn++) {
                if (await done()) return
                await new Promise((resolve) => setImmediate(resolve))
            }
            throw new Error('the mirror did not get there')
        }
        const settled = (mirror: { status(): MirrorStatus }) => until(() => mirror.status().lastSyncAt !== undefined && !mirror.status().syncing)

        it('a timed check that finds a document behind asks once, and writes it in that check', async () => {
            fakeMirrorTimers()
            try {
                const adapter = tickingAdapter()
                const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
                const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 1_000 })
                mirror.start()
                await settled(mirror)
                expect(graph.asked).toHaveLength(1)

                graph.edit('p1', 'second\n')
                vi.advanceTimersByTime(1_000)
                await until(async () => (await textOf(adapter, 'pages', 'Doc.md')).includes('second'))
                await settled(mirror)
                expect(graph.asked).toHaveLength(2)
                mirror.dispose()
            } finally {
                vi.useRealTimers()
            }
        })

        it('keystroke passes do not push the timed check back', async () => {
            fakeMirrorTimers()
            try {
                const adapter = tickingAdapter()
                const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }]
                const graph = editedElsewhere(docs)
                const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 100 })
                mirror.start()
                await settled(mirror)
                expect(graph.asked).toHaveLength(1)

                for (const text of ['second\n', 'third\n']) {
                    vi.advanceTimersByTime(40)
                    docs[0].text = text
                    graph.src.fire('Doc')
                    vi.advanceTimersByTime(0)
                    await until(async () => (await textOf(adapter, 'pages', 'Doc.md')).includes(text))
                    await settled(mirror)
                }
                expect(graph.asked).toHaveLength(1)
                vi.advanceTimersByTime(30)
                await until(() => graph.asked.length === 2)
                mirror.dispose()
            } finally {
                vi.useRealTimers()
            }
        })

        it('Mirror now moves the timed check on from its own question, leaving one timer', async () => {
            fakeMirrorTimers()
            try {
                const adapter = tickingAdapter()
                const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
                const mirror = createLocalMirror(graph.src, adapter, { debounceMs: 0, catchUpIntervalMs: 100 })
                mirror.start()
                await settled(mirror)
                expect(graph.asked).toHaveLength(1)
                vi.advanceTimersByTime(50)
                await mirror.sync()
                expect(graph.asked).toHaveLength(2)
                expect(vi.getTimerCount()).toBe(1)

                vi.advanceTimersByTime(80)
                await settled(mirror)
                expect(graph.asked).toHaveLength(2)
                vi.advanceTimersByTime(20)
                await until(() => graph.asked.length === 3)
                mirror.dispose()
            } finally {
                vi.useRealTimers()
            }
        })

        it('the retry after a failed pass is a full pass, and asks the server again', async () => {
            const adapter = tickingAdapter()
            let failNext = false
            const failing: DirectoryAdapter = {
                ...adapter,
                async write(subdir, name, text) {
                    if (failNext) {
                        failNext = false
                        throw new Error('disk hiccup')
                    }
                    return adapter.write(subdir, name, text)
                },
            }
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }]
            const graph = editedElsewhere(docs)
            const mirror = createLocalMirror(graph.src, failing, { debounceMs: 0, catchUpIntervalMs: 60_000, retryDelaysMs: [10] })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBeDefined())
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            expect(graph.asked).toHaveLength(1)

            docs[0].text = 'second\n'
            failNext = true
            graph.src.fire('Doc')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Doc.md')).toContain('second'))
            await vi.waitFor(() => expect(mirror.status().syncing).toBe(false))
            expect(graph.asked).toHaveLength(2)
            mirror.dispose()
        })

        it('writes nothing when disposed while the server is being asked', async () => {
            const adapter = tickingAdapter()
            let answer: ((behind: string[]) => void) | undefined
            const asking = source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }], {
                docsBehind: () => new Promise<string[]>((resolve) => (answer = resolve)),
            })
            const mirror = createLocalMirror(asking, adapter)
            const synced = mirror.sync()
            await vi.waitFor(() => expect(answer).toBeDefined())
            mirror.dispose()
            answer!([])
            await synced
            expect(await namesIn(adapter, 'pages')).toEqual([])
            expect(asking.readCalls).toEqual([])
        })

        it('a timed check stopped while the server is being asked does not call the folder checked', async () => {
            const adapter = tickingAdapter()
            let gate: ((behind: string[]) => void) | undefined
            let holding = false
            const asking = source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }], {
                docsBehind: () => (holding ? new Promise<string[]>((resolve) => (gate = resolve)) : Promise.resolve([])),
            })
            let now = 1
            const mirror = createLocalMirror(asking, adapter, { debounceMs: 0, catchUpIntervalMs: 10, now: () => now })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBe(1))
            holding = true
            now = 2
            await vi.waitFor(() => expect(gate).toBeDefined())
            mirror.stop()
            gate!([])
            await new Promise((resolve) => setTimeout(resolve, 20))
            expect(mirror.status().lastSyncAt).toBe(1)
            mirror.dispose()
        })

        it('a source that cannot ask about edits elsewhere is never reported unchecked, and arms no check', async () => {
            fakeMirrorTimers()
            try {
                const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }]), tickingAdapter(), {
                    debounceMs: 0,
                    catchUpIntervalMs: 100,
                })
                mirror.start()
                await settled(mirror)
                expect(mirror.status().changesElsewhereUnchecked).toBe(false)
                expect(vi.getTimerCount()).toBe(0)
                mirror.dispose()
            } finally {
                vi.useRealTimers()
            }
        })

        it('Mirror now leaves no timed check behind', async () => {
            fakeMirrorTimers()
            try {
                const graph = editedElsewhere([{ docId: 'p1', kind: 'page', concept: 'Doc', text: 'first\n' }])
                const mirror = createLocalMirror(graph.src, tickingAdapter(), { catchUpIntervalMs: 100 })
                await mirror.sync()
                expect(graph.asked).toHaveLength(1)
                expect(vi.getTimerCount()).toBe(0)
                mirror.dispose()
            } finally {
                vi.useRealTimers()
            }
        })
    })

    it('reports what it holds, for the Mirror tab to show', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source(
                [
                    {
                        docId: 'p1',
                        kind: 'page',
                        concept: 'Doc',
                        text: '![d](../assets/a.33333333-3333-4333-8333-333333333333.png)',
                    },
                ],
                {
                    listGraphAssets: async () => ['33333333-3333-4333-8333-333333333333'],
                    assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                    fetchAsset: async () => ({ bytes: new Uint8Array([1]), fileName: 'a.png' }),
                },
            ),
            adapter,
            { folder: 'my-notes', now: () => 1234 },
        )
        const seen: number[] = []
        mirror.onStatus((status) => seen.push(status.documents))
        await mirror.sync()
        const status = mirror.status()
        expect(status).toMatchObject({ folder: 'my-notes', documents: 1, assets: 1, lastSyncAt: 1234, running: true })
        expect(seen.length).toBeGreaterThan(0)
        mirror.dispose()
    })
})

describe('local mirror — names, failures and the pass lifecycle', () => {
    it('counts every metadata file it writes as its own, and nothing else', () => {
        for (const name of ['settings.json', 'graph.json', 'mirror.json', 'dictionary.txt', 'protection.json', 'theme-garden.jsonc', 'records.garden.beds.json']) {
            expect(isMirrorMetadataFileName(name), name).toBe(true)
        }
        for (const name of ['notes.md', 'garden.json', 'theme-garden.json']) expect(isMirrorMetadataFileName(name), name).toBe(false)
    })

    it('says a folder the browser may not write to has lost its permission, and an unknown failure in plain words', () => {
        expect(classifyMirrorFailure(new DOMException('blocked', 'SecurityError')).kind).toBe('permission')
        expect(classifyMirrorFailure(new DOMException('gone', 'NotFoundError')).kind).toBe('folder')
        expect(classifyMirrorFailure(new Error('disk full'))).toEqual({ kind: 'error', message: 'disk full' })
        expect(classifyMirrorFailure(new Error(''))).toEqual({ kind: 'error', message: 'Writing to the folder failed.' })
        expect(classifyMirrorFailure(null)).toEqual({ kind: 'error', message: 'Writing to the folder failed.' })
    })

    it('calls any failure offline while the browser is offline, and none while it is online or unknown', () => {
        try {
            vi.stubGlobal('navigator', { onLine: false })
            expect(classifyMirrorFailure(new Error('fetch failed'))).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE })
            vi.stubGlobal('navigator', { onLine: true })
            expect(classifyMirrorFailure(new Error('fetch failed')).kind).toBe('error')
            vi.stubGlobal('navigator', undefined)
            expect(classifyMirrorFailure(new Error('fetch failed')).kind).toBe('error')
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('reads an unchanged folder once per session, not on every full pass', async () => {
        const base = tickingAdapter()
        const reads: string[] = []
        const adapter: DirectoryAdapter = {
            ...base,
            async read(subdir, name) {
                reads.push(`${subdir}/${name}`)
                return base.read(subdir, name)
            },
        }
        const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'water the beans\n' }]), adapter)
        await mirror.sync()
        await mirror.sync()
        const second = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'water the beans\n' }]), adapter)
        reads.length = 0
        await second.sync()
        // A new session reads the file once to learn what it holds.
        expect(reads.filter((path) => path.startsWith('pages/'))).toEqual(['pages/Garden.md'])
        reads.length = 0
        await second.sync()
        expect(reads.filter((path) => path.startsWith('pages/'))).toEqual([])
        mirror.dispose()
        second.dispose()
    })

    it('counts only markdown files while scanning the folder', async () => {
        const adapter = tickingAdapter()
        await adapter.ensureSkeleton()
        await adapter.write('pages', 'Kitchen.md', '---\ntitle: Kitchen\n---\n')
        await adapter.write('pages', 'notes.txt', 'not a page')
        const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Kitchen', text: '' }]), adapter)
        const scanning: number[] = []
        mirror.onStatus((status) => {
            if (status.pass?.progress.phase === 'scanning') scanning.push(status.pass.progress.total)
        })
        await mirror.sync()
        // The pass opens at 0 of 0, before the folder has been listed.
        expect(Math.max(...scanning)).toBe(1)
        mirror.dispose()
    })

    it('rewrites a file whose aliases changed even when its text did not', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'water the beans\n' }]
        const feed = source(docs)
        const mirror = createLocalMirror(feed, adapter)
        await mirror.sync()
        docs[0].aliases = ['Allotment']
        await mirror.sync()
        expect(await textOf(adapter, 'pages', 'Garden.md')).toBe('---\ntitle: Garden\naliases:\n  - Allotment\n---\nwater the beans\n')
        mirror.dispose()
    })

    it('announces a long pass every 25 documents and at its last, not per document', async () => {
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = Array.from({ length: 60 }, (_, i) => ({ docId: `p${i}`, kind: 'page', concept: `Garden ${i}`, text: 'water the beans\n' }))
        const mirror = createLocalMirror(source(docs), adapter)
        const writing: number[] = []
        mirror.onStatus((status) => {
            if (status.pass?.progress.phase === 'writing') writing.push(status.pass.progress.done)
        })
        await mirror.sync()
        expect(writing).toEqual([0, 25, 50, 60])
        mirror.dispose()
    })

    it('fetches no more assets at once than its concurrency allows', async () => {
        const ids = Array.from({ length: 5 }, (_, i) => `${i}1111111-1111-4111-8111-111111111111`)
        let inFlight = 0
        let most = 0
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'no links\n' }], {
                listGraphAssets: async () => ids,
                assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                fetchAsset: async (assetId: string) => {
                    inFlight++
                    most = Math.max(most, inFlight)
                    await new Promise((resolve) => setTimeout(resolve, 5))
                    inFlight--
                    return { bytes: new Uint8Array([1]), fileName: `photo.${assetId}.png` }
                },
            }),
            adapter,
            { assetConcurrency: 2 },
        )
        await mirror.sync()
        expect(most).toBe(2)
        expect(await namesIn(adapter, 'assets')).toHaveLength(5)
        mirror.dispose()
    })

    describe('assets that will not come down', () => {
        const ID = '21111111-1111-4111-8111-111111111111'
        const NAME = `diagram.${ID}.png`

        function graphWith(fetchAsset: MirrorSource['fetchAsset']) {
            return source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: `![d](../assets/${NAME})\n` }], {
                listGraphAssets: async () => [ID],
                assetIdOf: (name: string) => assetIdFromRef(`../assets/${name}`),
                fetchAsset,
            })
        }

        it('reports an asset whose download failed and carries on', async () => {
            const mirror = createLocalMirror(
                graphWith(async () => {
                    throw new Error('the download timed out')
                }),
                tickingAdapter(),
            )
            await mirror.sync()
            expect(mirror.status().missingAssets).toEqual([NAME])
            expect(mirror.status().paused).toBeUndefined()
            expect(mirror.status().lastSyncAt).toBeDefined()
            mirror.dispose()
        })

        it('pauses when the folder refuses an asset, rather than reporting it missing', async () => {
            const adapter: DirectoryAdapter = {
                ...tickingAdapter(),
                async writeBinary() {
                    throw new DOMException('denied', 'NotAllowedError')
                },
            }
            const mirror = createLocalMirror(graphWith(async () => ({ bytes: new Uint8Array([1]), fileName: NAME })), adapter)
            await mirror.sync()
            expect(mirror.status().paused?.kind).toBe('permission')
            mirror.dispose()
        })

        it('writes an asset it already holds under the wanted name no second time', async () => {
            const base = tickingAdapter()
            const written: string[] = []
            const adapter: DirectoryAdapter = {
                ...base,
                async writeBinary(subdir, name, bytes) {
                    written.push(name)
                    return base.writeBinary(subdir, name, bytes)
                },
            }
            const mirror = createLocalMirror(graphWith(async () => ({ bytes: new Uint8Array([1]), fileName: NAME })), adapter)
            await mirror.sync()
            expect(written).toEqual([NAME])
            await mirror.sync()
            expect(written).toEqual([NAME])
            mirror.dispose()
        })
    })

    describe('lifecycle', () => {
        /** An adapter that counts passes: every pass starts by making sure the folders exist. */
        function countingAdapter() {
            const base = tickingAdapter()
            const counts = { passes: 0 }
            const adapter: DirectoryAdapter = {
                ...base,
                async ensureSkeleton() {
                    counts.passes++
                    return base.ensureSkeleton()
                },
            }
            return { adapter, counts }
        }

        const idle = (mirror: { status(): MirrorStatus }) => vi.waitFor(() => expect(mirror.status().syncing).toBe(false))

        it('start says it is running at once, mirrors the folder, and follows changes after that', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' }]
            const feed = source(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            const heard: MirrorStatus[] = []
            mirror.onStatus((status) => heard.push(status))
            mirror.start()
            expect(heard[0]?.running).toBe(true)
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('first'))
            await idle(mirror)

            docs[0].text = 'second\n'
            feed.fire('Garden')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('second'))
            mirror.dispose()
        })

        it('starting a running mirror again starts no second pass', async () => {
            const { adapter, counts } = countingAdapter()
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), adapter, { debounceMs: 0 })
            mirror.start()
            await idle(mirror)
            mirror.start()
            await new Promise((resolve) => setTimeout(resolve, 20))
            expect(counts.passes).toBe(1)
            mirror.dispose()
        })

        it('stop stops following changes and says so', async () => {
            const { adapter, counts } = countingAdapter()
            const feed = source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }])
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start()
            await idle(mirror)
            const heard: MirrorStatus[] = []
            mirror.onStatus((status) => heard.push(status))
            mirror.stop()
            expect(heard.map((s) => s.running)).toEqual([false])
            feed.fire('Garden')
            feed.fire()
            await new Promise((resolve) => setTimeout(resolve, 20))
            expect(counts.passes).toBe(1)
            mirror.dispose()
        })

        it('a change waiting on the debounce runs no pass once stopped or disposed', async () => {
            for (const end of ['stop', 'dispose'] as const) {
                const { adapter, counts } = countingAdapter()
                const feed = source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }])
                const mirror = createLocalMirror(feed, adapter, { debounceMs: 10 })
                mirror.start()
                await idle(mirror)
                feed.fire('Garden')
                mirror[end]()
                await new Promise((resolve) => setTimeout(resolve, 40))
                expect(counts.passes, end).toBe(1)
                mirror.dispose()
            }
        })

        it('Mirror now does nothing once disposed', async () => {
            const { adapter, counts } = countingAdapter()
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), adapter)
            mirror.dispose()
            await mirror.sync()
            expect(counts.passes).toBe(0)
            expect(mirror.status().running).toBe(false)
        })

        it('a disposed mirror tells no listener how its last pass ended', async () => {
            const adapter = tickingAdapter()
            let release: () => void = () => {}
            const gate = new Promise<void>((resolve) => (release = resolve))
            const feed = source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }])
            const readTexts = feed.readTexts
            feed.readTexts = async (docIds, onProgress) => {
                await gate
                return readTexts(docIds, onProgress)
            }
            const mirror = createLocalMirror(feed, adapter)
            const pass = mirror.sync()
            const heard: MirrorStatus[] = []
            mirror.onStatus((status) => heard.push(status))
            mirror.dispose()
            release()
            await pass
            expect(heard).toEqual([])
        })

        it('a status listener that unsubscribed hears nothing more', async () => {
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), tickingAdapter())
            const heard: MirrorStatus[] = []
            const stop = mirror.onStatus((status) => heard.push(status))
            stop()
            await mirror.sync()
            expect(heard).toEqual([])
            mirror.dispose()
        })

        it('retries a failed pass on its backoff, then pauses once the retries run out', async () => {
            let writes = 0
            const base = tickingAdapter()
            const adapter: DirectoryAdapter = {
                ...base,
                async write() {
                    writes++
                    throw new Error('disk full')
                },
            }
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), adapter, {
                retryDelaysMs: [0, 0],
            })
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().paused?.kind).toBe('error'))
            expect(writes).toBe(3)
            expect(mirror.status().running).toBe(false)
            expect(mirror.status().retrying).toBeUndefined()
            mirror.dispose()
        })

        it('a pass that succeeds after a failure clears the retrying state', async () => {
            let failures = 1
            const base = tickingAdapter()
            const adapter: DirectoryAdapter = {
                ...base,
                async write(subdir, name, text) {
                    if (failures-- > 0) throw new Error('disk full')
                    return base.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), adapter, {
                retryDelaysMs: [0],
            })
            const retrying: boolean[] = []
            mirror.onStatus((status) => retrying.push(status.retrying !== undefined))
            mirror.start()
            await vi.waitFor(() => expect(mirror.status().lastSyncAt).toBeDefined())
            await idle(mirror)
            expect(retrying).toContain(true)
            expect(mirror.status().retrying).toBeUndefined()
            expect(mirror.status().paused).toBeUndefined()
            mirror.dispose()
        })

        it('resume clears a pause and mirrors the folder again', async () => {
            let denied = true
            const base = tickingAdapter()
            const adapter: DirectoryAdapter = {
                ...base,
                async write(subdir, name, text) {
                    if (denied) throw new DOMException('denied', 'NotAllowedError')
                    return base.write(subdir, name, text)
                },
            }
            const mirror = createLocalMirror(source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }]), adapter)
            await mirror.sync()
            expect(mirror.status().paused?.kind).toBe('permission')
            denied = false
            mirror.resume()
            expect(mirror.status()).toMatchObject({ running: true, paused: undefined })
            await vi.waitFor(async () => expect(await textOf(base, 'pages', 'Garden.md')).toContain('x'))
            mirror.dispose()
        })

        it('resume after a stop follows changes again and sweeps the folder', async () => {
            const adapter = tickingAdapter()
            const docs: FakeDocument[] = [
                { docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' },
                { docId: 'p2', kind: 'page', concept: 'Shed', text: 'tools\n' },
            ]
            const feed = source(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start()
            await idle(mirror)
            mirror.stop()
            // While stopped, Shed leaves the graph.
            docs.pop()
            mirror.resume()
            await vi.waitFor(async () => expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md']))
            await idle(mirror)
            docs[0].text = 'second\n'
            feed.fire('Garden')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('second'))
            mirror.dispose()
        })

        it('stopping a stopped mirror is harmless', () => {
            const mirror = createLocalMirror(source([]), tickingAdapter())
            mirror.stop()
            expect(() => mirror.stop()).not.toThrow()
            mirror.dispose()
        })

        it('a change made while a pass is writing is mirrored once that pass ends', async () => {
            const adapter = tickingAdapter()
            let release: () => void = () => {}
            const gate = new Promise<void>((resolve) => (release = resolve))
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' }]
            const feed = source(docs)
            const readTexts = feed.readTexts
            let reads = 0
            feed.readTexts = async (docIds, onProgress) => {
                if (reads++ === 0) await gate
                return readTexts(docIds, onProgress)
            }
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start()
            await vi.waitFor(() => expect(reads).toBe(1))
            docs[0].text = 'second\n'
            feed.fire('Garden')
            release()
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('second'))
            mirror.dispose()
        })

        it('a pass for one document’s edit lists no folder', async () => {
            const base = tickingAdapter()
            let lists = 0
            const adapter: DirectoryAdapter = {
                ...base,
                async list(subdir) {
                    lists++
                    return base.list(subdir)
                },
            }
            const docs: FakeDocument[] = [{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' }]
            const feed = source(docs)
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start()
            await idle(mirror)
            lists = 0
            docs[0].text = 'second\n'
            feed.fire('Garden')
            await vi.waitFor(async () => expect(await textOf(base, 'pages', 'Garden.md')).toContain('second'))
            await idle(mirror)
            expect(lists).toBe(0)
            mirror.dispose()
        })

        it('asks about edits elsewhere on a timer only while mirroring continuously', async () => {
            const asked: number[] = []
            const feed = source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'x\n' }], {
                async docsBehind() {
                    asked.push(asked.length)
                    return []
                },
            })
            // One Mirror now: no timer is left behind.
            const once = createLocalMirror(feed, tickingAdapter(), { catchUpIntervalMs: 5 })
            await once.sync()
            await new Promise((resolve) => setTimeout(resolve, 40))
            expect(asked).toHaveLength(1)
            once.dispose()

            // Continuous: asked again on the interval, until stopped.
            asked.length = 0
            const continuous = createLocalMirror(feed, tickingAdapter(), { catchUpIntervalMs: 5 })
            continuous.start()
            await vi.waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(3))
            continuous.stop()
            await idle(continuous)
            const after = asked.length
            await new Promise((resolve) => setTimeout(resolve, 40))
            expect(asked).toHaveLength(after)
            continuous.dispose()
        })

        it('a document written once is not read again for the next document’s edit', async () => {
            const docs: FakeDocument[] = [
                { docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' },
                { docId: 'p2', kind: 'page', concept: 'Shed', text: 'first\n' },
            ]
            const feed = source(docs)
            const adapter = tickingAdapter()
            const mirror = createLocalMirror(feed, adapter, { debounceMs: 0 })
            mirror.start()
            await idle(mirror)

            docs[0].text = 'second\n'
            feed.fire('Garden')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Garden.md')).toContain('second'))
            await idle(mirror)
            docs[1].text = 'second\n'
            feed.fire('Shed')
            await vi.waitFor(async () => expect(await textOf(adapter, 'pages', 'Shed.md')).toContain('second'))
            await idle(mirror)
            expect(feed.readCalls.at(-1)).toEqual(['p2'])
            mirror.dispose()
        })

        it('Mirror now with nothing changed reads no document', async () => {
            const feed = source([{ docId: 'p1', kind: 'page', concept: 'Garden', text: 'first\n' }])
            const mirror = createLocalMirror(feed, tickingAdapter())
            await mirror.sync()
            const reads = feed.readCalls.length
            await mirror.sync()
            expect(feed.readCalls).toHaveLength(reads)
            mirror.dispose()
        })
    })
})

describe('local mirror — the marker and the note for agents', () => {
    const GRAPH_ID = '6f1c2a3b-0000-4000-8000-00000000abcd'
    const garden = () => [{ docId: 'p1', kind: 'page' as const, concept: 'Garden', text: '- water the beans\n' }]

    async function markerIn(adapter: DirectoryAdapter) {
        return (await adapter.exists('etherpk', MIRROR_MARKER_FILE)) ? parseMirrorMarker((await adapter.read('etherpk', MIRROR_MARKER_FILE)).text) : null
    }

    it('marks the folder as this graph’s mirror before it writes any document', async () => {
        const adapter = tickingAdapter()
        const order: string[] = []
        const watched: DirectoryAdapter = {
            ...adapter,
            write: async (subdir, name, text, expected) => {
                order.push(`${subdir}/${name}`)
                return adapter.write(subdir, name, text, expected)
            },
        }
        const mirror = createLocalMirror(source(garden(), { metadata: () => ({ name: 'Garden' }) }), watched, { marker: { graphId: GRAPH_ID } })
        await mirror.sync()
        expect(await markerIn(adapter)).toEqual({ graphId: GRAPH_ID, name: 'Garden' })
        // A folder half-written by a first pass that failed is a mirror already.
        expect(order.indexOf(`etherpk/${MIRROR_MARKER_FILE}`)).toBeLessThan(order.indexOf('pages/Garden.md'))
        mirror.dispose()
    })

    it('writes AGENTS.md and CLAUDE.md telling an agent the folder is read only, and keeps the person’s own notes in them', async () => {
        const adapter = tickingAdapter()
        await adapter.writeRootFile(AGENTS_MD_FILE, '# My notes\n')
        const mirror = createLocalMirror(source(garden()), adapter, { marker: { graphId: GRAPH_ID } })
        await mirror.sync()
        const agents = (await adapter.readRootFile(AGENTS_MD_FILE))!.text
        expect(agents.startsWith('# My notes\n')).toBe(true)
        expect(agents).toContain(buildMirrorAgentsMdSection())
        expect((await adapter.readRootFile(CLAUDE_MD_FILE))!.text).toContain('@AGENTS.md')
        // A file at the root is never a stray: the second pass leaves both where they are.
        await mirror.sync()
        expect((await adapter.readRootFile(AGENTS_MD_FILE))!.text).toBe(agents)
        mirror.dispose()
    })

    it('writes neither the marker nor the note for agents when run without a marker, as an export runs it', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(source(garden(), { metadata: () => ({ name: 'Garden' }) }), adapter)
        await mirror.sync()
        expect(await markerIn(adapter)).toBeNull()
        expect(await adapter.readRootFile(AGENTS_MD_FILE)).toBeNull()
        expect(await adapter.readRootFile(CLAUDE_MD_FILE)).toBeNull()
        mirror.dispose()
    })

    it('puts the marker back when it is deleted by hand, and follows the graph’s new name', async () => {
        const adapter = tickingAdapter()
        let name = 'Garden'
        const mirror = createLocalMirror(source(garden(), { metadata: () => ({ name }) }), adapter, { marker: { graphId: GRAPH_ID } })
        await mirror.sync()
        await adapter.remove('etherpk', MIRROR_MARKER_FILE)
        name = 'Allotment'
        await mirror.sync()
        expect(await markerIn(adapter)).toEqual({ graphId: GRAPH_ID, name: 'Allotment' })
        mirror.dispose()
    })

    it('reverts a hand edit and deletes a page added by hand: the folder is the mirror’s', async () => {
        // What a folder graph opened over a mirror would lose (ADR 0008), and why the marker exists.
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(source(garden()), adapter, { marker: { graphId: GRAPH_ID } })
        await mirror.sync()
        await adapter.write('pages', 'Garden.md', '- water the beans\n- sow the peas\n')
        await adapter.write('pages', 'Kitchen.md', '- clean the oven\n')
        await mirror.sync()
        expect(await textOf(adapter, 'pages', 'Garden.md')).toBe('---\ntitle: Garden\n---\n- water the beans\n')
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        mirror.dispose()
    })

    it('unmark stops the mirror, waits for the pass under way, then takes the marker out for good', async () => {
        const adapter = tickingAdapter()
        let release!: () => void
        const held = new Promise<void>((resolve) => {
            release = resolve
        })
        let reached!: () => void
        const atMarker = new Promise<void>((resolve) => {
            reached = resolve
        })
        // The first pass stops where it reads the marker before writing it: a removal that does not
        // wait for the pass lands here, and the pass then writes the marker back.
        const watched: DirectoryAdapter = {
            ...adapter,
            read: async (subdir, name) => {
                if (subdir === 'etherpk' && name === MIRROR_MARKER_FILE) {
                    reached()
                    await held
                }
                return adapter.read(subdir, name)
            },
        }
        const mirror = createLocalMirror(source(garden()), watched, { marker: { graphId: GRAPH_ID } })
        mirror.start()
        await atMarker
        const unmarked = mirror.unmark()
        release()
        await unmarked
        expect(await markerIn(adapter)).toBeNull()
        expect(mirror.status().running).toBe(false)
        // Nothing comes back afterwards: no timer or later pass writes it again.
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(await markerIn(adapter)).toBeNull()
        mirror.dispose()
    })

    it('unmark keeps the folder’s other files, the note for agents included', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(source(garden()), adapter, { marker: { graphId: GRAPH_ID } })
        await mirror.sync()
        await mirror.unmark()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect((await adapter.readRootFile(AGENTS_MD_FILE))!.text).toContain(buildMirrorAgentsMdSection())
        mirror.dispose()
    })
})
