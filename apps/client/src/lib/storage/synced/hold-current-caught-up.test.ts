/**
 * `holdCurrent` with `requireCaughtUp`: a write that can wait (a held Quick Note, ADR 0230) is
 * refused, rather than made into this device's copy, when the document cannot be brought up to date
 * with the relay. Without the option the write goes ahead on the copy this device has.
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'
import { DocumentNotCaughtUpError } from '#lib/document/types.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { device, eventually } from './sync-device-fixture'

async function entryOnTwoDevices() {
    const relay = createLoopbackRelay()
    const keyring = createGraphKeyring(`hold-current-${Math.random().toString(36).slice(2)}`)
    const a = await device(relay, keyring)
    await a.store.createJournal('2026-12-10', '- water the beans\n')
    await a.graph.flushAll()
    const b = await device(relay, keyring)
    await eventually(() => expect(b.store.documentIdOf('2026-12-10')).toBeDefined())
    return { a, b }
}

describe('holdCurrent with requireCaughtUp', () => {
    it('holds a document the relay brought up to date', async () => {
        const { b } = await entryOnTwoDevices()
        const release = await b.store.holdCurrent('2026-12-10', { requireCaughtUp: true })
        expect(b.store.open('2026-12-10').getText()).toBe('- water the beans\n')
        release()
    })

    it('refuses while the relay cannot be reached, where a plain hold goes on with the copy it has', async () => {
        const { b } = await entryOnTwoDevices()
        b.net.goOffline()
        await eventually(() => expect(b.graph.isConnected()).toBe(false))
        await expect(b.store.holdCurrent('2026-12-10', { requireCaughtUp: true })).rejects.toBeInstanceOf(DocumentNotCaughtUpError)
        const release = await b.store.holdCurrent('2026-12-10')
        release()
    })
})
