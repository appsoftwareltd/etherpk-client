/**
 * Stopping a [[Local Mirror]] in the right order, within a tab and across the tabs of a browser.
 *
 * Stop mirroring waits for the mirror's pass under way before it takes the marker out of the folder
 * (`LocalMirror.unmark`, ADR 0231), then forgets the folder and releases the tab's mirror lock. A
 * mirror started in that wait would share the lock and the folder record with the one stopping,
 * and the stop's last steps would then release the new mirror's lock, delete its record and, for
 * the same folder, its marker. The gate makes a start wait for the stop under way instead.
 *
 * Only one tab of a browser mirrors a graph, the one holding its Web Lock; another tab's Mirror tab
 * says so and still offers Stop mirroring. That tab cannot stop a mirror it does not run, and
 * taking the marker out under a running mirror only has the mirror write it back. So it signals the
 * tab that holds the mirror, which stops and unmarks the folder as its own Stop mirroring would.
 */

import { MIRROR_MARKER_PATH } from './mirror-marker'

/** Serialises Stop mirroring against a later start, within one tab. */
export interface MirrorStopGate {
    /** Run a stop. A start waits until it has settled, whether it succeeds or not. */
    stop(work: () => Promise<void>): Promise<void>
    /** Resolves once no stop is under way. */
    settled(): Promise<void>
}

export function createMirrorStopGate(): MirrorStopGate {
    let pending: Promise<void> = Promise.resolve()
    return {
        stop(work) {
            const run = pending.then(work)
            // The chain carries on after a failed stop: a start must never wait on it forever.
            pending = run.catch(() => {})
            return run
        },
        async settled() {
            // A stop begun while this waited extends the chain, so wait until it no longer moves.
            let seen: Promise<void>
            do {
                seen = pending
                await seen
            } while (seen !== pending)
        },
    }
}

/** The channel the tabs of this origin pass mirror stops on. */
const CHANNEL = 'etherpk-mirror-stop'

interface StopMessage {
    stopMirror: string
}

function isStopMessage(data: unknown): data is StopMessage {
    return typeof data === 'object' && data !== null && typeof (data as StopMessage).stopMirror === 'string'
}

/**
 * Ask the tab that runs `graphId`'s mirror to stop it and unmark its folder. Nothing is sent where
 * the browser has no BroadcastChannel; such a browser has no Web Locks either, so no tab there is
 * told that another holds the mirror.
 */
export function signalMirrorStop(graphId: string): void {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(CHANNEL)
    channel.postMessage({ stopMirror: graphId } satisfies StopMessage)
    channel.close()
}

/** Call `onStop` when another tab asks for `graphId`'s mirror to stop. Returns the way to stop listening. */
export function listenForMirrorStop(graphId: string, onStop: () => void): () => void {
    if (typeof BroadcastChannel === 'undefined') return () => {}
    const channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = (event: MessageEvent) => {
        if (isStopMessage(event.data) && event.data.stopMirror === graphId) onStop()
    }
    return () => channel.close()
}

/**
 * Who stopped the mirror: this tab's own Stop mirroring, another tab that asked this one, or this
 * tab asking the tab that runs the mirror (which reports the marker in its own notice).
 */
export type MirrorStopper = 'this tab' | 'another tab' | 'signal sent'

/** The notice Stop mirroring shows, by who stopped the mirror and whether the marker is gone. */
export function mirrorStoppedNotice(stop: { by: MirrorStopper; unmarked: boolean }): string {
    if (stop.by === 'signal sent') {
        return 'Stopped mirroring. The tab that was writing to the folder stops too, and the folder keeps its files.'
    }
    const stopped = stop.by === 'another tab' ? 'Another tab stopped mirroring this graph.' : 'Stopped mirroring.'
    return stop.unmarked
        ? `${stopped} The folder keeps its files and now opens as a folder graph.`
        : `${stopped} The folder keeps its files. EtherPK could not remove ${MIRROR_MARKER_PATH} from the folder, so delete that file to open the folder as a folder graph.`
}
