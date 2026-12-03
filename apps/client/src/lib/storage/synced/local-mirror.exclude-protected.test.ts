/**
 * A [[Local Mirror]] or an [[Export]] that excludes [[Protected Document]]s (ADR 0216): their
 * files, the copier's protection record and the Favourites that name them stay out of the copy,
 * and come back when the option is switched off.
 */
import { describe, expect, it } from 'vitest'

import type { ProtectionRecord } from '#lib/crypto/index.js'
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'

import { createLocalMirror } from './local-mirror'
import { type FakeDocument, fakeSource, namesIn, sealed, tickingAdapter } from './mirror-test-source'

const RECORD: ProtectionRecord = {
    v: 1,
    fingerprint: 'ZmluZ2VycHJpbnQ',
    kdf: { m: 8192, t: 1, p: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA' },
    wrapped: 'd3JhcHBlZA',
}

function graph(): FakeDocument[] {
    return [
        { docId: 'j1', kind: 'journal', concept: '2026-07-14', text: '- see [[Cellar]]\n' },
        { docId: 'p1', kind: 'page', concept: 'Garden', text: 'beans\n' },
        { docId: 'p2', kind: 'page', concept: 'Cellar', aliases: ['Vault'], text: sealed('c2VhbGVk') },
    ]
}

async function settingsOf(adapter: DirectoryAdapter): Promise<Record<string, unknown>> {
    return JSON.parse((await adapter.read('etherpk', 'settings.json')).text) as Record<string, unknown>
}

describe('local mirror, excluding protected documents', () => {
    it('writes neither a protected document nor the protection record, and counts what it excluded', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            fakeSource(graph(), { metadata: () => ({ name: 'Home', protection: RECORD }) }),
            adapter,
            { excludeProtected: true },
        )
        await mirror.sync()

        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect(await namesIn(adapter, 'journals')).toEqual(['2026-07-14.md'])
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(false)
        expect(mirror.status()).toMatchObject({ documents: 2, excludedProtected: 1, skipped: [] })
        // A link to an excluded page stays as it was written.
        expect((await adapter.read('journals', '2026-07-14.md')).text).toBe('- see [[Cellar]]\n')
        mirror.dispose()
    })

    it('counts nothing as excluded while the option is off', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(fakeSource(graph(), { metadata: () => ({ protection: RECORD }) }), adapter)
        await mirror.sync()

        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(true)
        expect(mirror.status().excludedProtected).toBe(0)
        mirror.dispose()
    })

    it('removes the files and the record when the option is switched on, and writes them back when it is switched off', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(fakeSource(graph(), { metadata: () => ({ protection: RECORD }) }), adapter)
        await mirror.sync()
        const garden = (await adapter.read('pages', 'Garden.md')).lastModified

        mirror.setExcludeProtected(true)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(false)
        expect(mirror.status()).toMatchObject({ documents: 2, excludedProtected: 1 })
        // Nothing else was rewritten to get there.
        expect((await adapter.read('pages', 'Garden.md')).lastModified).toBe(garden)

        mirror.setExcludeProtected(false)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])
        expect((await adapter.read('pages', 'Cellar.md')).text).toContain('etherpk-cipher')
        expect(JSON.parse((await adapter.read('etherpk', 'protection.json')).text)).toEqual(RECORD)
        expect(mirror.status()).toMatchObject({ documents: 3, excludedProtected: 0 })
        mirror.dispose()
    })

    it('switching the option on a running mirror runs the pass by itself', async () => {
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(fakeSource(graph()), adapter, { debounceMs: 0 })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])

        mirror.setExcludeProtected(true)
        await expect.poll(() => namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        mirror.dispose()
    })

    it('removes a file left by an earlier session without waiting for the registry to be confirmed', async () => {
        // The page was protected while no mirror ran, so the folder still holds its readable text.
        const adapter = tickingAdapter()
        await adapter.ensureSkeleton()
        await adapter.write('pages', 'Cellar.md', '---\ntitle: Cellar\n---\nthe combination is 12 34\n')
        await adapter.write('pages', 'Stray.md', '---\ntitle: Stray\n---\nnot in the graph\n')
        const mirror = createLocalMirror(fakeSource(graph(), { confirmRegistry: async () => false }), adapter, {
            excludeProtected: true,
        })
        await mirror.sync()

        // The stray waits for a confirmed registry, as ever. The protected page's own file does not.
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md', 'Stray.md'])
        mirror.dispose()
    })

    it('removes a page’s file on the pass that sees it protected, and writes it again once it is not', async () => {
        const adapter = tickingAdapter()
        const docs = graph()
        const feed = fakeSource(docs)
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 0, excludeProtected: true })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])

        docs[1].text = sealed('Z2FyZGVu')
        feed.fire('Garden')
        await expect.poll(() => namesIn(adapter, 'pages')).toEqual([])
        await expect.poll(() => mirror.status().excludedProtected).toBe(2)

        docs[1].text = 'beans and peas\n'
        feed.fire('Garden')
        await expect.poll(() => namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect((await adapter.read('pages', 'Garden.md')).text).toContain('beans and peas')
        await expect.poll(() => mirror.status().excludedProtected).toBe(1)
        mirror.dispose()
    })

    it('reads an excluded document again only when it changes', async () => {
        const adapter = tickingAdapter()
        const docs = graph()
        const feed = fakeSource(docs)
        const mirror = createLocalMirror(feed, adapter, { excludeProtected: true })
        await mirror.sync()
        feed.readCalls.length = 0

        await mirror.sync()
        expect(feed.readCalls.flat()).toEqual([])
        mirror.dispose()
    })

    it('keeps the file of a page whose content cannot be confirmed, and names it as waiting', async () => {
        const adapter = tickingAdapter()
        const docs = graph()
        const off = createLocalMirror(fakeSource(docs), adapter)
        await off.sync()
        off.dispose()

        // A new session: whether Cellar is still protected is not known until it can be read.
        docs[2].settled = false
        const mirror = createLocalMirror(fakeSource(docs), adapter, { excludeProtected: true })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])
        expect(mirror.status()).toMatchObject({ excludedProtected: 0, skipped: ['Cellar'] })

        docs[2].settled = true
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect(mirror.status()).toMatchObject({ excludedProtected: 1, skipped: [] })
        mirror.dispose()
    })

    it('gives an excluded page’s file name to the document that shared it', async () => {
        // `A/B` and `A_B` want one file name. With the protected one excluded, the other has it alone.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p1', kind: 'page', concept: 'A/B', text: sealed('YQ') },
            { docId: 'p2', kind: 'page', concept: 'A_B', text: 'plain\n' },
        ]
        const mirror = createLocalMirror(fakeSource(docs), adapter)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['A_B (2).md', 'A_B.md'])

        mirror.setExcludeProtected(true)
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['A_B.md'])
        expect((await adapter.read('pages', 'A_B.md')).text).toContain('plain')
        expect(mirror.status().collisions).toEqual([])
        mirror.dispose()
    })

    it('drops the Favourites that name an excluded page, whether a document or a View of it', async () => {
        const adapter = tickingAdapter()
        const favourites = ['Garden', 'cellar', { kind: 'kanban.board', concept: 'Vault' }, { kind: 'graph.view' }, 'Unwritten']
        const mirror = createLocalMirror(
            fakeSource(graph(), { metadata: () => ({ settings: { favourites, recentDocumentCount: 5 } }) }),
            adapter,
            { excludeProtected: true },
        )
        await mirror.sync()
        expect(await settingsOf(adapter)).toEqual({
            favourites: ['Garden', { kind: 'graph.view' }, 'Unwritten'],
            recentDocumentCount: 5,
        })

        mirror.setExcludeProtected(false)
        await mirror.sync()
        expect((await settingsOf(adapter)).favourites).toEqual(favourites)
        mirror.dispose()
    })

    it('keeps a Favourite whose name a document in the copy still has', async () => {
        // Two registry entries with one name (a creation race): one protected, one not.
        const adapter = tickingAdapter()
        const docs: FakeDocument[] = [
            { docId: 'p1', kind: 'page', concept: 'Cellar', text: sealed('YQ') },
            { docId: 'p2', kind: 'page', concept: 'Cellar', text: 'plain\n' },
        ]
        const mirror = createLocalMirror(
            fakeSource(docs, { metadata: () => ({ settings: { favourites: ['Cellar'] } }) }),
            adapter,
            { excludeProtected: true },
        )
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md'])
        expect((await settingsOf(adapter)).favourites).toEqual(['Cellar'])
        mirror.dispose()
    })

    it('still downloads an attachment used only inside an excluded page', async () => {
        const ID = '11111111-1111-4111-8111-111111111111'
        const adapter = tickingAdapter()
        const mirror = createLocalMirror(
            fakeSource(graph(), {
                listGraphAssets: async () => [ID],
                assetIdOf: (name) => (name.includes(ID) ? ID : null),
                fetchAsset: async () => ({ bytes: new Uint8Array([1, 2, 3]), fileName: `plan.${ID}.png` }),
            }),
            adapter,
            { excludeProtected: true },
        )
        await mirror.sync()
        expect(await namesIn(adapter, 'assets')).toEqual([`plan.${ID}.png`])
        mirror.dispose()
    })

    it('excludes a page found protected only when its text is read for another reason', async () => {
        // Protected on another device, with no change heard here: the page is read on this pass
        // because its file has gone from the folder, and must not be written back as ciphertext.
        const adapter = tickingAdapter()
        const docs = graph()
        const mirror = createLocalMirror(fakeSource(docs), adapter, { excludeProtected: true })
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])

        docs[1].text = sealed('Z2FyZGVu')
        await adapter.remove('pages', 'Garden.md')
        await mirror.sync()
        expect(await namesIn(adapter, 'pages')).toEqual([])
        expect(mirror.status()).toMatchObject({ documents: 1, excludedProtected: 2 })
        mirror.dispose()
    })

    /** A graph whose first read waits until released, so the option can be switched part way through a pass. */
    function gatedGraph() {
        let release: (() => void) | undefined
        const gate = new Promise<void>((resolve) => (release = resolve))
        let entered: (() => void) | undefined
        const reading = new Promise<void>((resolve) => (entered = resolve))
        const inner = fakeSource(graph(), { metadata: () => ({ protection: RECORD }) })
        let gated = true
        const feed = {
            ...inner,
            async readTexts(docIds: readonly string[], onProgress?: (done: number, total: number) => void) {
                entered!()
                if (gated) await gate
                return inner.readTexts(docIds, onProgress)
            },
        }
        return {
            feed,
            reading,
            open() {
                gated = false
                release!()
            },
        }
    }

    it('a switch made while a pass runs takes the next pass, never half of this one', async () => {
        const adapter = tickingAdapter()
        const { feed, reading, open } = gatedGraph()
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 20 })
        const first = mirror.sync()
        // The pass started with the option off, and is part way through: reading the documents.
        await reading
        mirror.setExcludeProtected(true)
        open()
        await first
        // The pass that was running wrote the graph whole, documents and record alike...
        expect(await namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(true)
        expect(mirror.status().excludedProtected).toBe(0)
        // ...and the one the switch queued takes the protected page and the record out again.
        await expect.poll(() => namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        await expect.poll(() => adapter.exists('etherpk', 'protection.json')).toBe(false)
        expect(mirror.status().excludedProtected).toBe(1)
        mirror.dispose()
    })

    it('a switch off made while a pass runs leaves that pass excluding, and the next one writes the graph whole', async () => {
        const adapter = tickingAdapter()
        const { feed, reading, open } = gatedGraph()
        const mirror = createLocalMirror(feed, adapter, { debounceMs: 20, excludeProtected: true })
        const first = mirror.sync()
        await reading
        mirror.setExcludeProtected(false)
        open()
        await first
        expect(await namesIn(adapter, 'pages')).toEqual(['Garden.md'])
        expect(await adapter.exists('etherpk', 'protection.json')).toBe(false)
        await expect.poll(() => namesIn(adapter, 'pages')).toEqual(['Cellar.md', 'Garden.md'])
        await expect.poll(() => adapter.exists('etherpk', 'protection.json')).toBe(true)
        mirror.dispose()
    })
})
