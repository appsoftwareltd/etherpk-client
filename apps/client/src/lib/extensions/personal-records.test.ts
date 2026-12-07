import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import {
    extensionPersonalRecords,
    folderPersonalRecords,
    memoryPersonalRecords,
    personalRecordsFileName,
    personalRecordsFileText,
    personalRecordsFromFileName,
    readPersonalRecordsFile,
    refusingPersonalRecords,
    RECORDS_MAP,
    syncedPersonalRecords,
} from './personal-records'

/** A folder's `etherpk/` in memory, with the calls a test can count. */
function memoryFolder(files: Record<string, string> = {}) {
    const held = new Map(Object.entries(files))
    return {
        held,
        writes: [] as string[],
        async exists(_dir: string, name: string) {
            return held.has(name)
        },
        async read(_dir: string, name: string) {
            const text = held.get(name)
            if (text === undefined) throw new Error('missing')
            return { text, lastModified: 0, size: text.length }
        },
        async write(_dir: string, name: string, text: string) {
            held.set(name, text)
            this.writes.push(name)
            return { text, lastModified: 0, size: text.length }
        },
        async list() {
            return [...held.keys()].map((name) => ({ name, lastModified: 0, size: 0 }))
        },
    }
}

/** The tabs of one browser that have a graph open, in memory: what one tells of a file, every other hears. */
function memoryTabs() {
    const hearing = new Map<string, Set<() => void>>()
    return (channel: string, heard: () => void) => {
        let listeners = hearing.get(channel)
        if (!listeners) hearing.set(channel, (listeners = new Set()))
        const others = listeners
        others.add(heard)
        return {
            tell: () => [...others].filter((other) => other !== heard).forEach((other) => other()),
            close: () => void others.delete(heard),
        }
    }
}

/** The browser's Web Locks, in memory: one holder of a name at a time, in the order asked. */
function memoryLocks() {
    const tails = new Map<string, Promise<unknown>>()
    return {
        request<T>(name: string, work: () => Promise<T>): Promise<T> {
            const run = (tails.get(name) ?? Promise.resolve()).then(work)
            tails.set(
                name,
                run.catch(() => {}),
            )
            return run
        },
    }
}

/** A page and its window, as far as a records file listens to them. */
function memoryPage() {
    const listeners = { page: new Map<string, Set<() => void>>(), window: new Map<string, Set<() => void>>() }
    const target = (of: Map<string, Set<() => void>>) => ({
        addEventListener(type: string, listener: () => void) {
            if (!of.has(type)) of.set(type, new Set())
            of.get(type)!.add(listener)
        },
        removeEventListener(type: string, listener: () => void) {
            of.get(type)?.delete(listener)
        },
    })
    const page = { visibilityState: 'visible', ...target(listeners.page) }
    return {
        page,
        window: target(listeners.window),
        /** The page going out of sight, or coming back. */
        show(state: 'hidden' | 'visible') {
            page.visibilityState = state
            for (const listener of [...(listeners.page.get('visibilitychange') ?? [])]) listener()
        },
        pagehide() {
            for (const listener of [...(listeners.window.get('pagehide') ?? [])]) listener()
        },
        listening: () => [...listeners.page.values(), ...listeners.window.values()].reduce((count, set) => count + set.size, 0),
    }
}

/** `BroadcastChannel`, in memory: a message reaches every other open channel of the same name. */
function memoryBroadcastChannel() {
    const open = new Set<Channel>()
    class Channel {
        onmessage: ((event: { data: unknown }) => void) | null = null
        constructor(readonly name: string) {
            open.add(this)
        }
        postMessage(data: unknown) {
            // As the browser's does: a closed channel refuses to post.
            if (!open.has(this)) throw new DOMException('Channel is closed', 'InvalidStateError')
            for (const other of [...open]) if (other !== this && other.name === this.name) other.onmessage?.({ data })
        }
        close() {
            open.delete(this)
        }
    }
    return { Channel, open }
}

/** A synced graph's private documents in memory: one Y.Doc per id, and the root document's index. */
function memoryGraph() {
    const docs = new Map<string, Y.Doc>()
    const index = new Map<string, Set<string>>()
    const retained = new Map<string, number>()
    return {
        docs,
        retained,
        async personalRecordsDocId(member: string, extensionId: string, collection: string) {
            return `${member}:${extensionId}:${collection}`
        },
        personalRecordsIndex(member: string) {
            let names = index.get(member)
            if (!names) index.set(member, (names = new Set()))
            const held = names
            return { names: () => [...held], add: (name: string) => void held.add(name), remove: (name: string) => void held.delete(name) }
        },
        retainDoc(docId: string) {
            retained.set(docId, (retained.get(docId) ?? 0) + 1)
            return () => retained.set(docId, (retained.get(docId) ?? 1) - 1)
        },
        docSync(docId: string) {
            let doc = docs.get(docId)
            if (!doc) docs.set(docId, (doc = new Y.Doc()))
            const held = doc
            return { doc: held, ready: async () => {}, flush: async () => {} }
        },
    }
}

/** The graph every folder test opens, as the browser would name it. */
const GRAPH = 'garden-graph'

describe('Personal Records', () => {
    it('keeps a record and reads it back', async () => {
        const records = extensionPersonalRecords(memoryPersonalRecords(), 'garden')
        const beds = await records.open('beds')
        beds.set('bed:1', { plants: ['beans'], watered: 3 })
        expect(beds.get('bed:1')).toEqual({ plants: ['beans'], watered: 3 })
        expect(beds.keys()).toEqual(['bed:1'])
        beds.remove('bed:1')
        expect(beds.get('bed:1')).toBeUndefined()
    })

    it('keeps a copy of the value, so changing the object after does not change the record', async () => {
        const beds = await extensionPersonalRecords(memoryPersonalRecords(), 'garden').open('beds')
        const value = { plants: ['beans'] }
        beds.set('bed:1', value)
        value.plants.push('peas')
        expect(beds.get('bed:1')).toEqual({ plants: ['beans'] })
    })

    it('refuses a key, a collection name and a value it cannot keep, saying why', async () => {
        const records = extensionPersonalRecords(memoryPersonalRecords(), 'garden')
        await expect(records.open('no spaces')).rejects.toThrow(/collection name/)
        const beds = await records.open('beds')
        expect(() => beds.set('a key', 1)).toThrow(/record key/)
        expect(() => beds.set('k', undefined)).toThrow(/JSON/)
        expect(() => beds.set('k', 'x'.repeat(70 * 1024))).toThrow(/over the 65536/)
    })

    it('tells a listener what changed, and whether it came from elsewhere', async () => {
        const backend = memoryPersonalRecords()
        const beds = await extensionPersonalRecords(backend, 'garden').open('beds')
        const heard = vi.fn()
        beds.subscribe(heard)
        beds.transact(() => {
            beds.set('a', 1)
            beds.set('b', 2)
        })
        expect(heard).toHaveBeenCalledTimes(1)
        expect(heard.mock.calls[0][0]).toEqual({ keys: expect.arrayContaining(['a', 'b']), remote: false })
        // Another device's update arrives.
        const other = new Y.Doc()
        other.getMap(RECORDS_MAP).set('c', 3)
        Y.applyUpdate(backend.doc('garden', 'beds'), Y.encodeStateAsUpdate(other))
        expect(heard).toHaveBeenLastCalledWith({ keys: ['c'], remote: true })
    })

    it('lists the collections that hold records, and deleting one empties it', async () => {
        const records = extensionPersonalRecords(memoryPersonalRecords(), 'garden')
        const beds = await records.open('beds')
        beds.set('a', 1)
        await records.open('sheds')
        expect(await records.names()).toEqual(['beds'])
        await records.delete('beds')
        expect(beds.keys()).toEqual([])
    })

    it('writes nothing once closed', async () => {
        const beds = await extensionPersonalRecords(memoryPersonalRecords(), 'garden').open('beds')
        beds.close()
        expect(() => beds.set('a', 1)).toThrow(/closed/)
    })

    it('says why, and refuses every write, where there is no one to keep records for', async () => {
        const records = extensionPersonalRecords(refusingPersonalRecords('No account here.'), 'garden')
        expect(records.problem()).toBe('No account here.')
        const beds = await records.open('beds')
        expect(beds.keys()).toEqual([])
        expect(() => beds.set('a', 1)).toThrow('No account here.')
    })
})

describe('Personal Records on a synced graph', () => {
    it("keeps each collection in the person's own document, named once in the root document's index", async () => {
        const graph = memoryGraph()
        const records = extensionPersonalRecords(syncedPersonalRecords({ graph, memberKey: 'member-one' }), 'garden')
        const beds = await records.open('beds')
        beds.set('a', 1)
        beds.set('b', 2)
        expect(graph.docs.get('member-one:garden:beds')?.getMap(RECORDS_MAP).get('a')).toBe(1)
        expect(graph.personalRecordsIndex('member-one').names()).toEqual(['garden/beds'])
        expect(await records.names()).toEqual(['beds'])
        // Another extension's collections are not this one's.
        await (await extensionPersonalRecords(syncedPersonalRecords({ graph, memberKey: 'member-one' }), 'garden-two').open('beds')).set('x', 1)
        expect(await records.names()).toEqual(['beds'])
    })

    it('lets the document go when the collection closes', async () => {
        const graph = memoryGraph()
        const beds = await extensionPersonalRecords(syncedPersonalRecords({ graph, memberKey: 'member-one' }), 'garden').open('beds')
        expect(graph.retained.get('member-one:garden:beds')).toBe(1)
        beds.close()
        expect(graph.retained.get('member-one:garden:beds')).toBe(0)
    })

    it('two devices that write while apart keep both records once they meet', async () => {
        const one = memoryGraph()
        const two = memoryGraph()
        const onRecords = (graph: ReturnType<typeof memoryGraph>) => extensionPersonalRecords(syncedPersonalRecords({ graph, memberKey: 'member-one' }), 'garden').open('beds')
        const first = await onRecords(one)
        const second = await onRecords(two)
        first.set('bed:1:device-a', { at: 1 })
        second.set('bed:1:device-b', { at: 2 })
        const a = one.docs.get('member-one:garden:beds')!
        const b = two.docs.get('member-one:garden:beds')!
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
        Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
        expect(first.keys().sort()).toEqual(['bed:1:device-a', 'bed:1:device-b'])
        expect(second.keys().sort()).toEqual(['bed:1:device-a', 'bed:1:device-b'])
    })

    it('has nowhere to keep records without an account', async () => {
        const records = extensionPersonalRecords(syncedPersonalRecords({ graph: memoryGraph(), memberKey: null }), 'garden')
        expect(records.problem()).toMatch(/no account/)
    })
})

describe('Personal Records in a graph folder', () => {
    it('names each file for its extension and collection, and reads the name back', () => {
        expect(personalRecordsFileName('garden', 'reviews-2026-01')).toBe('records.garden.reviews-2026-01.json')
        expect(personalRecordsFromFileName('records.garden.reviews-2026-01.json')).toEqual({ extensionId: 'garden', collection: 'reviews-2026-01' })
        expect(personalRecordsFromFileName('records.graph-view.beds.v2.json')).toEqual({ extensionId: 'graph-view', collection: 'beds.v2' })
        expect(personalRecordsFromFileName('pdf-abc.json')).toBeNull()
    })

    it('reads a file, and writes the whole collection back once a change settles', async () => {
        vi.useFakeTimers()
        try {
            const folder = memoryFolder({ 'records.garden.beds.json': personalRecordsFileText({ a: 1 }) })
            const records = extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden')
            const beds = await records.open('beds')
            expect(beds.get('a')).toBe(1)
            // Reading the file is not a change: nothing is written back.
            await vi.advanceTimersByTimeAsync(400)
            expect(folder.writes).toEqual([])
            beds.set('b', { two: 2 })
            beds.set('c', 3)
            await vi.advanceTimersByTimeAsync(400)
            expect(folder.writes).toEqual(['records.garden.beds.json'])
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1, b: { two: 2 }, c: 3 })
            expect(await records.names()).toEqual(['beds'])
        } finally {
            vi.useRealTimers()
        }
    })

    it('starts writing a change still waiting when it hears the page is hidden or leaving, without waiting out the delay', async () => {
        vi.useFakeTimers()
        try {
            const folder = memoryFolder()
            let leaving: () => void = () => {}
            const stop = vi.fn()
            const records = extensionPersonalRecords(
                folderPersonalRecords({
                    adapter: folder,
                    graphId: GRAPH,
                    pageLeaving: (listener) => {
                        leaving = listener
                        return stop
                    },
                }),
                'garden',
            )
            const beds = await records.open('beds')
            beds.set('a', 1)
            leaving()
            // Well inside the write delay: the page going did not wait for it.
            await vi.advanceTimersByTimeAsync(10)
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1 })
            beds.close()
            expect(stop).toHaveBeenCalledOnce()
        } finally {
            vi.useRealTimers()
        }
    })

    it('opens one copy of a collection however often it is opened', async () => {
        const folder = memoryFolder()
        const records = extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden')
        const one = await records.open('beds')
        const two = await records.open('beds')
        one.set('a', 1)
        expect(two.get('a')).toBe(1)
        one.close()
        two.set('b', 2)
        await two.flush()
        expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1, b: 2 })
    })

    it('keeps what another tab wrote to the same file, and brings it into this tab as a remote change', async () => {
        const folder = memoryFolder()
        const first = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
        const second = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
        first.set('card-1:writer-a', { due: 1 })
        await first.flush()
        const heard: { keys: string[]; remote: boolean }[] = []
        second.subscribe((change) => heard.push({ keys: [...change.keys], remote: change.remote }))
        second.set('card-2:writer-b', { due: 2 })
        await second.flush()
        expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ 'card-1:writer-a': { due: 1 }, 'card-2:writer-b': { due: 2 } })
        expect(second.get('card-1:writer-a')).toEqual({ due: 1 })
        expect(heard.at(-1)).toEqual({ keys: ['card-1:writer-a'], remote: true })
        // A removal in one tab is a removal in the file, and in the other tab when it next writes.
        first.remove('card-1:writer-a')
        await first.flush()
        second.set('card-3:writer-b', { due: 3 })
        await second.flush()
        expect(Object.keys(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).sort()).toEqual(['card-2:writer-b', 'card-3:writer-b'])
        expect(second.get('card-1:writer-a')).toBeUndefined()
    })

    it('asks for the lock again when the browser could not run the callback it granted it to', async () => {
        const folder = memoryFolder()
        let refusals = 1
        const request = vi.fn(async (_name: string, callback: () => Promise<void>) => {
            if (refusals-- > 0) throw new DOMException('The provided callback is no longer runnable.', 'InvalidStateError')
            return callback()
        })
        vi.stubGlobal('navigator', { locks: { request } })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            const beds = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
            beds.set('a', 1)
            await beds.flush()
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1 })
            expect(request).toHaveBeenCalledTimes(2)
            expect(warn).toHaveBeenCalledOnce()
            // The records can still be written after it.
            beds.set('b', 2)
            await beds.flush()
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1, b: 2 })
        } finally {
            vi.unstubAllGlobals()
            warn.mockRestore()
        }
    })

    it("starts the write on the page's own events: hidden, or leaving, and stops listening once closed", async () => {
        // A write started as a tab closes may not finish: the browser promises nothing after
        // `pagehide`. So this holds only that the write starts at once, and is done where the page lives on.
        vi.useFakeTimers()
        const browser = memoryPage()
        vi.stubGlobal('document', browser.page)
        vi.stubGlobal('addEventListener', browser.window.addEventListener)
        vi.stubGlobal('removeEventListener', browser.window.removeEventListener)
        vi.stubGlobal('BroadcastChannel', memoryBroadcastChannel().Channel)
        try {
            const folder = memoryFolder()
            const beds = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
            beds.set('a', 1)
            browser.show('hidden')
            await vi.advanceTimersByTimeAsync(10)
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1 })
            browser.show('visible')
            beds.set('b', 2)
            browser.pagehide()
            await vi.advanceTimersByTimeAsync(10)
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1, b: 2 })
            // Nothing waiting: the page going writes nothing.
            browser.show('hidden')
            await vi.advanceTimersByTimeAsync(10)
            expect(folder.writes).toHaveLength(2)
            expect(browser.listening()).toBeGreaterThan(0)
            beds.close()
            expect(browser.listening()).toBe(0)
        } finally {
            vi.unstubAllGlobals()
            vi.useRealTimers()
        }
    })

    it('reads the file again when the page comes back into sight, and tells of a change only when there is one', async () => {
        const browser = memoryPage()
        vi.stubGlobal('document', browser.page)
        vi.stubGlobal('addEventListener', browser.window.addEventListener)
        vi.stubGlobal('removeEventListener', browser.window.removeEventListener)
        vi.stubGlobal('BroadcastChannel', memoryBroadcastChannel().Channel)
        try {
            const folder = memoryFolder({ 'records.garden.beds.json': personalRecordsFileText({ a: 1, b: 2 }) })
            const beds = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
            const heard = vi.fn()
            beds.subscribe(heard)
            // Another device, or another app, writes the folder while the page is out of sight.
            browser.show('hidden')
            folder.held.set('records.garden.beds.json', personalRecordsFileText({ a: 1, c: 3 }))
            browser.show('visible')
            await beds.flush()
            expect(beds.keys().sort()).toEqual(['a', 'c'])
            expect(heard).toHaveBeenCalledTimes(1)
            expect(heard.mock.calls[0][0]).toEqual({ keys: expect.arrayContaining(['b', 'c']), remote: true })
            // The same file read again is no change, and reading never writes.
            browser.show('hidden')
            browser.show('visible')
            await beds.flush()
            expect(heard).toHaveBeenCalledTimes(1)
            expect(folder.writes).toEqual([])
            beds.close()
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('a tab hears what another tab wrote without writing anything itself, and its next write keeps the record', async () => {
        const folder = memoryFolder({ 'records.garden.beds.json': personalRecordsFileText({ 'card-1': { due: 1 } }) })
        const tabs = memoryTabs()
        const first = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH, tabs }), 'garden').open('beds')
        const second = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH, tabs }), 'garden').open('beds')
        const heard: { keys: string[]; remote: boolean }[] = []
        first.subscribe((change) => heard.push({ keys: [...change.keys].sort(), remote: change.remote }))
        // The second tab answers a card, and adds one.
        second.set('card-1', { due: 9 })
        second.set('card-2', { due: 2 })
        await second.flush()
        await first.flush()
        expect(heard).toEqual([{ keys: ['card-1', 'card-2'], remote: true }])
        expect(first.get('card-1')).toEqual({ due: 9 })
        // The first tab wrote nothing to hear of it.
        expect(folder.writes).toHaveLength(1)
        // Its own write is laid over what the second tab wrote, and the second tab hears of it in turn.
        first.set('card-3', { due: 3 })
        await first.flush()
        await second.flush()
        expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ 'card-1': { due: 9 }, 'card-2': { due: 2 }, 'card-3': { due: 3 } })
        expect(second.get('card-3')).toEqual({ due: 3 })
        // A tab of another graph, with a file of the same name, hears nothing.
        const elsewhere = vi.fn()
        tabs('etherpk-personal-records:kitchen-graph:records.garden.beds.json', elsewhere)
        second.set('card-4', { due: 4 })
        await second.flush()
        expect(elsewhere).not.toHaveBeenCalled()
        // A closed collection no longer listens.
        first.close()
        second.set('card-5', { due: 5 })
        await second.flush()
        expect(first.keys()).not.toContain('card-5')
    })

    it("tells the browser's other tabs over a BroadcastChannel named for the graph and the file", async () => {
        const browser = memoryPage()
        const channels = memoryBroadcastChannel()
        vi.stubGlobal('document', browser.page)
        vi.stubGlobal('addEventListener', browser.window.addEventListener)
        vi.stubGlobal('removeEventListener', browser.window.removeEventListener)
        vi.stubGlobal('BroadcastChannel', channels.Channel)
        try {
            const folder = memoryFolder()
            const first = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
            const second = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
            expect([...channels.open].map((channel) => channel.name)).toEqual(Array(2).fill('etherpk-personal-records:garden-graph:records.garden.beds.json'))
            second.set('a', 1)
            await second.flush()
            await first.flush()
            expect(first.get('a')).toBe(1)
            // A collection closed with a change still waiting writes it, and tells the other tab, before it lets the channel go.
            first.set('b', 2)
            first.close()
            await vi.waitFor(() => expect(second.get('b')).toBe(2))
            second.close()
            await vi.waitFor(() => expect(channels.open.size).toBe(0))
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('two tabs that write at the same moment both keep their records, each read and write holding the lock in turn', async () => {
        const folder = memoryFolder()
        // A folder as slow as a real one: every read and write gives way to whatever else is waiting.
        const slow = {
            ...folder,
            async read(dir: string, name: string) {
                await new Promise((resolve) => setTimeout(resolve, 1))
                return folder.read(dir, name)
            },
            async write(dir: string, name: string, text: string) {
                await new Promise((resolve) => setTimeout(resolve, 1))
                return folder.write(dir, name, text)
            },
        }
        vi.stubGlobal('navigator', { locks: memoryLocks() })
        try {
            const tabs = memoryTabs()
            const first = await extensionPersonalRecords(folderPersonalRecords({ adapter: slow, graphId: GRAPH, tabs }), 'garden').open('beds')
            const second = await extensionPersonalRecords(folderPersonalRecords({ adapter: slow, graphId: GRAPH, tabs }), 'garden').open('beds')
            first.set('card-1:writer-a', { due: 1 })
            second.set('card-2:writer-b', { due: 2 })
            await Promise.all([first.flush(), second.flush()])
            await Promise.all([first.flush(), second.flush()])
            const both = { 'card-1:writer-a': { due: 1 }, 'card-2:writer-b': { due: 2 } }
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual(both)
            expect(Object.fromEntries(first.keys().map((key) => [key, first.get(key)]))).toEqual(both)
            expect(Object.fromEntries(second.keys().map((key) => [key, second.get(key)]))).toEqual(both)
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('keeps a change whose write failed, says why, and saves it at the next flush', async () => {
        const folder = memoryFolder()
        let failing = true
        const flaky = {
            ...folder,
            async write(dir: string, name: string, text: string) {
                if (failing) throw new Error('The folder is not writable')
                return folder.write(dir, name, text)
            },
        }
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const records = extensionPersonalRecords(folderPersonalRecords({ adapter: flaky, graphId: GRAPH }), 'garden')
            const beds = await records.open('beds')
            beds.set('a', 1)
            await beds.flush()
            expect(folder.held.has('records.garden.beds.json')).toBe(false)
            // While the records are not being saved, a write says so rather than adding to them.
            expect(() => beds.set('b', 2)).toThrow('Your records could not be saved to etherpk/records.garden.beds.json (The folder is not writable).')
            expect(beds.get('a')).toBe(1)
            failing = false
            await beds.flush()
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1 })
            // Saved, so the records can be written again.
            beds.set('b', 2)
            await beds.flush()
            expect(readPersonalRecordsFile(folder.held.get('records.garden.beds.json')!)).toEqual({ a: 1, b: 2 })
        } finally {
            error.mockRestore()
        }
    })

    it('says that the collections could not be listed, never that there are none', async () => {
        const folder = memoryFolder({ 'records.garden.beds.json': personalRecordsFileText({ a: 1 }) })
        const unlisted = {
            ...folder,
            async list(): Promise<never> {
                throw new Error('The folder cannot be read')
            },
        }
        const records = extensionPersonalRecords(folderPersonalRecords({ adapter: unlisted, graphId: GRAPH }), 'garden')
        await expect(records.names()).rejects.toThrow('The folder cannot be read')
    })

    it('never writes over a file it could not read, and says so', async () => {
        const folder = memoryFolder({ 'records.garden.beds.json': '{ not json' })
        const beds = await extensionPersonalRecords(folderPersonalRecords({ adapter: folder, graphId: GRAPH }), 'garden').open('beds')
        expect(() => beds.set('a', 1)).toThrow(/could not be read/)
        await beds.flush()
        expect(folder.held.get('records.garden.beds.json')).toBe('{ not json')
    })
})
