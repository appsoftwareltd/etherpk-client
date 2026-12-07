import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import type { PdfNote, PdfStroke } from './pdf-state'
import { openSyncedPdfState, readPdfStateDoc, refusingPdfState, writePdfStateDoc } from './synced-pdf-state'

const note: PdfNote = { id: 'n', kind: 'note', page: 1, colour: '#000000', createdAt: 1, updatedAt: 1, x: 1, y: 2, fontSize: 12, text: 'Water the beans' }
const stroke: PdfStroke = { id: 's', kind: 'stroke', tool: 'pen', page: 1, colour: '#000000', createdAt: 1, updatedAt: 1, width: 1, points: [1, 2, 3, 4] }

function open(doc = new Y.Doc()) {
    return openSyncedPdfState({ doc, ready: async () => {}, flush: async () => {}, release: () => {} })
}

describe('a private PDF document', () => {
    it('shows a write at once and tells its listeners', async () => {
        const store = await open()
        let heard = 0
        store.subscribe(() => heard++)
        store.putAnnotation(note)
        expect(store.state().annotations).toEqual([note])
        expect(heard).toBe(1)
    })

    it('merges annotations two devices made while apart', async () => {
        const one = new Y.Doc()
        const two = new Y.Doc()
        ;(await open(one)).putAnnotation(note)
        ;(await open(two)).putAnnotation(stroke)
        Y.applyUpdate(one, Y.encodeStateAsUpdate(two))
        Y.applyUpdate(two, Y.encodeStateAsUpdate(one))
        const ids = (doc: Y.Doc) => readPdfStateDoc(doc).annotations.map((a) => a.id).sort()
        expect(ids(one)).toEqual(['n', 's'])
        expect(ids(two)).toEqual(['n', 's'])
    })

    it('keeps a removal on one device when the other changed something else', async () => {
        const one = new Y.Doc()
        const storeOne = await open(one)
        storeOne.putAnnotation(note)
        const two = new Y.Doc()
        Y.applyUpdate(two, Y.encodeStateAsUpdate(one))
        storeOne.removeAnnotation('n')
        ;(await open(two)).putAnnotation(stroke)
        Y.applyUpdate(one, Y.encodeStateAsUpdate(two))
        expect(readPdfStateDoc(one).annotations.map((a) => a.id)).toEqual(['s'])
    })

    it('follows the place, PDF bookmarks and form values', async () => {
        const store = await open()
        store.setPlace({ page: 9, offset: 0.1, at: 5 })
        store.setFormValue('12R', { value: 'Sam' })
        expect(store.state()).toMatchObject({
            place: { page: 9 },
            forms: { '12R': { value: 'Sam' } },
        })
        store.setFormValue('12R', undefined)
        expect(store.state()).toMatchObject({ forms: {} })
    })

    it('drops an entry it cannot read rather than failing', async () => {
        const doc = new Y.Doc()
        doc.getMap('annotations').set('bad', { kind: 'nope' })
        expect((await open(doc)).state().annotations).toEqual([])
    })

    it('takes in a whole state, merging by id', () => {
        const doc = new Y.Doc()
        writePdfStateDoc(doc, { annotations: [note], forms: {} })
        writePdfStateDoc(doc, { annotations: [note, stroke], forms: {} })
        expect(readPdfStateDoc(doc).annotations).toHaveLength(2)
    })

    it('flushes and lets go on close', async () => {
        let released = 0
        let flushed = 0
        const store = await openSyncedPdfState({
            doc: new Y.Doc(),
            ready: async () => {},
            flush: async () => void flushed++,
            release: () => void released++,
        })
        await store.close()
        expect([flushed, released]).toEqual([1, 1])
    })

    it('refuses every write with the reason when there is no person to keep it for', () => {
        const store = refusingPdfState('No account')
        store.putAnnotation(note)
        expect(store.state().annotations).toEqual([])
        expect(store.problem()).toBe('No account')
    })
})

describe('forgetting the place in a private PDF document', () => {
    const both = (one: Y.Doc, two: Y.Doc) => {
        Y.applyUpdate(one, Y.encodeStateAsUpdate(two))
        Y.applyUpdate(two, Y.encodeStateAsUpdate(one))
    }

    it('reads a document an earlier Client wrote, which holds a place and no forget', async () => {
        const doc = new Y.Doc()
        doc.getMap('place').set('place', { page: 9, offset: 0.1, at: 5 })
        expect((await open(doc)).state()).toEqual({ annotations: [], forms: {}, place: { page: 9, offset: 0.1, at: 5 } })
    })

    it('leaves out a forgotten place, tells its listeners, and brings the place back on undo', async () => {
        const store = await open()
        store.setPlace({ page: 9, offset: 0.1, at: 5 })
        let heard = 0
        store.subscribe(() => heard++)
        const undo = store.forgetPlace(8)
        expect(store.state().place).toBeUndefined()
        expect(store.state().forgotAt).toBe(8)
        expect(heard).toBe(1)
        undo()
        expect(store.state().place).toEqual({ page: 9, offset: 0.1, at: 5 })
        expect(store.state().forgotAt).toBeUndefined()
    })

    it('does not bring a place back when it was reached before the forget and arrives after', async () => {
        const one = new Y.Doc()
        const two = new Y.Doc()
        const here = await open(one)
        const there = await open(two)
        here.setPlace({ page: 9, offset: 0, at: 5 })
        both(one, two)
        here.forgetPlace(20)
        // The other device was offline: it read on before the forget, and sends that only now.
        there.setPlace({ page: 12, offset: 0, at: 15 })
        both(one, two)
        expect(here.state().place).toBeUndefined()
        expect(there.state().place).toBeUndefined()
        // A place reached after the forget stands on both.
        there.setPlace({ page: 14, offset: 0, at: 25 })
        both(one, two)
        expect(here.state().place).toEqual({ page: 14, offset: 0, at: 25 })
    })

    it('keeps the later of two devices’ forgets, and an undo lifts only its own', async () => {
        const one = new Y.Doc()
        const two = new Y.Doc()
        const here = await open(one)
        const there = await open(two)
        here.setPlace({ page: 9, offset: 0, at: 25 })
        both(one, two)
        const undo = here.forgetPlace(20)
        there.forgetPlace(30)
        both(one, two)
        expect(here.state().forgotAt).toBe(30)
        expect(there.state().forgotAt).toBe(30)
        undo()
        both(one, two)
        expect(there.state().forgotAt).toBe(30)
        expect(there.state().place).toBeUndefined()
    })

    it('ignores a forget that is not a time', async () => {
        const doc = new Y.Doc()
        doc.getMap('place').set('place', { page: 9, offset: 0.1, at: 5 })
        doc.getMap('place').set('forgot:x', 'yesterday')
        expect((await open(doc)).state().place).toBeDefined()
    })
})
