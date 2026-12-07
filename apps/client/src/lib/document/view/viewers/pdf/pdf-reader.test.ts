import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

// The unit tests run without Svelte's compiler, so the rune is the plain value it holds. The reader
// asks the window what kind of device this is as it is made.
vi.hoisted(() => {
    const state = <T>(value: T) => value
    Object.assign(globalThis, { $state: Object.assign(state, { raw: state }), window: {} })
})

import type { PdfStateStore } from '#lib/document/pdf/pdf-state.js'
import { openSyncedPdfState } from '#lib/document/pdf/synced-pdf-state.js'

import { PLACE_WRITE_DELAY_MS } from '../reading-place-keeper'
import { PdfReader } from './pdf-reader.svelte'

/**
 * `PdfReader` itself, with a stand-in for pdf.js's viewer: where it sends the viewer, and what it does
 * with the Reading Place when the viewer reports the part in view as pdf.js does. The rule and its
 * keeper have tests of their own (`pdf-reading-place.test.ts`); these hold the reader's wiring to
 * them. The reader's private parts are reached by name, because pdf.js is what calls them.
 */

const REST = PLACE_WRITE_DELAY_MS
const HASH = 'a'.repeat(64)
/** A page of the stand-in PDF: US Letter, in points. */
const PAGE = [0, 0, 612, 792]
const PAGES = 8

/** What the reader keeps to itself, and pdf.js reaches. */
interface Inside {
    hash: string
    pdf: unknown
    pageCount: number
    viewer: unknown
    openState(): Promise<void>
    onPagesInit(): void
    onViewArea(location: { pageNumber: number; top: number }): void
}

/** A reader of an eight-page PDF over `store`, with pdf.js's viewer in the test's hands. */
async function reader(store: PdfStateStore) {
    const shown: number[] = []
    const viewer = {
        pagesCount: PAGES,
        currentScale: 1,
        currentScaleValue: 'auto',
        scrollMode: 0,
        getPageView: () => ({ pdfPage: { view: PAGE } }),
        set currentPageNumber(page: number) {
            shown.push(page)
        },
        scrollPageIntoView: ({ pageNumber }: { pageNumber: number }) => shown.push(pageNumber),
        setDocument() {},
        nextPage: () => true,
        previousPage: () => true,
    }
    const pdf = {
        numPages: PAGES,
        annotationStorage: { setValue() {}, getRawValue() {} },
        getPage: async () => ({ view: PAGE, getTextContent: async () => ({ items: [{ str: 'Water the beans' }] }) }),
    }
    const made = new PdfReader({ graphId: 'garden', target: () => 'garden-guide.pdf', name: () => 'garden-guide.pdf', openState: async () => store })
    const inside = made as unknown as Inside
    inside.hash = HASH
    inside.pdf = pdf
    inside.pageCount = PAGES
    await inside.openState()
    inside.viewer = viewer
    /** The pages are made, as pdf.js says once it has them. */
    const pagesInit = async () => {
        inside.onPagesInit()
        // The place's page is read before the viewer is sent there.
        await vi.advanceTimersByTimeAsync(0)
    }
    /** pdf.js reports the part in view: the top of a page, or `down` of the way down it. */
    const inView = (page: number, down = 0) => inside.onViewArea({ pageNumber: page, top: PAGE[3] - down * PAGE[3] })
    return { made, shown, pagesInit, inView }
}

async function storeAtPage6(): Promise<PdfStateStore> {
    const store = await openSyncedPdfState({ doc: new Y.Doc(), ready: async () => {}, flush: async () => {}, release: () => {} })
    store.setPlace({ page: 6, offset: 0.25, at: 500_000 })
    return store
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(1_000_000)
})
afterEach(() => vi.useRealTimers())

describe('a PDF reader and the Reading Place', () => {
    it('opens at the place, takes what is in view before then as the pages arriving, and writes once the person moves and rests', async () => {
        const store = await storeAtPage6()
        const { made, shown, pagesInit, inView } = await reader(store)
        expect(made.hasPlace).toBe(true)
        // pdf.js shows page 1 as the pages are made, before the reader has sent it to the place.
        const opening = pagesInit()
        inView(1)
        await opening
        expect(shown).toEqual([6])
        inView(6, 0.25)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(made.placeOffer).toBeNull()
        inView(7)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(7)
    })

    it('writes where the person had reached when the tab closes before the rest, and keeps no highlight after it', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit, inView } = await reader(store)
        await pagesInit()
        inView(6, 0.25)
        inView(7)
        await made.destroy()
        expect(store.state().place?.page).toBe(7)
        // A highlight an action asked about before the tab closed has nowhere to go.
        expect(made.addHighlights([{ id: 'h', kind: 'highlight', page: 7, colour: '#ffee00', createdAt: 1, updatedAt: 1, quads: [0, 0, 1, 0, 0, 1, 1, 1], text: 'water the beans' }])).toBe(false)
        expect(store.state().annotations).toEqual([])
    })

    it('opens at a link\'s page, offers the place, and does not write it on that page, the next, or as the tab closes', async () => {
        const store = await storeAtPage6()
        const { made, shown, pagesInit, inView } = await reader(store)
        made.openPageFromLink(2)
        await pagesInit()
        expect(shown).toEqual([2])
        expect(made.placeOffer).toEqual({ place: { page: 6, offset: 0.25, at: 500_000 }, elsewhere: false })
        inView(2)
        inView(2, 0.6)
        inView(3)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        inView(4)
        await made.destroy()
        expect(store.state().place?.at).toBe(500_000)
    })

    it('moves the place once the person rests two pages from where a link landed', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit, inView } = await reader(store)
        made.openPageFromLink(2)
        await pagesInit()
        inView(2)
        inView(3)
        inView(4)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(4)
        expect(made.placeOffer).toBeNull()
    })

    it('moves the place when Next page is pressed twice and pdf.js reports both turns together', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit, inView } = await reader(store)
        made.openPageFromLink(2)
        await pagesInit()
        inView(2)
        made.nextPage()
        made.nextPage()
        inView(4)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.page).toBe(4)
    })

    it('goes on from the page box even to the next page, which is a jump and not reading on', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit, inView } = await reader(store)
        made.openPageFromLink(2)
        await pagesInit()
        inView(2)
        made.goToPage(3)
        inView(3)
        made.nextPage()
        inView(4)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(made.placeOffer).not.toBeNull()
    })

    it('starts a visit when a link moves a PDF that is open, and goes on from a jump by the page box', async () => {
        const store = await storeAtPage6()
        const { made, shown, pagesInit, inView } = await reader(store)
        await pagesInit()
        inView(6, 0.25)
        made.openPageFromLink(2)
        expect(shown.at(-1)).toBe(2)
        inView(2)
        expect(made.placeOffer?.place.page).toBe(6)
        // The page box: the part in view skips pages.
        made.goToPage(8)
        inView(8)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(made.placeOffer).not.toBeNull()
    })

    it('has nothing to offer for a link to the page the place is on', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit, inView } = await reader(store)
        made.openPageFromLink(6)
        await pagesInit()
        inView(6)
        expect(made.placeOffer).toBeNull()
    })

    it('goes to the place and keeps the place here from the bar', async () => {
        const store = await storeAtPage6()
        const gone = await reader(store)
        gone.made.openPageFromLink(2)
        await gone.pagesInit()
        gone.made.goToPlace()
        await vi.advanceTimersByTimeAsync(0)
        expect(gone.shown.at(-1)).toBe(6)
        expect(gone.made.placeOffer).toBeNull()

        const kept = await reader(store)
        kept.made.openPageFromLink(2)
        await kept.pagesInit()
        kept.made.keepPlaceHere()
        expect(store.state().place).toEqual({ page: 2, offset: 0, at: 1_000_000 })
        expect(kept.made.placeOffer).toBeNull()
    })

    it('comes back to the page in view when the pages are made again, without that being a link or a move', async () => {
        const store = await openSyncedPdfState({ doc: new Y.Doc(), ready: async () => {}, flush: async () => {}, release: () => {} })
        store.setPlace({ page: 1, offset: 0, at: 500_000 })
        const { made, shown, pagesInit, inView } = await reader(store)
        made.openPageFromLink(3)
        await pagesInit()
        inView(3)
        made.page = 3
        made.setDarkPages(true)
        // pdf.js shows page 1 while it makes the pages again. The place is on page 1, and the person has not gone there.
        inView(1)
        await pagesInit()
        expect(shown.at(-1)).toBe(3)
        inView(3)
        vi.advanceTimersByTime(REST * 2)
        expect(made.placeOffer?.place.page).toBe(1)
        expect(store.state().place?.at).toBe(500_000)
    })

    it('forgets the place, so it next opens at the start, and brings it back on Undo', async () => {
        const store = await storeAtPage6()
        const { made, pagesInit } = await reader(store)
        await pagesInit()
        expect(made.forgetPlace()).toBe(true)
        expect(made.hasPlace).toBe(false)
        const again = await reader(store)
        await again.pagesInit()
        expect(again.shown).toEqual([])
        expect(made.undoForgetPlace()).toMatchObject({ outcome: 'restored', place: { page: 6 } })
        expect(made.hasPlace).toBe(true)
    })
})
