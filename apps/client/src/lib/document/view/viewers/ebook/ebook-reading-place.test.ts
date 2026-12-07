import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import type { EbookPlace, EbookStateStore } from '#lib/document/ebook/ebook-state.js'
import { openSyncedEbookState } from '#lib/document/ebook/synced-ebook-state.js'

import { PLACE_WRITE_DELAY_MS } from '../reading-place-keeper'
import { EbookReadingPlace, type EbookPosition } from './ebook-reading-place'

/**
 * The EBook reader's Reading Place, driven as `EbookReader` drives it (an open, a link, and what the
 * frame reports: each place, and that the person read on to it) over the real store, with the clock in
 * the test's hands. The reader itself is a class of runes over a frame, which this tier cannot load:
 * `tests-client/ebook-reader.test.ts` covers it in a browser.
 */

const REST = PLACE_WRITE_DELAY_MS

function device() {
    const doc = new Y.Doc()
    return { doc, open: () => openSyncedEbookState({ doc, ready: async () => {}, flush: async () => {}, release: () => {} }) }
}

function sync(one: Y.Doc, two: Y.Doc): void {
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two))
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one))
}

function reader(store: EbookStateStore) {
    const sentTo: EbookPlace[] = []
    const place = new EbookReadingPlace({ goTo: (to) => sentTo.push(to), changed: () => {} })
    place.attach(store)
    return { place, sentTo }
}

/** A screen of a made-up EBook, a hundred screens long: screen 37 ends 37% of the way through. */
const screen = (n: number, chapter?: string): EbookPosition => ({ cfi: `epubcfi(/6/4!/4/${n * 2})`, fraction: n / 100, ...(chapter ? { chapter } : {}) })

/** The person turns to a screen: the frame reports the place, then that they read on to it. */
function turnTo(place: EbookReadingPlace, n: number): void {
    place.relocated(screen(n))
    place.readOn()
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
})
afterEach(() => vi.useRealTimers())

/** A store whose place is 37% of the way through, in a chapter called Beans. */
async function storeAt37(): Promise<EbookStateStore> {
    const store = await device().open()
    store.setPlace({ ...screen(37, 'Beans'), at: 500_000 })
    return store
}

describe('an EBook opened plainly', () => {
    it('writes nothing while the layout settles, and writes where the person rests after a turn', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        // The reading font arrives and the text sets again: a place a little on, with no turn behind it.
        place.relocated({ ...screen(37), fraction: 0.3705 })
        place.relocated({ ...screen(37), fraction: 0.373 })
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        turnTo(place, 38)
        vi.advanceTimersByTime(REST)
        expect(store.state().place).toEqual({ ...screen(38), at: 1_000_000 + REST * 3 })
    })

    it('takes a first turn too short to tell from the layout settling as a move, once the frame says the person read on', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        // A long EBook: a page is a small share of it.
        place.relocated({ cfi: 'epubcfi(/6/4!/4/76)', fraction: 0.372 })
        place.readOn()
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.372)
    })

    it('keeps the chapter with the place, so the place can be named later', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37, 'Beans'), false)
        place.relocated(screen(38, 'Peas'))
        place.readOn()
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.chapter).toBe('Peas')
    })

    it('moves the place with a jump from the contents, as it always did', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        place.relocated(screen(80))
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.8)
    })

    it('takes the first place the frame reports as where it opened, when none had come yet', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(null, false)
        place.relocated(screen(37))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(place.offer).toBeNull()
    })
})

describe('an EBook opened by a link', () => {
    async function visiting() {
        const store = await storeAt37()
        const { place, sentTo } = reader(store)
        place.openedAt(screen(60), true)
        return { store, place, sentTo }
    }

    it('offers the place with its chapter, and does not write it on the passage or one turn from it', async () => {
        const { store, place } = await visiting()
        expect(place.offer).toEqual({ place: { ...screen(37, 'Beans'), at: 500_000 }, elsewhere: false })
        vi.advanceTimersByTime(REST * 2)
        turnTo(place, 61)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(place.offer).not.toBeNull()
    })

    it('moves the place once the person rests two turns on, or two turns back', async () => {
        const on = await visiting()
        turnTo(on.place, 61)
        turnTo(on.place, 62)
        vi.advanceTimersByTime(REST)
        expect(on.store.state().place?.fraction).toBe(0.62)
        expect(on.place.offer).toBeNull()

        const back = await visiting()
        turnTo(back.place, 59)
        turnTo(back.place, 58)
        vi.advanceTimersByTime(REST)
        expect(back.store.state().place?.fraction).toBe(0.58)
    })

    it('does not count turns that come back', async () => {
        const { store, place } = await visiting()
        for (const n of [61, 62, 63, 62, 61, 60]) turnTo(place, n)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
    })

    it('does not count the text settling again after a change of size, which is no turn', async () => {
        const { store, place } = await visiting()
        // The frame reports a new place for the same passage, and says nothing of reading on.
        place.relocated({ ...screen(60), fraction: 0.612 })
        place.relocated({ ...screen(60), fraction: 0.624 })
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
    })

    it('still moves the place when the text settles again between the turns and the rest', async () => {
        const { store, place } = await visiting()
        turnTo(place, 61)
        turnTo(place, 62)
        // The window changed size: a new place for the same passage, which is no jump and no turn.
        place.relocated({ ...screen(62), fraction: 0.613 })
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.613)
    })

    it('counts a place the frame says was read on to as a turn, though the reader had asked for a jump that went nowhere', async () => {
        const { store, place } = await visiting()
        place.relocated(screen(61), true)
        place.readOn()
        turnTo(place, 62)
        turnTo(place, 63)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.63)
    })

    it('goes on from where a jump inside the reader lands, without moving the place', async () => {
        const { store, place } = await visiting()
        turnTo(place, 61)
        turnTo(place, 62)
        // Before resting: the contents, the percent box, Find, Back, or a link in the EBook.
        place.relocated(screen(80), true)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(place.offer).not.toBeNull()
        turnTo(place, 81)
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        turnTo(place, 82)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.82)
    })

    it('has nothing to offer when the link is to the passage the place is on', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt({ ...screen(37), fraction: 0.372 }, true)
        expect(place.offer).toBeNull()
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
    })

    it('has nothing to offer once the person arrives at the place', async () => {
        const { place } = await visiting()
        place.relocated(screen(37))
        expect(place.offer).toBeNull()
    })

    it('starts a visit where a link lands in an EBook that is already open', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        turnTo(place, 38)
        place.linkAsked()
        place.relocated(screen(60))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(place.offer?.place.fraction).toBe(0.37)
    })

    it('keeps the place here when asked, and goes to the place when asked', async () => {
        const kept = await visiting()
        kept.place.keepHere()
        expect(kept.store.state().place).toEqual({ ...screen(60), at: 1_000_000 })
        expect(kept.place.offer).toBeNull()

        const gone = await visiting()
        gone.place.goToPlace()
        expect(gone.sentTo.map((to) => to.cfi)).toEqual([screen(37).cfi])
        expect(gone.place.offer).toBeNull()
    })

    it('with no place yet offers nothing, and stores nothing until the person rests two turns on', async () => {
        const store = await device().open()
        const { place } = reader(store)
        place.openedAt(screen(60), true)
        turnTo(place, 61)
        vi.advanceTimersByTime(REST * 2)
        expect(place.offer).toBeNull()
        expect(store.state().place).toBeUndefined()
        turnTo(place, 62)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.62)
    })

    it('moves no place by turns when the frame is an earlier one that never says the person read on', async () => {
        const { store, place } = await visiting()
        for (const n of [61, 62, 63]) place.relocated(screen(n))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        place.keepHere()
        expect(store.state().place?.fraction).toBe(0.63)
    })
})

describe('a place written in another tab or on another device', () => {
    it('is gone to by an EBook just opened and not yet moved, and offered once the person has read on', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        const away = await there.open()
        const { place, sentTo } = reader(store)
        place.openedAt(screen(1), false)
        away.setPlace({ ...screen(37), at: 900_000 })
        sync(here.doc, there.doc)
        expect(sentTo.map((to) => to.fraction)).toEqual([0.37])
        // The reader shows it: a jump, with no reading on.
        place.relocated(screen(37))
        turnTo(place, 38)
        vi.advanceTimersByTime(REST)
        sync(here.doc, there.doc)
        vi.setSystemTime(1_100_000)
        away.setPlace({ ...screen(70), at: 1_050_000 })
        sync(here.doc, there.doc)
        expect(sentTo).toHaveLength(1)
        expect(place.offer).toEqual({ place: { ...screen(70), at: 1_050_000 }, elsewhere: true })
    })

    it('does not offer this reader its own writes, or a change to the highlights', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        turnTo(place, 38)
        vi.advanceTimersByTime(REST)
        store.putHighlight({ id: 'a', cfi: screen(38).cfi, colour: '#ffee00', text: 'beans', fraction: 0.38, createdAt: 1, updatedAt: 1 })
        expect(place.offer).toBeNull()
    })
})

describe('Forget my place', () => {
    it('forgets the place, and a write pending in another reader or late from another device does not bring it back', async () => {
        const here = device()
        const there = device()
        const store = await here.open()
        store.setPlace({ ...screen(37), at: 500_000 })
        sync(here.doc, there.doc)
        const away = await there.open()
        const first = reader(store).place
        const second = reader(store).place
        first.openedAt(screen(37), false)
        second.openedAt(screen(37), false)
        turnTo(second, 38)
        // Read on the other device while it was offline, before the forget here.
        away.setPlace({ ...screen(50), at: 900_000 })
        expect(first.forget()).toBe(true)
        vi.advanceTimersByTime(REST * 2)
        sync(here.doc, there.doc)
        expect(store.state().place).toBeUndefined()
        expect(away.state().place).toBeUndefined()
        expect(first.place).toBeNull()
        expect(second.place).toBeNull()
    })

    it('brings the place back on Undo, and changes nothing once a newer place exists', async () => {
        const store = await storeAt37()
        const { place } = reader(store)
        place.openedAt(screen(37), false)
        place.forget()
        expect(place.undoForget()?.outcome).toBe('restored')
        expect(store.state().place?.fraction).toBe(0.37)

        place.forget()
        turnTo(place, 38)
        turnTo(place, 39)
        vi.advanceTimersByTime(REST)
        expect(place.undoForget()).toMatchObject({ outcome: 'newer', place: { fraction: 0.39 } })
        expect(store.state().place?.fraction).toBe(0.39)
    })
})
