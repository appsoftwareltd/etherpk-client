/**
 * What the operating system handed to the app, waiting for a window's page to take it (ADR 0234).
 *
 * Each launch is for one window. What the app was started with goes to its first window. A file or a
 * folder opened while the app runs goes to a new window, so the graph or folder already open, and any
 * work in it, stays as it is. Starts that come close together, as several files opened at once do (a
 * file manager starts the app once for each), share one new window. A link goes to the window in use,
 * and a drop to the window it was dropped on.
 */
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Launch } from '@appsoftwareltd/etherpk-native-bridge'
import type { Started } from '../launch/arguments.ts'
import type { NativeShell } from '../port/shell.ts'

/** Starts this close together share one new window. */
export const GROUP_MS = 1_000

export interface LaunchesParts {
    /** Turn what was started with into a launch: a folder or a file granted, or a link as it is. Rejects when nothing is there. */
    resolve(one: Started): Promise<Launch>
    /** Tell a window that something waits for it. */
    waiting(window: number): void
    /** Open a new window and answer its id. */
    openWindow(): number
    /** The window in use, or null when there is none. */
    currentWindow(): number | null
    notFound(name: string): void
    log(message: string, error?: unknown): void
    now(): number
}

/** Where a launch waits: a window, or the first window, which is not open yet. */
type Target = number | 'first'

/** A path made into a launch: a folder or a file, granted to the app. */
export function resolverFor(shell: Pick<NativeShell, 'addFolder' | 'openedFiles'>): (one: Started) => Promise<Launch> {
    return async (one) => {
        if (one.kind === 'link') return { kind: 'link', url: one.url }
        if ((await stat(one.path)).isDirectory()) return { kind: 'folder', folder: await shell.addFolder(one.path) }
        return { kind: 'file', file: await shell.openedFiles.add(one.path) }
    }
}

export class Launches {
    private readonly queues = new Map<number, Launch[]>()
    /** What the app was started with, while its first window is not open. */
    private readonly held: Launch[] = []
    private first: number | null = null
    /** The new window that starts close behind it join. */
    private group: { window: number; at: number } | null = null
    private last: Promise<void> = Promise.resolve()

    constructor(private readonly parts: LaunchesParts) {}

    /** What waits for `window`, oldest first. Each launch is given once. */
    take(window: number): Launch[] {
        return this.queues.get(window)?.splice(0) ?? []
    }

    /** What the app was started with, or handed while it started: for its first window. */
    forFirstWindow(started: readonly Started[]): Promise<void> {
        return this.add(started, 'first')
    }

    /** The first window is open: what was held for it is its own. */
    firstWindow(window: number): void {
        this.first = window
        const queue = this.queueOf(window)
        queue.push(...this.held.splice(0))
        if (queue.length > 0) this.parts.waiting(window)
    }

    /**
     * Another start of the app handed over what it was started with. Answers the window that takes it,
     * and whether it is new, or null when there is nothing to take and the window in use is what the
     * person wants in front.
     */
    handedOver(started: readonly Started[]): { window: number; opened: boolean } | null {
        if (started.length === 0) return null
        const current = this.parts.currentWindow()
        if (started.every((one) => one.kind === 'link') && current !== null) {
            void this.add(started, current)
            return { window: current, opened: false }
        }
        const now = this.parts.now()
        // A window that closed has no group: `closed` ends it.
        const group = this.group !== null && now - this.group.at < GROUP_MS ? this.group : null
        const window = group?.window ?? this.parts.openWindow()
        this.queueOf(window)
        this.group = { window, at: now }
        void this.add(started, window)
        return { window, opened: group === null }
    }

    /** What the person dropped on a window, and said yes to. */
    dropped(started: readonly Started[], window: number): Promise<void> {
        return this.add(started, window)
    }

    /** A window went: what it never took goes with it. */
    closed(window: number): void {
        const left = this.queues.get(window)?.length ?? 0
        if (left > 0) this.parts.log(`A window closed before it took ${left} of what the app was opened with.`)
        this.queues.delete(window)
        if (this.group?.window === window) this.group = null
    }

    private queueOf(window: number): Launch[] {
        let queue = this.queues.get(window)
        if (!queue) {
            queue = []
            this.queues.set(window, queue)
        }
        return queue
    }

    /** In the order they came, whatever each takes. */
    private add(started: readonly Started[], target: Target): Promise<void> {
        if (typeof target === 'number') this.queueOf(target)
        for (const one of started) this.last = this.last.then(() => this.addOne(one, target))
        return this.last
    }

    private async addOne(one: Started, target: Target): Promise<void> {
        let launch: Launch
        try {
            launch = await this.parts.resolve(one)
        } catch (error) {
            this.parts.log('What the app was opened with could not be opened.', error)
            if (one.kind === 'path') this.parts.notFound(basename(one.path) || one.path)
            return
        }
        const window = target === 'first' ? this.first : target
        if (window === null) {
            this.held.push(launch)
            return
        }
        const queue = this.queues.get(window)
        // The window closed while the launch was being granted: the person closed it, so nothing is lost they did not end.
        if (!queue) return this.parts.log('A launch came for a window that has closed.')
        queue.push(launch)
        this.parts.waiting(window)
    }
}
