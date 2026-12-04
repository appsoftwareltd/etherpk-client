import { describe, expect, it } from 'vitest'

import { APP_APPROVED_KEY_PREFIX, APP_STALLED_AFTER_MS, APP_STARTING_KEY_PREFIX, type AppRunStorage, appFingerprint, createAppRunMemory } from './app-run-memory'

function storage(initial: Record<string, string> = {}): AppRunStorage & { held: Map<string, string> } {
    const held = new Map(Object.entries(initial))
    return { held, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => void held.set(key, value), removeItem: (key) => void held.delete(key) }
}
const refusing: AppRunStorage = {
    getItem: () => {
        throw new Error('refused')
    },
    setItem: () => {
        throw new Error('refused')
    },
    removeItem: () => {
        throw new Error('refused')
    },
}

describe('what a device remembers of a graph’s apps', () => {
    it('remembers that Run was pressed for a text, for that graph alone', () => {
        const store = storage()
        const garden = createAppRunMemory('garden', store)
        expect(garden.approved('aaa')).toBe(false)
        garden.approve('aaa')
        expect(garden.approved('aaa')).toBe(true)
        expect(garden.approved('bbb')).toBe(false)
        expect(createAppRunMemory('garden', store).approved('aaa')).toBe(true)
        expect(createAppRunMemory('kitchen', store).approved('aaa')).toBe(false)
        expect(store.held.get(`${APP_APPROVED_KEY_PREFIX}garden`)).toBe('["aaa"]')
    })

    it('marks an app as starting until it settles, so one that stopped the page is found on a later visit', () => {
        const store = storage()
        let now = 1000
        const before = createAppRunMemory('garden', store, { pageId: 'first', now: () => now })
        before.starting('aaa')
        // The page stops here. A later visit, in a new page, reads what it left.
        now += APP_STALLED_AFTER_MS
        const after = createAppRunMemory('garden', store, { pageId: 'second', now: () => now })
        expect(after.stalled('aaa')).toBe(true)
        expect(after.stalled('bbb')).toBe(false)
        expect(createAppRunMemory('kitchen', store, { pageId: 'second', now: () => now }).stalled('aaa')).toBe(false)
        // Run is the person's choice to start it: every page's mark goes.
        after.settled('aaa', true)
        expect(after.stalled('aaa')).toBe(false)
        expect(store.held.has(`${APP_STARTING_KEY_PREFIX}garden`)).toBe(false)
    })

    it('does not take a page’s own mark for a stopped page: the same app is starting in another pane', () => {
        const memory = createAppRunMemory('garden', storage(), { pageId: 'first', now: () => 1000 + APP_STALLED_AFTER_MS })
        memory.starting('aaa')
        expect(memory.stalled('aaa')).toBe(false)
    })

    it('does not take another tab’s fresh mark for a stopped page, and takes away only its own mark when it settles', () => {
        const store = storage()
        let now = 1000
        const tab = createAppRunMemory('garden', store, { pageId: 'tab', now: () => now })
        const other = createAppRunMemory('garden', store, { pageId: 'other', now: () => now })
        tab.starting('aaa')
        now += 2000
        expect(other.stalled('aaa')).toBe(false)
        other.starting('aaa')
        other.settled('aaa')
        // The first tab never settled: once its mark is older than any start that went well, it counts.
        now += APP_STALLED_AFTER_MS
        expect(other.stalled('aaa')).toBe(true)
        expect(tab.stalled('aaa')).toBe(false)
    })

    it('keeps the newest fingerprints when there are more than it holds', () => {
        const memory = createAppRunMemory('garden', storage())
        for (let n = 0; n < 205; n++) memory.approve(`app-${n}`)
        expect(memory.approved('app-0')).toBe(false)
        expect(memory.approved('app-5')).toBe(true)
        expect(memory.approved('app-204')).toBe(true)
    })

    it.each([
        ['storage that refuses', refusing],
        ['no storage', null],
    ])('remembers for the visit with %s', (_what, store) => {
        let now = 1000
        const memory = createAppRunMemory('garden', store, { pageId: 'first', now: () => now })
        memory.approve('aaa')
        memory.starting('bbb')
        expect(memory.approved('aaa')).toBe(true)
        // Read through the same memory as a later page would, where storage keeps nothing between pages.
        now += APP_STALLED_AFTER_MS
        expect(memory.stalled('bbb')).toBe(false)
        memory.settled('bbb')
        expect(memory.stalled('bbb')).toBe(false)
    })

    it('reads nothing from a value that is not a list of fingerprints', () => {
        const memory = createAppRunMemory('garden', storage({ [`${APP_APPROVED_KEY_PREFIX}garden`]: '{"aaa":true}', [`${APP_STARTING_KEY_PREFIX}garden`]: 'not json' }))
        expect(memory.approved('aaa')).toBe(false)
        expect(memory.stalled('aaa')).toBe(false)
    })
})

describe('the fingerprint of an app’s text', () => {
    it('is the same for the same text and another for any change', async () => {
        const one = await appFingerprint('<p>Beans</p>')
        expect(one).toMatch(/^[0-9a-f]{32}$/)
        expect(await appFingerprint('<p>Beans</p>')).toBe(one)
        expect(await appFingerprint('<p>Beans</p> ')).not.toBe(one)
    })
})
