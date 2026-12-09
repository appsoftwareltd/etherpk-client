/**
 * A document's engine is retired once nothing shows, watches or holds it, and a later `open`
 * creates a new one that seeds from the Local Cache. These tests pin what a reader and a writer
 * from outside an editor (a Tasks View tick, a board move, the Task Editor) can count on.
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'
import { createDocumentWatch } from '#lib/document/document-watch.js'
import { toggleIndexedTask } from '#lib/document/task-toggle.js'
import { withCurrentDocument, withIndexedTask, writeTaskChanges } from '#lib/document/task-write.js'
import { DocumentReleasedError, type DocumentStore } from '#lib/document/types.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { device, eventually, textOf } from './sync-device-fixture'

let graphs = 0
async function twoDevices() {
    const relay = createLoopbackRelay()
    const keyring = createGraphKeyring(`retired-engine-${++graphs}`)
    const a = await device(relay, keyring)
    await a.store.createPage('Garden', '- [ ] water the beans')
    await a.store.createPage('Kitchen', '- [ ] wipe the shelves')
    await a.graph.flushAll()
    const b = await device(relay, keyring)
    await eventually(() => expect(b.store.listIdentities().map((identity) => identity.concept).sort()).toEqual(['Garden', 'Kitchen']))
    return { a, b }
}

describe('a handle whose engine is retired', () => {
    it('refuses an edit made through it, rather than lose it', async () => {
        const { b } = await twoDevices()
        await b.store.holdCurrent('Garden').then((release) => release())
        const handle = b.store.open('Garden')
        expect(handle.getText()).toBe('- [ ] water the beans')
        // A watch let go while the engine is idle retires it at once: nothing would send or save
        // an edit made in it now.
        b.store.watchDocuments(['Garden'])()

        expect(() => handle.applyChange({ from: 21, to: 21, insert: '\n- [ ] pick the peas' }, 'external')).toThrow(DocumentReleasedError)
    })

    it('is kept for a document whose watch was let go before it had an engine', async () => {
        const { a, b } = await twoDevices()
        b.store.watchDocuments(['Garden'])()
        // A writer that only waits for the text, as a journal append does, then writes once the
        // engine's catch-up has ended: nothing has marked this engine to retire.
        await b.store.whenReady('Garden')
        const handle = b.store.open('Garden')
        const docId = b.store.listIdentities().find((identity) => identity.concept === 'Garden')!.docId
        await b.graph.caughtUpDoc(docId)
        await new Promise((resolve) => setTimeout(resolve, 20))

        handle.applyChange({ from: 21, to: 21, insert: '\n- [ ] pick the peas' }, 'external')
        await b.graph.flushAll()
        await eventually(async () => expect(await textOf(a, 'Garden')).toBe('- [ ] water the beans\n- [ ] pick the peas'))
    })

    it('is not retired while held current, and its edit reaches the other device', async () => {
        const { a, b } = await twoDevices()
        const release = await b.store.holdCurrent('Garden')
        const handle = b.store.open('Garden')
        b.store.watchDocuments(['Garden'])()

        handle.applyChange({ from: 21, to: 21, insert: '\n- [ ] pick the peas' }, 'external')
        release()
        await b.graph.flushAll()

        await eventually(async () => expect(await textOf(a, 'Garden')).toBe('- [ ] water the beans\n- [ ] pick the peas'))
    })
})

const beans = { concept: 'Garden', line: 0, text: 'water the beans' }

/** The task's line as a write from outside an editor finds it, or why not. */
function lineFound(store: DocumentStore) {
    return withIndexedTask(store, beans, (found) => found.lines[found.index])
}

describe('a task read from outside an editor', () => {
    it('is found after a view of tasks watched its document and let it go, with no engine for it', async () => {
        const { b } = await twoDevices()
        // The Tasks View's filters changed: Garden and Kitchen, then Kitchen alone, then both again
        // (`createDocumentWatch` watches the new set before it lets the old one go).
        const watch = createDocumentWatch(() => b.store)
        watch.watch(['Garden', 'Kitchen'])
        watch.watch(['Kitchen'])
        watch.watch(['Garden', 'Kitchen'])
        watch.watch(['Kitchen'])

        expect(await lineFound(b.store)).toBe('- [ ] water the beans')
        watch.dispose()
    })

    it('is found after a watch was let go with no engine, and the document read again later', async () => {
        const { b } = await twoDevices()
        b.store.watchDocuments(['Garden'])()
        expect(await lineFound(b.store)).toBe('- [ ] water the beans')
        // A second read is no different from the first.
        expect(await lineFound(b.store)).toBe('- [ ] water the beans')
    })

    it('is found when a walk over the cache let the engine go before its catch-up was answered', async () => {
        const { b } = await twoDevices()
        const docId = b.store.listIdentities().find((identity) => identity.concept === 'Garden')!.docId
        // An index walk: held, seeded, and let go while its catch-up is still queued.
        await b.graph.readyDocs([docId])
        b.graph.retireDocs([docId])

        expect(await lineFound(b.store)).toBe('- [ ] water the beans')
    })

    it("is found when another device's edit to a watched document arrives just before the read", async () => {
        const { a, b } = await twoDevices()
        const release = b.store.watchDocuments(['Garden'])
        // The read starts as the edit is heard, while the engine the edit made is catching up.
        const read = new Promise<Awaited<ReturnType<typeof lineFound>>>((resolve) => {
            const stop = b.store.onChange((change) => {
                if (change?.concept !== 'Garden') return
                stop()
                resolve(lineFound(b.store))
            })
        })
        await withCurrentDocument(a.store, 'Garden', (garden) => garden.applyChange({ from: 0, to: 0, insert: '- [ ] pick the peas\n' }, 'external'))
        await a.graph.flushAll()

        expect(await read).toBe('- [ ] water the beans')
        release()
    })

    it('is moved by a board, and ticked by the Tasks View, after the watch was let go', async () => {
        const { a, b } = await twoDevices()
        b.store.watchDocuments(['Garden', 'Kitchen'])()
        expect(await writeTaskChanges(b.store, beans, { status: 'doing' })).toMatchObject({ ok: true })
        expect(await toggleIndexedTask(b.store, { concept: 'Kitchen', line: 0, text: 'wipe the shelves' }, true)).toMatchObject({ ok: true })
        await b.graph.flushAll()
        await eventually(async () => expect(await textOf(a, 'Garden')).toBe('- [ ] #D water the beans'))
        await eventually(async () => expect(await textOf(a, 'Kitchen')).toBe('- [x] wipe the shelves'))
    })
})
