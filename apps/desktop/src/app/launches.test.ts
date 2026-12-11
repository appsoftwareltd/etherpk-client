import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Launch } from '@appsoftwareltd/etherpk-native-bridge'
import type { Started } from '../launch/arguments.ts'
import { GROUP_MS, Launches } from './launches.ts'

const RUNS = Number(process.env.DESKTOP_PROPERTY_RUNS ?? 500)

/** A launch that says which start it came from, so where it went can be checked. */
const named = (one: Started): Launch => (one.kind === 'link' ? { kind: 'link', url: one.url } : { kind: 'link', url: `path:${one.path}` })
const path = (name: string): Started => ({ kind: 'path', path: `/notes/${name}` })
const link = (name: string): Started => ({ kind: 'link', url: `etherpk:/${name}` })

function world() {
    let clock = 0
    let nextId = 1
    const open: number[] = []
    const told: number[] = []
    const logged: string[] = []
    const missing: string[] = []
    const launches = new Launches({
        resolve: async (one) => {
            if (one.kind === 'path' && one.path.endsWith('gone')) throw new Error('ENOENT')
            return named(one)
        },
        waiting: (window) => { told.push(window) },
        openWindow: () => {
            const id = nextId++
            open.push(id)
            return id
        },
        currentWindow: () => open.at(-1) ?? null,
        notFound: (name) => { missing.push(name) },
        log: (message) => { logged.push(message) },
        now: () => clock,
    })
    return {
        launches, open, told, logged, missing,
        tick: (ms: number) => { clock += ms },
        /** The first window, as the app opens it once it has started. */
        start: () => {
            const id = nextId++
            open.push(id)
            launches.firstWindow(id)
            return id
        },
        settled: () => new Promise((resolve) => setTimeout(resolve, 0)),
    }
}

const urls = (taken: Launch[]) => taken.map((one) => (one.kind === 'link' ? one.url : one.kind))

describe('launches by window', () => {
    it('what the app started with goes to its first window, before and after it opens', async () => {
        const app = world()
        await app.launches.forFirstWindow([path('a.md')])
        const pending = app.launches.forFirstWindow([path('b.md')])
        const first = app.start()
        await pending
        expect(urls(app.launches.take(first))).toEqual(['path:/notes/a.md', 'path:/notes/b.md'])
        expect(app.launches.take(first)).toEqual([])
    })

    it('a file opened while the app runs gets a new window, and files opened together share it', async () => {
        const app = world()
        const first = app.start()
        const one = app.launches.handedOver([path('a.md')])
        app.tick(GROUP_MS - 1)
        const two = app.launches.handedOver([path('b.md')])
        await app.settled()
        expect(one).toEqual({ window: 2, opened: true })
        expect(two).toEqual({ window: 2, opened: false })
        expect(urls(app.launches.take(2))).toEqual(['path:/notes/a.md', 'path:/notes/b.md'])
        expect(app.launches.take(first)).toEqual([])
        app.tick(GROUP_MS)
        expect(app.launches.handedOver([path('c.md')])).toEqual({ window: 3, opened: true })
    })

    it('a link goes to the window in use, and a start with nothing brings it to the front', async () => {
        const app = world()
        const first = app.start()
        expect(app.launches.handedOver([link('Garden')])).toEqual({ window: first, opened: false })
        expect(app.launches.handedOver([])).toBe(null)
        await app.settled()
        expect(urls(app.launches.take(first))).toEqual(['etherpk:/Garden'])
    })

    it('a drop goes to the window it was dropped on', async () => {
        const app = world()
        app.start()
        app.launches.handedOver([path('a.md')])
        await app.launches.dropped([path('b.md')], 1)
        expect(urls(app.launches.take(1))).toEqual(['path:/notes/b.md'])
    })

    it('a path that is not there is said, and a window that closed before it took is logged', async () => {
        const app = world()
        app.start()
        app.launches.handedOver([path('gone')])
        await app.settled()
        expect(app.missing).toEqual(['gone'])
        app.launches.handedOver([path('later.md')])
        app.launches.closed(2)
        await app.settled()
        expect(app.logged).toContain('A launch came for a window that has closed.')
    })

    it('property: every launch reaches one window, once, in the order it came', async () => {
        type Op =
            | { op: 'hand'; names: string[]; links: boolean; wait: number }
            | { op: 'drop'; names: string[] }
            | { op: 'take' | 'close'; pick: number }
            | { op: 'settle' }
        const op: fc.Arbitrary<Op> = fc.oneof(
            fc.record({ op: fc.constant('hand' as const), names: fc.array(fc.constantFrom('a', 'b', 'c', 'gone'), { maxLength: 3 }), links: fc.boolean(), wait: fc.nat(GROUP_MS * 2) }),
            fc.record({ op: fc.constant('drop' as const), names: fc.array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: 2 }) }),
            fc.record({ op: fc.constantFrom('take' as const, 'close' as const), pick: fc.nat(5) }),
            fc.constant({ op: 'settle' as const }),
        )
        await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('a', 'b'), { maxLength: 2 }), fc.array(op, { maxLength: 25 }), async (startedWith, ops) => {
            const app = world()
            let serial = 0
            /** Each start made unique, with the window it must reach. */
            const expected = new Map<string, number | 'first'>()
            const sent: string[] = []
            const unique = (name: string, kind: 'path' | 'link'): Started => {
                const id = `${name}-${serial++}`
                return kind === 'link' ? link(id) : path(name === 'gone' ? `${id}-gone` : id)
            }
            const urlOf = (one: Started) => (one.kind === 'link' ? one.url : `path:${one.path}`)
            const first = startedWith.map((name) => unique(name, 'path'))
            for (const one of first) {
                expected.set(urlOf(one), 'first')
                sent.push(urlOf(one))
            }
            await app.launches.forFirstWindow(first)
            const firstWindow = app.start()
            const closed = new Set<number>()
            const taken = new Map<number, string[]>()
            const takeAll = (window: number) => taken.set(window, [...(taken.get(window) ?? []), ...urls(app.launches.take(window))])
            for (const step of ops) {
                if (step.op === 'hand') {
                    app.tick(step.wait)
                    const started = step.names.map((name) => unique(name, step.links ? 'link' : 'path'))
                    const went = app.launches.handedOver(started)
                    if (started.length === 0) expect(went).toBe(null)
                    for (const one of started) {
                        expected.set(urlOf(one), went!.window)
                        sent.push(urlOf(one))
                    }
                } else if (step.op === 'drop') {
                    const live = app.open.filter((id) => !closed.has(id))
                    if (live.length === 0) continue
                    const window = live[0]
                    const started = step.names.map((name) => unique(name, 'path'))
                    for (const one of started) {
                        expected.set(urlOf(one), window)
                        sent.push(urlOf(one))
                    }
                    void app.launches.dropped(started, window)
                } else if (step.op === 'settle') {
                    await app.settled()
                } else {
                    const live = app.open.filter((id) => !closed.has(id))
                    if (live.length === 0) continue
                    const window = live[step.pick % live.length]
                    if (step.op === 'take') takeAll(window)
                    else {
                        takeAll(window)
                        // What arrives later for a closed window is lost: it is no longer expected anywhere.
                        app.launches.closed(window)
                        closed.add(window)
                        // A closed window is gone for good: the world never offers it again.
                        app.open.splice(app.open.indexOf(window), 1)
                    }
                }
            }
            await app.settled()
            for (const window of new Set([firstWindow, ...app.open])) if (!closed.has(window)) takeAll(window)
            const everyTaken = [...taken.values()].flat()
            // Once each, at most.
            expect(new Set(everyTaken).size).toBe(everyTaken.length)
            for (const [window, got] of taken) {
                for (const url of got) {
                    const want = expected.get(url)
                    expect(want === 'first' ? firstWindow : want).toBe(window)
                }
                // In the order they were sent.
                expect(got).toEqual(sent.filter((url) => got.includes(url)))
            }
            // Everything sent that was there and whose window stayed open was taken.
            for (const url of sent) {
                const want = expected.get(url)!
                const window = want === 'first' ? firstWindow : want
                if (url.endsWith('-gone') || closed.has(window)) continue
                expect(everyTaken).toContain(url)
            }
        }), { seed: 20261211, numRuns: RUNS })
    })
})
