import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

// The unit tests run without Svelte's compiler, so the rune is the plain value it holds. The reader
// also listens to the window for the frame's messages: this one keeps the listener for the test.
const page = vi.hoisted(() => {
    const state = <T>(value: T) => value
    const held: { hear: ((event: { source: unknown; data: unknown }) => void) | null } = { hear: null }
    Object.assign(globalThis, {
        $state: Object.assign(state, { raw: state }),
        window: { addEventListener: (_type: string, listener: (event: { source: unknown; data: unknown }) => void) => void (held.hear = listener) },
    })
    return held
})

// The fonts are files of the app, and the screen lock is the browser's: neither is what is tested here.
vi.mock('./ebook-fonts', () => ({ loadEbookFont: async () => [] }))
vi.mock('../pdf/wake-lock', () => ({ browserKeepScreenOn: () => ({ setEnabled() {}, touched() {}, destroy() {} }) }))

import { EBOOK_FRAME_PROTOCOL, type AppToFrame } from '#lib/document/ebook/ebook-frame-protocol.js'
import type { EbookStateStore } from '#lib/document/ebook/ebook-state.js'
import { openSyncedEbookState } from '#lib/document/ebook/synced-ebook-state.js'

import { PLACE_WRITE_DELAY_MS } from '../reading-place-keeper'
import { EbookReader } from './ebook-reader.svelte'

/**
 * `EbookReader` itself, with a stand-in for the frame: what it sends the frame, and what it does with
 * the Reading Place when the frame answers as foliate does. The rule and its keeper have tests of
 * their own (`ebook-reading-place.test.ts`); these hold the reader's wiring to them.
 */

const REST = PLACE_WRITE_DELAY_MS
const cfiAt = (n: number) => `epubcfi(/6/4!/4/${n * 2})`
const relocate = (n: number, chapter: string | null = null) => ({ type: 'relocate', cfi: cfiAt(n), fraction: n / 100, chapter })

/** A reader of an EBook whose store is `store`, with the frame's side of the conversation in the test's hands. */
async function opened(store: EbookStateStore, options: { link?: number; at: number }) {
    const sent: AppToFrame[] = []
    const frameWindow = { postMessage: (message: AppToFrame) => sent.push(message) }
    const reader = new EbookReader({ graphId: 'garden', target: () => 'garden-notes.epub', name: () => 'garden-notes.epub', openState: async () => store })
    reader.attachFrame({ contentWindow: { frames: [frameWindow] } } as unknown as HTMLIFrameElement)
    const say = (message: object) => page.hear?.({ source: frameWindow, data: message })
    if (options.link !== undefined) reader.openPlaceFromLink(cfiAt(options.link))
    const opening = reader.open('blob:garden-notes')
    say({ type: 'ready', protocol: EBOOK_FRAME_PROTOCOL })
    await opening
    // As foliate does: the place it opened at, then that it is open.
    say(relocate(options.at))
    say({ type: 'opened', title: 'Garden Notes', author: '', toc: [], direction: 'ltr', fixedLayout: false, hasPrintPages: false })
    /** The person turns to a screen: the frame reports the place, then that they read on to it. */
    const turnTo = (n: number) => {
        say(relocate(n))
        say({ type: 'readOn' })
    }
    return { reader, sent, say, turnTo }
}

async function storeAt37(): Promise<EbookStateStore> {
    const store = await openSyncedEbookState({ doc: new Y.Doc(), ready: async () => {}, flush: async () => {}, release: () => {} })
    store.setPlace({ cfi: cfiAt(37), fraction: 0.37, at: 500_000, chapter: 'Beans' })
    return store
}

beforeEach(() => {
    vi.stubGlobal('fetch', async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(1_000_000)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('an EBook reader and the Reading Place', () => {
    it('opens at the place, and writes it only once the person turns the page and rests', async () => {
        const store = await storeAt37()
        const { reader, sent, turnTo } = await opened(store, { at: 37 })
        expect(sent.find((message) => message.type === 'open')).toMatchObject({ place: cfiAt(37) })
        expect(reader.hasPlace).toBe(true)
        expect(reader.placeOffer).toBeNull()
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        turnTo(38)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.38)
    })

    it('writes where the person had turned to when the tab closes before the rest', async () => {
        const store = await storeAt37()
        const { reader, turnTo } = await opened(store, { at: 37 })
        turnTo(38)
        turnTo(39)
        await reader.destroy()
        expect(store.state().place?.fraction).toBe(0.39)
    })

    it('opens at a link\'s passage, offers the place, and does not write it for one turn or as the tab closes', async () => {
        const store = await storeAt37()
        const { reader, sent, turnTo } = await opened(store, { link: 60, at: 60 })
        expect(sent.find((message) => message.type === 'open')).toMatchObject({ place: cfiAt(60) })
        expect(reader.placeOffer).toEqual({ place: { cfi: cfiAt(37), fraction: 0.37, at: 500_000, chapter: 'Beans' }, elsewhere: false })
        turnTo(61)
        vi.advanceTimersByTime(REST * 2)
        turnTo(63)
        await reader.destroy()
        expect(store.state().place?.at).toBe(500_000)
    })

    it('moves the place once the person rests two turns from where a link landed', async () => {
        const store = await storeAt37()
        const { reader, turnTo } = await opened(store, { link: 60, at: 60 })
        turnTo(61)
        turnTo(62)
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.62)
        expect(reader.placeOffer).toBeNull()
    })

    it('starts a visit when a link moves an EBook that is open, and goes on from a jump inside the reader', async () => {
        const store = await storeAt37()
        const { reader, sent, say, turnTo } = await opened(store, { at: 37 })
        reader.openPlaceFromLink(cfiAt(60))
        expect(sent.at(-1)).toEqual({ type: 'goTo', target: cfiAt(60) })
        say(relocate(60))
        expect(reader.placeOffer?.place.fraction).toBe(0.37)
        turnTo(61)
        turnTo(62)
        // The contents, before resting: the frame reports the place, and no reading on.
        reader.goTo('chapter-3.xhtml')
        say(relocate(80))
        vi.advanceTimersByTime(REST * 2)
        expect(store.state().place?.at).toBe(500_000)
        expect(reader.placeOffer).not.toBeNull()
    })

    it('still moves the place when the frame reports the text settling between the turns and the rest', async () => {
        const store = await storeAt37()
        const { say, turnTo } = await opened(store, { link: 60, at: 60 })
        turnTo(61)
        turnTo(62)
        // As the frame does when its size changes: a place, and no reading on.
        say({ ...relocate(62), fraction: 0.613 })
        vi.advanceTimersByTime(REST)
        expect(store.state().place?.fraction).toBe(0.613)
    })

    it('goes to the place and keeps the place here from the bar', async () => {
        const store = await storeAt37()
        const gone = await opened(store, { link: 60, at: 60 })
        gone.reader.goToPlace()
        expect(gone.sent.at(-1)).toEqual({ type: 'goTo', target: cfiAt(37) })
        expect(gone.reader.placeOffer).toBeNull()

        const kept = await opened(await storeAt37(), { link: 60, at: 60 })
        kept.reader.keepPlaceHere()
        expect(kept.reader.placeOffer).toBeNull()
    })

    it('forgets the place, so it next opens at the start, and brings it back on Undo', async () => {
        const store = await storeAt37()
        const { reader } = await opened(store, { at: 37 })
        expect(reader.forgetPlace()).toBe(true)
        expect(reader.hasPlace).toBe(false)
        const again = await opened(store, { at: 1 })
        expect(again.sent.find((message) => message.type === 'open')).toMatchObject({ place: null })
        expect(reader.undoForgetPlace()).toMatchObject({ outcome: 'restored' })
        expect(reader.hasPlace).toBe(true)
        expect(store.state().place?.fraction).toBe(0.37)
    })

    it('goes to a link pressed after the place had gone to the frame and before the EBook opened', async () => {
        const store = await storeAt37()
        const sent: AppToFrame[] = []
        const frameWindow = { postMessage: (message: AppToFrame) => sent.push(message) }
        const reader = new EbookReader({ graphId: 'garden', target: () => 'garden-notes.epub', name: () => 'garden-notes.epub', openState: async () => store })
        reader.attachFrame({ contentWindow: { frames: [frameWindow] } } as unknown as HTMLIFrameElement)
        const say = (message: object) => page.hear?.({ source: frameWindow, data: message })
        const opening = reader.open('blob:garden-notes')
        say({ type: 'ready', protocol: EBOOK_FRAME_PROTOCOL })
        await opening
        reader.openPlaceFromLink(cfiAt(60))
        say(relocate(37))
        say({ type: 'opened', title: 'Garden Notes', author: '', toc: [], direction: 'ltr', fixedLayout: false, hasPrintPages: false })
        expect(sent.at(-1)).toEqual({ type: 'goTo', target: cfiAt(60) })
        say(relocate(60))
        expect(reader.placeOffer?.place.fraction).toBe(0.37)
    })
})

describe('an EBook reader and a highlight made for an action', () => {
    const selection = { type: 'selection', text: 'water  the beans', cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:15)', chapter: 'Beans', fraction: 0.37 }

    it('keeps nothing for a draft, and the words stay selected', async () => {
        const store = await storeAt37()
        const { reader, say } = await opened(store, { at: 37 })
        say(selection)
        const draft = reader.draftHighlight()
        expect(draft).toMatchObject({ text: 'water the beans', chapter: 'Beans' })
        expect(store.state().highlights).toEqual([])
        expect(reader.selection).not.toBeNull()
        expect(reader.canUndo).toBe(false)
    })

    it('keeps the highlight as one step to undo once it is added, and nothing after the tab has closed', async () => {
        const store = await storeAt37()
        const { reader, say } = await opened(store, { at: 37 })
        say(selection)
        const draft = reader.draftHighlight()!
        expect(reader.addHighlight(draft)).toBe(true)
        expect(store.state().highlights.map((highlight) => highlight.id)).toEqual([draft.id])
        expect(reader.selection).toBeNull()
        expect(reader.canUndo).toBe(true)

        const closed = await opened(await storeAt37(), { at: 37 })
        closed.say(selection)
        const late = closed.reader.draftHighlight()!
        await closed.reader.destroy()
        expect(closed.reader.addHighlight(late)).toBe(false)
    })
})
