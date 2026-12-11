import { beforeEach, describe, expect, it, vi } from 'vitest'

// The unit tests run without Svelte's compiler, so the rune is the plain value it holds.
vi.hoisted(() => {
    const state = <T>(value: T) => value
    Object.assign(globalThis, { $state: Object.assign(state, { raw: state }) })
})
vi.mock('$app/navigation', () => ({ goto: vi.fn() }))

import type { NativeBridge, UpdateStatus } from '@appsoftwareltd/etherpk-native-bridge'

import { getNotices, resetNotices } from '../activity/notices'
import { AppUpdates, SAVE_FIRST_NOTICE } from './updates.svelte.js'

beforeEach(() => resetNotices())

/** A shell that answers `updates.status` with [status] and records every other call. */
function shell(status: UpdateStatus) {
    const calls: string[] = []
    const bridge = {
        on: () => () => {},
        call: async (method: string) => {
            if (method === 'updates.status') return status
            calls.push(method)
            return status
        },
    } as unknown as NativeBridge
    return { bridge, calls }
}

async function following(updates: AppUpdates, bridge: NativeBridge): Promise<void> {
    updates.follow(bridge)
    await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('installing a fetched update', () => {
    it('on Android, settles the saves first, and installs once nothing would be lost', async () => {
        const { bridge, calls } = shell({ state: 'ready', version: '1.16.0' })
        const settled: string[] = []
        const updates = new AppUpdates({ settle: async () => { settled.push('settle'); return [] }, settlesFirst: () => true })
        await following(updates, bridge)
        await updates.run('install')
        expect(settled).toEqual(['settle'])
        expect(calls).toEqual(['updates.install'])
    })

    it('on Android, waits while a save is unfinished', async () => {
        const { bridge, calls } = shell({ state: 'ready', version: '1.16.0' })
        const updates = new AppUpdates({ settle: async () => ['EtherPK is still saving your latest edits.'], settlesFirst: () => true })
        await following(updates, bridge)
        await updates.run('install')
        expect(calls).toEqual([])
        expect(updates.status.state).toBe('ready')
        expect(getNotices().find((notice) => notice.id === SAVE_FIRST_NOTICE)?.text).toBe(
            'EtherPK is still saving your latest edits. Select Restart and update again once it has finished.',
        )
    })

    it('fetching never waits for saves, and the desktop shell asks the page itself', async () => {
        for (const [status, settlesFirst] of [[{ state: 'available', version: '1.16.0', install: true, required: false, page: 'https://downloads.example/' }, true], [{ state: 'ready', version: '1.16.0' }, false]] as const) {
            const { bridge, calls } = shell(status)
            const updates = new AppUpdates({ settle: async () => ['EtherPK is still saving your latest edits.'], settlesFirst: () => settlesFirst })
            await following(updates, bridge)
            await updates.run('install')
            expect(calls).toEqual(['updates.install'])
        }
    })
})
