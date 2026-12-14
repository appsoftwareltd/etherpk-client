import { describe, expect, it, vi } from 'vitest'

import { mapFoldsKey, mapViewKey } from '#lib/document/mind-map/map-device-memory.js'
import type { GraphRecord } from '#lib/storage/index.js'

import { forgetGraphOnDevice, forgetMirrorOnDevice, graphDeviceMemoryKeys, type ForgetGraphDeps } from './graph-device-memory'

function memoryStorage(entries: Record<string, string>): Storage {
    const values = new Map(Object.entries(entries))
    return {
        get length() {
            return values.size
        },
        key: (index: number) => [...values.keys()][index] ?? null,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        removeItem: (key: string) => void values.delete(key),
        clear: () => values.clear(),
    }
}

const synced: GraphRecord = {
    id: 'g1',
    name: 'Team notes',
    backend: 'server',
    createdAt: 1,
    handle: { rootDocId: 'root-g1' },
    serverScope: { serverOrigin: 'https://sync.example.com', principalId: 'p1' },
    membershipActive: true,
}

function deps(storage: Storage, lastGraph: string | null = null): ForgetGraphDeps & { calls: string[] } {
    const calls: string[] = []
    let last = lastGraph
    return {
        calls,
        storage,
        deleteGraphCache: vi.fn(async (id: string) => void calls.push(`cache ${id}`)),
        deleteAssetCopies: vi.fn(async (id: string) => void calls.push(`assets ${id}`)),
        deleteExtensionRecords: vi.fn(async (id: string) => void calls.push(`extension records ${id}`)),
        discardIndex: vi.fn((id: string) => void calls.push(`index ${id}`)),
        forgetMirrorFolder: vi.fn(async (id: string) => void calls.push(`mirror ${id}`)),
        removeRecord: vi.fn(async (id: string) => void calls.push(`record ${id}`)),
        lastGraphId: () => last,
        clearLastGraphId: () => {
            last = null
            calls.push('last graph')
        },
    }
}

describe('forgetGraphOnDevice', () => {
    // Recents and the layout carry document titles, so a removed graph leaves none behind.
    it('removes a synced graph\'s copy, its asset copies, extension records, index, mirror link, record and everything remembered about it', async () => {
        const remembered = Object.fromEntries(graphDeviceMemoryKeys('g1').map((key) => [key, 'x']))
        const storage = memoryStorage({ ...remembered, 'etherpk-recents:other': 'kept' })
        const forget = deps(storage, 'g1')

        await forgetGraphOnDevice(synced, forget)

        expect(forget.calls).toEqual(['cache g1', 'assets g1', 'mirror g1', 'extension records g1', 'index g1', 'record g1', 'last graph'])
        for (const key of graphDeviceMemoryKeys('g1')) expect(storage.getItem(key)).toBeNull()
        expect(storage.getItem('etherpk-recents:other')).toBe('kept')
    })

    it('removes where each of the graph\'s Mind Maps was left and their folds, and leaves another graph\'s', async () => {
        const own = [mapViewKey('g1', 'Garden')!, mapFoldsKey('g1', 'Garden')!, mapViewKey('g1', 'Kitchen')!]
        const others = [mapViewKey('g10', 'Garden')!, mapFoldsKey('other', 'Garden')!]
        const storage = memoryStorage(Object.fromEntries([...own, ...others].map((key) => [key, 'x'])))

        await forgetGraphOnDevice(synced, deps(storage, 'g1'))

        for (const key of own) expect(storage.getItem(key)).toBeNull()
        for (const key of others) expect(storage.getItem(key)).toBe('x')
    })

    it('leaves a folder graph\'s files alone and forgets only what the browser holds', async () => {
        const folder: GraphRecord = { id: 'f1', name: 'Local', backend: 'filesystem', createdAt: 1, handle: {} }
        const storage = memoryStorage({ 'etherpk-layout:f1': 'x' })
        const forget = deps(storage, 'someone-else')

        await forgetGraphOnDevice(folder, forget)

        // An extension's records for the graph, an Agent Chat's chats among them (ADR 0147), are the browser's.
        expect(forget.calls).toEqual(['extension records f1', 'index f1', 'record f1'])
        expect(storage.getItem('etherpk-layout:f1')).toBeNull()
    })

    it('names every per-graph key the workspace writes', () => {
        expect(graphDeviceMemoryKeys('g1')).toEqual([
            'etherpk-recents:g1',
            'etherpk-layout:g1',
            'etherpk-positions:g1',
            'etherpk-backlinks:g1',
            'etherpk-task-filter:g1',
            'etherpk-settings-tab:g1',
            'etherpk-last-publication:g1',
            // Whether the mirror and the export exclude protected documents (ADR 0216).
            'etherpk-copy-exclusions:g1',
            'etherpk:spelling-languages:g1',
            'etherpk:protection:g1',
            'etherpk-folder-path:g1',
            'etherpk-folder-path-skipped:g1',
            // Picture references with the size each was drawn at (image-footprints.ts).
            'etherpk:image-footprints:g1',
            // The bullets folded in each document, by line and fingerprint (fold-memory.ts).
            'etherpk:folds:g1',
            // The apps Run was pressed for, and an app that was starting when the page stopped (app-run-memory.ts).
            'etherpk-app-approved:g1',
            'etherpk-app-starting:g1',
        ])
    })
})

describe('forgetMirrorOnDevice', () => {
    // Removing the graph ends its mirror as Stop mirroring does, so the folder loses its marker
    // and opens as a folder graph on any device (ADR 0231).
    function io(options: { held?: boolean; unmark?: () => Promise<void> } = {}) {
        const calls: string[] = []
        const handle = { name: 'Garden Mirror' }
        return {
            calls,
            handle,
            read: vi.fn(async () => (options.held === false ? undefined : { handle })),
            unmark: vi.fn(async (folder: unknown) => {
                calls.push(`unmark ${(folder as { name: string }).name}`)
                await options.unmark?.()
            }),
            forget: vi.fn(async (id: string) => void calls.push(`forget ${id}`)),
            release: vi.fn(async (folder: unknown) => void calls.push(`release ${(folder as { name: string } | undefined)?.name}`)),
            log: vi.fn(),
        }
    }

    it('takes the marker out of the mirror folder, then forgets and releases the folder', async () => {
        const deps = io()
        await forgetMirrorOnDevice('g1', deps)
        expect(deps.calls).toEqual(['unmark Garden Mirror', 'forget g1', 'release Garden Mirror'])
    })

    it('still forgets the folder when the marker cannot be removed, and logs why', async () => {
        const denied = new DOMException('no permission', 'NotAllowedError')
        const deps = io({ unmark: async () => Promise.reject(denied) })
        await forgetMirrorOnDevice('g1', deps)
        expect(deps.calls).toEqual(['unmark Garden Mirror', 'forget g1', 'release Garden Mirror'])
        expect(deps.log).toHaveBeenCalledWith(expect.stringContaining('mirror.json'), denied)
    })

    it('has nothing to unmark for a graph with no mirror folder', async () => {
        const deps = io({ held: false })
        await forgetMirrorOnDevice('g1', deps)
        expect(deps.calls).toEqual(['forget g1', 'release undefined'])
    })
})
