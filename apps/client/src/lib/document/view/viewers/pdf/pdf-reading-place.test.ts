import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { createPdfDeviceMemory } from '#lib/document/pdf/device-memory.js'
import { createFilePdfStateHost } from '#lib/document/pdf/file-pdf-state.js'
import type { PdfStateStore, ReadingPlace } from '#lib/document/pdf/pdf-state.js'
import { openSyncedPdfState } from '#lib/document/pdf/synced-pdf-state.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'

import { PLACE_WRITE_DELAY_MS } from '../reading-place-keeper'
import { PdfReadingPlace } from './pdf-reading-place'

/**
 * The PDF reader's Reading Place, driven as `PdfReader` drives it (an open, a link, the parts of the
 * PDF pdf.js reports in view) over the real stores, with the clock in the test's hands. The reader
 * itself is a class of runes over pdf.js, which this tier cannot load: `tests-client/pdf-reader.test.ts`
 * covers it in a browser.
 */

const HASH = 'a'.repeat(64)
const REST = PLACE_WRITE_DELAY_MS

/** One device's copy of the PDF's private document. */
function device() {
    const doc = new Y.Doc()
    return { doc, open: () => openSyncedPdfState({ doc, ready: async () => {}, flush: async () => {}, release: () => {} }) }
}

/** Both devices have sent and received everything. */
function sync(one: Y.Doc, two: Y.Doc): void {
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two))
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one))
}

/** A reader of the PDF over `store`: where it was last sent, and how many times it was told something changed. */
function reader(store: PdfStateStore) {
    const sentTo: ReadingPlace[] = []
    const place = new PdfReadingPlace({ goTo: (to) => sentTo.push(to), changed: () => {} })
    place.attach(store)
    return { place, sentTo }
}

const top = (page: number) => ({ page, offset: 0 })

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
})
afterEach(() => vi.useRealTimers())

/** A store whose place is page 42, written a while ago. */
async function storeAtPage42(): Promise<PdfStateStore> {
    const store = await device().open()
    store.setPlace({ page: 42, offset: 0.25, at: 500_000 })
    return store
}

describe('a PDF opened plainly', () => {
    it('opens at the place and writes nothing until the person moves', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        expect(place.place).toEqual({ page: 42, offset: 0.25, at: 500_000 })
        place.openedAt({ page: 42, offset: 0.25 })
        // pdf.js reports the part in view as the pages settle, which is not the person moving.
        place.viewArea({ page: 42, offset: 0.251 })
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(place.offer).toBeNull()
    })

    it('writes where the person rests, a moment after the scrolling stops', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        place.viewArea({ page: 42, offset: 0.8 })
        vi.advanceTimersByTime(REST - 1)
        expect(store.state().place?.offset).toBe(0.25)
        place.viewArea({ page: 43, offset: 0.1 })
        vi.advanceTimersByTime(REST)
        expect(store.state().place).toEqual({ page: 43, offset: 0.1, at: 1_000_000 + REST * 2 - 1 })
    })

    it('writes where the person had reached when the tab closes before the rest', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        place.viewArea(top(44))
        place.destroy()
        expect(store.state().place?.page).toBe(44)
    })

    it('moves the place with the page box, as it always did', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        place.viewArea(top(7))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(7)
    })
})

describe('a PDF opened by a link', () => {
    async function visiting() {
        const store = await storeAtPage42()
        const { place, sentTo } = reader(store)
        place.link(5)
        place.viewArea(top(5))
        return { store, place, sentTo }
    }

    it('offers the place and does not write it, on the page the link named or the next', async () => {
        const { store, place } = await visiting()
        expect(place.offer).toEqual({ place: { page: 42, offset: 0.25, at: 500_000 }, elsewhere: false })
        vi.advanceTimersByTime(REST * 2)
        place.viewArea({ page: 5, offset: 0.9 })
        place.viewArea(top(6))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place).toEqual({ page: 42, offset: 0.25, at: 500_000 })
        expect(place.offer).not.toBeNull()
    })

    it('does not write the place as the tab closes', async () => {
        const { store, place } = await visiting()
        place.viewArea(top(6))
        place.viewArea(top(7))
        place.destroy()
        expect(store.state().place?.page).toBe(42)
    })

    it('moves the place once the person rests two pages on, and takes the offer away', async () => {
        const { store, place } = await visiting()
        place.viewArea(top(6))
        place.viewArea(top(7))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(7)
        expect(place.offer).toBeNull()
        // The visit is over, so the next page is written as any page is.
        place.viewArea(top(8))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(8)
    })

    it('does not count a flick through pages that comes back', async () => {
        const { store, place } = await visiting()
        for (const page of [6, 7, 8, 9, 8, 7, 6, 5]) {
            place.viewArea(top(page))
            vi.advanceTimersByTime(200)
        }
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.page).toBe(42)
    })

    it('goes on from where a jump inside the reader lands, without moving the place', async () => {
        const { store, place } = await visiting()
        // The page box, the outline, Find: the part in view skips pages.
        place.viewArea(top(20))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.page).toBe(42)
        expect(place.offer).not.toBeNull()
        place.viewArea(top(21))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.page).toBe(42)
        place.viewArea(top(22))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(22)
    })

    it('takes two page turns that pdf.js reports together as reading on', async () => {
        const { store, place } = await visiting()
        // Next page pressed twice, quicker than the viewer reports: one report, two pages on.
        place.viewArea(top(7), 'turn')
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(7)
    })

    it('takes the page box as a jump even to the next page, so the visit goes on from there', async () => {
        const { store, place } = await visiting()
        place.viewArea(top(6), 'jump')
        place.viewArea(top(7), 'turn')
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.page).toBe(42)
        place.viewArea(top(8), 'turn')
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(8)
    })

    it('has nothing to offer when the link is to the page the place is on, and reads on from there', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.link(42)
        place.viewArea(top(42))
        expect(place.offer).toBeNull()
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        place.viewArea(top(43))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(43)
    })

    it('has nothing to offer once the person arrives on the page the place is on', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.link(43)
        expect(place.offer).not.toBeNull()
        place.viewArea(top(42))
        expect(place.offer).toBeNull()
    })

    it('starts a visit when a link moves a PDF that is already open', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        // Still scrolling when the link is pressed: what was pending is not written from the link's page.
        place.viewArea({ page: 42, offset: 0.6 })
        place.link(5)
        place.viewArea(top(5))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place).toEqual({ page: 42, offset: 0.25, at: 500_000 })
        expect(place.offer?.place.page).toBe(42)
    })

    it('keeps the place here when asked, and goes to the place when asked', async () => {
        const kept = await visiting()
        kept.place.keepHere()
        expect(kept.store.state().place).toEqual({ page: 5, offset: 0, at: 1_000_000 })
        expect(kept.place.offer).toBeNull()

        const gone = await visiting()
        gone.place.goToPlace()
        expect(gone.sentTo).toEqual([{ page: 42, offset: 0.25, at: 500_000 }])
        expect(gone.place.offer).toBeNull()
        // The reader shows the place, and a rest there writes it as any rest does.
        gone.place.viewArea({ page: 42, offset: 0.25 })
        vi.advanceTimersByTime(REST)
        expect(gone.store.state().place?.page).toBe(42)
    })

    it('with no place yet offers nothing and stores nothing, so the next plain open starts at the beginning', async () => {
        const store = await device().open()
        const { place } = reader(store)
        place.link(5)
        place.viewArea(top(5))
        place.viewArea(top(6))
        vi.advanceTimersByTime(REST * 2)
        expect(place.offer).toBeNull()
        expect(store.state().place).toBeUndefined()
        place.viewArea(top(7))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(7)
    })
})

describe('a place written in another tab or on another device', () => {
    it('is gone to by a PDF just opened and not yet moved', async () => {
        const here = device()
        const there = device()
        const { place, sentTo } = reader(await here.open())
        place.openedAt(top(1))
        ;(await there.open()).setPlace({ page: 30, offset: 0.5, at: 900_000 })
        sync(here.doc, there.doc)
        expect(sentTo).toEqual([{ page: 30, offset: 0.5, at: 900_000 }])
        expect(place.offer).toBeNull()
    })

    it('is offered to a PDF the person is reading, which then writes only as a link visit does', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        const { place, sentTo } = reader(store)
        place.openedAt(top(1))
        place.viewArea(top(2))
        vi.advanceTimersByTime(REST)
        // The other device has this reader's place before it writes its own, so its write is the later one.
        sync(here.doc, there.doc)
        vi.setSystemTime(1_100_000)
        ;(await there.open()).setPlace({ page: 30, offset: 0.5, at: 1_050_000 })
        sync(here.doc, there.doc)
        expect(sentTo).toEqual([])
        expect(place.offer).toEqual({ place: { page: 30, offset: 0.5, at: 1_050_000 }, elsewhere: true })
        // One page on is not reading on from here: the place written elsewhere stands.
        place.viewArea(top(3))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.page).toBe(30)
        place.viewArea(top(4))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(4)
        expect(place.offer).toBeNull()
    })

    it('does not offer this reader its own writes', async () => {
        const store = await device().open()
        const { place } = reader(store)
        place.openedAt(top(1))
        for (const page of [2, 3, 4]) {
            place.viewArea(top(page))
            vi.advanceTimersByTime(REST)
        }
        expect(store.state().place?.page).toBe(4)
        expect(place.offer).toBeNull()
    })
})

describe('Forget my place', () => {
    it('forgets the place, so the PDF next opens at its start, and reads on as a link visit does', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        expect(place.forget()).toBe(true)
        expect(store.state().place).toBeUndefined()
        expect(reader(store).place.place).toBeNull()
        place.viewArea(top(43))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place).toBeUndefined()
        place.viewArea(top(44))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(44)
    })

    it('has nothing to forget without a place', async () => {
        const { place } = reader(await device().open())
        expect(place.forget()).toBe(false)
    })

    it('is not undone by a write still pending in another open reader of the PDF', async () => {
        const store = await storeAtPage42()
        const first = reader(store).place
        const second = reader(store).place
        first.openedAt({ page: 42, offset: 0.25 })
        second.openedAt({ page: 42, offset: 0.25 })
        second.viewArea(top(43))
        vi.advanceTimersByTime(REST - 100)
        first.forget()
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place).toBeUndefined()
        // The second reader's page is now a visit of its own: no place to offer, and no write on this page.
        expect(second.offer).toBeNull()
        second.destroy()
        expect(store.state().place).toBeUndefined()
    })

    it('is not undone by an older place that arrives later from a device that was offline', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        store.setPlace({ page: 42, offset: 0.25, at: 500_000 })
        sync(here.doc, there.doc)
        const away = await there.open()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        // Read on the other device while it was offline, before the forget here.
        away.setPlace({ page: 50, offset: 0, at: 900_000 })
        place.forget()
        sync(here.doc, there.doc)
        expect(store.state().place).toBeUndefined()
        expect(away.state().place).toBeUndefined()
        expect(place.place).toBeNull()
        expect(place.offer).toBeNull()
    })

    it('makes every open reader of the PDF start again from its page when the forget arrives', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        store.setPlace({ page: 42, offset: 0.25, at: 500_000 })
        sync(here.doc, there.doc)
        const away = await there.open()
        const other = reader(away).place
        other.openedAt({ page: 42, offset: 0.25 })
        other.viewArea(top(43))
        reader(store).place.forget()
        sync(here.doc, there.doc)
        vi.advanceTimersByTime(REST * 2)
        expect(away.state().place).toBeUndefined()
        other.viewArea(top(44))
        other.viewArea(top(45))
        vi.advanceTimersByTime(REST)
        expect(away.state().place?.page).toBe(45)
        expect(away.state().place!.at).toBeGreaterThan(away.state().forgotAt!)
    })

    it('brings the place back on Undo, and offers it when the person is on another page', async () => {
        const store = await storeAtPage42()
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        place.viewArea(top(60))
        place.forget()
        expect(place.undoForget()).toEqual({ outcome: 'restored', place: { page: 42, offset: 0.25, at: 500_000 } })
        expect(store.state().place).toEqual({ page: 42, offset: 0.25, at: 500_000 })
        expect(store.state().forgotAt).toBeUndefined()
        expect(place.offer?.place.page).toBe(42)
    })

    it('changes nothing on Undo once a newer place exists, and says where the place now is', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        store.setPlace({ page: 42, offset: 0.25, at: 500_000 })
        sync(here.doc, there.doc)
        const { place } = reader(store)
        place.openedAt({ page: 42, offset: 0.25 })
        place.forget()
        sync(here.doc, there.doc)
        vi.setSystemTime(1_200_000)
        ;(await there.open()).setPlace({ page: 57, offset: 0, at: 1_200_000 })
        sync(here.doc, there.doc)
        expect(place.undoForget()).toEqual({ outcome: 'newer', place: { page: 57, offset: 0, at: 1_200_000 } })
        expect(store.state().place?.page).toBe(57)
        expect(store.state().forgotAt).toBe(1_000_000)
    })

    it('has nothing to undo before a forget', async () => {
        expect(reader(await storeAtPage42()).place.undoForget()).toBeNull()
    })
})

describe('a PDF on a folder graph', () => {
    function folder() {
        const map = new Map<string, string>()
        const memory = createPdfDeviceMemory({ getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value) })
        return createFilePdfStateHost({ adapter: createMemoryDirectoryAdapter({ now: () => 1 }), memory, graphId: 'garden' })
    }

    it('keeps the place through a link visit, forgets it, and brings it back', async () => {
        const host = folder()
        const store = await host.open(HASH)
        store.setPlace({ page: 42, offset: 0.25, at: 500_000 })
        const { place } = reader(store)
        place.link(5)
        place.viewArea(top(5))
        vi.advanceTimersByTime(REST * 2)
        expect((await host.open(HASH)).state().place?.page).toBe(42)
        place.forget()
        expect((await host.open(HASH)).state().place).toBeUndefined()
        expect(place.undoForget()?.outcome).toBe('restored')
        expect((await host.open(HASH)).state().place?.page).toBe(42)
    })

    it('does not write over a forget made in another tab of this browser', async () => {
        const host = folder()
        const one = await host.open(HASH)
        one.setPlace({ page: 42, offset: 0.25, at: 500_000 })
        const two = await host.open(HASH)
        const first = reader(one).place
        const second = reader(two).place
        first.openedAt({ page: 42, offset: 0.25 })
        second.openedAt({ page: 42, offset: 0.25 })
        first.forget()
        // The second tab has heard nothing, and reads on a page.
        second.viewArea(top(43))
        vi.advanceTimersByTime(REST)
        expect((await host.open(HASH)).state().place).toBeUndefined()
        expect(second.place).toBeNull()
    })
})
