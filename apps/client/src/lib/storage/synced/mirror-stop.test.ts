import { afterEach, describe, expect, it } from 'vitest'

import { createMirrorStopGate, listenForMirrorStop, mirrorStoppedNotice, signalMirrorStop } from './mirror-stop'

/** A promise and the function that settles it, for holding a stop part-way. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void
    const promise = new Promise<void>((done) => (resolve = done))
    return { promise, resolve }
}

const flush = () => new Promise((done) => setTimeout(done, 0))

describe('createMirrorStopGate', () => {
    it('holds a start until the stop under way has finished, release and forget included', async () => {
        const gate = createMirrorStopGate()
        const steps: string[] = []
        const pass = deferred()
        const stopping = gate.stop(async () => {
            steps.push('stop: waiting for the pass')
            await pass.promise
            steps.push('stop: unmarked, forgot and released')
        })
        const starting = gate.settled().then(() => steps.push('start'))
        await flush()
        expect(steps).toEqual(['stop: waiting for the pass'])
        pass.resolve()
        await Promise.all([stopping, starting])
        expect(steps).toEqual(['stop: waiting for the pass', 'stop: unmarked, forgot and released', 'start'])
    })

    it('lets a start through at once when nothing is stopping', async () => {
        const gate = createMirrorStopGate()
        let started = false
        void gate.settled().then(() => (started = true))
        await flush()
        expect(started).toBe(true)
    })

    it('waits for a second stop begun while the first was still going', async () => {
        const gate = createMirrorStopGate()
        const first = deferred()
        const second = deferred()
        const steps: string[] = []
        void gate.stop(() => first.promise.then(() => void steps.push('first')))
        void gate.stop(() => second.promise.then(() => void steps.push('second')))
        const starting = gate.settled().then(() => steps.push('start'))
        first.resolve()
        await flush()
        expect(steps).toEqual(['first'])
        second.resolve()
        await starting
        expect(steps).toEqual(['first', 'second', 'start'])
    })

    it('runs a second stop only once the first has finished', async () => {
        const gate = createMirrorStopGate()
        const first = deferred()
        const steps: string[] = []
        void gate.stop(async () => {
            steps.push('first begins')
            await first.promise
            steps.push('first ends')
        })
        const second = gate.stop(async () => void steps.push('second begins'))
        await flush()
        expect(steps).toEqual(['first begins'])
        first.resolve()
        await second
        expect(steps).toEqual(['first begins', 'first ends', 'second begins'])
    })

    it('holds a waiting start for a stop begun after it started waiting', async () => {
        const gate = createMirrorStopGate()
        const first = deferred()
        const second = deferred()
        const steps: string[] = []
        void gate.stop(() => first.promise.then(() => void steps.push('first')))
        const starting = gate.settled().then(() => steps.push('start'))
        // Begun while the start waits: Stop mirroring pressed again, or by another tab.
        void gate.stop(() => second.promise.then(() => void steps.push('second')))
        first.resolve()
        await flush()
        expect(steps).toEqual(['first'])
        second.resolve()
        await starting
        expect(steps).toEqual(['first', 'second', 'start'])
    })

    it('lets a start through after a stop that failed', async () => {
        const gate = createMirrorStopGate()
        await expect(gate.stop(async () => Promise.reject(new Error('folder gone')))).rejects.toThrow('folder gone')
        await expect(gate.settled()).resolves.toBeUndefined()
    })
})

describe('signalMirrorStop', () => {
    const stops: (() => void)[] = []
    afterEach(() => {
        for (const stop of stops.splice(0)) stop()
    })

    it('reaches the tab that holds that graph’s mirror, and no other graph’s', async () => {
        const heard: string[] = []
        stops.push(listenForMirrorStop('g-garden', () => heard.push('garden')))
        stops.push(listenForMirrorStop('g-kitchen', () => heard.push('kitchen')))
        signalMirrorStop('g-garden')
        await expect.poll(() => heard).toEqual(['garden'])
        await new Promise((done) => setTimeout(done, 20))
        expect(heard).toEqual(['garden'])
    })

    it('hears nothing once the listener has stopped', async () => {
        const heard: string[] = []
        const stop = listenForMirrorStop('g-garden', () => heard.push('garden'))
        stop()
        signalMirrorStop('g-garden')
        await new Promise((done) => setTimeout(done, 20))
        expect(heard).toEqual([])
    })
})

describe('mirrorStoppedNotice', () => {
    it('says the folder opens as a folder graph once its marker is gone', () => {
        expect(mirrorStoppedNotice({ by: 'this tab', unmarked: true })).toBe(
            'Stopped mirroring. The folder keeps its files and now opens as a folder graph.',
        )
    })

    it('says which tab stopped the mirror when another tab asked', () => {
        expect(mirrorStoppedNotice({ by: 'another tab', unmarked: true })).toBe(
            'Another tab stopped mirroring this graph. The folder keeps its files and now opens as a folder graph.',
        )
    })

    it('says to delete the marker by hand when it could not be removed', () => {
        expect(mirrorStoppedNotice({ by: 'this tab', unmarked: false })).toBe(
            'Stopped mirroring. The folder keeps its files. EtherPK could not remove etherpk/mirror.json from the folder, so delete that file to open the folder as a folder graph.',
        )
    })

    it('promises nothing about the marker when the mirror runs in another tab', () => {
        expect(mirrorStoppedNotice({ by: 'signal sent', unmarked: false })).toBe(
            'Stopped mirroring. The tab that was writing to the folder stops too, and the folder keeps its files.',
        )
    })
})
