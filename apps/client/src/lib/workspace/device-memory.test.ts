import { describe, expect, it } from 'vitest'

import {
    copyExclusionsGraphOf,
    readAddFrontmatterKeys,
    readCopyExclusions,
    readLastPublication,
    readSettingsTab,
    writeAddFrontmatterKeys,
    writeCopyExclusions,
    writeLastPublication,
    writeSettingsTab,
} from './device-memory'

function fakeStorage(): Storage {
    const map = new Map<string, string>()
    return {
        get length() {
            return map.size
        },
        clear: () => map.clear(),
        getItem: (k) => map.get(k) ?? null,
        key: (i) => [...map.keys()][i] ?? null,
        removeItem: (k) => void map.delete(k),
        setItem: (k, v) => void map.set(k, v),
    }
}

describe('the Settings modal remembers its last tab per graph', () => {
    it('reads back what was written, per graph, and nothing for an unknown graph', () => {
        const storage = fakeStorage()
        expect(readSettingsTab('g1', storage)).toBeNull()
        writeSettingsTab('g1', 'publish', storage)
        writeSettingsTab('g2', 'mirror', storage)
        expect(readSettingsTab('g1', storage)).toBe('publish')
        expect(readSettingsTab('g2', storage)).toBe('mirror')
    })

    it('ignores a value that is not a tab, and survives a blocked store', () => {
        const storage = fakeStorage()
        storage.setItem('etherpk-settings-tab:g1', 'nonsense')
        expect(readSettingsTab('g1', storage)).toBeNull()
        const blocked = {
            getItem: () => {
                throw new Error('blocked')
            },
            setItem: () => {
                throw new Error('blocked')
            },
        } as unknown as Storage
        expect(readSettingsTab('g1', blocked)).toBeNull()
        expect(() => writeSettingsTab('g1', 'general', blocked)).not.toThrow()
    })
})

describe('the last publication published from this device, per graph', () => {
    it('reads back the id written, and forgets on blank', () => {
        const storage = fakeStorage()
        expect(readLastPublication('g1', storage)).toBeNull()
        writeLastPublication('g1', 'docs', storage)
        expect(readLastPublication('g1', storage)).toBe('docs')
        writeLastPublication('g1', '', storage)
        expect(readLastPublication('g1', storage)).toBeNull()
    })
})

describe('the keys last chosen in the Add frontmatter dialog, per graph', () => {
    it('defaults to the keys most documents use, and reads back the last choice', () => {
        const storage = fakeStorage()
        expect(readAddFrontmatterKeys('g1', storage)).toEqual(['title', 'aliases', 'public', 'publications'])
        writeAddFrontmatterKeys('g1', ['slug', 'date'], storage)
        expect(readAddFrontmatterKeys('g1', storage)).toEqual(['slug', 'date'])
        expect(readAddFrontmatterKeys('g2', storage)).toEqual(['title', 'aliases', 'public', 'publications'])
    })

    it('keeps only keys the dialog knows', () => {
        const storage = fakeStorage()
        storage.setItem('etherpk-add-frontmatter-keys:g1', 'slug,nonsense,title')
        expect(readAddFrontmatterKeys('g1', storage)).toEqual(['title', 'slug'])
    })
})

describe('whether a copy of the graph excludes protected documents is remembered per graph (ADR 0216)', () => {
    it('is off for both the mirror and the export until switched on, and each is kept apart', () => {
        const storage = fakeStorage()
        expect(readCopyExclusions('g1', storage)).toEqual({ mirror: false, export: false })

        expect(writeCopyExclusions('g1', { mirror: true, export: false }, storage)).toBe(true)
        expect(readCopyExclusions('g1', storage)).toEqual({ mirror: true, export: false })
        expect(readCopyExclusions('g2', storage)).toEqual({ mirror: false, export: false })

        writeCopyExclusions('g1', { mirror: true, export: true }, storage)
        expect(readCopyExclusions('g1', storage)).toEqual({ mirror: true, export: true })
        writeCopyExclusions('g1', { mirror: false, export: true }, storage)
        expect(readCopyExclusions('g1', storage)).toEqual({ mirror: false, export: true })
    })

    it('keeps nothing once both are off again', () => {
        const storage = fakeStorage()
        writeCopyExclusions('g1', { mirror: true, export: true }, storage)
        writeCopyExclusions('g1', { mirror: false, export: false }, storage)
        expect(storage.length).toBe(0)
    })

    it('reads a value it does not know as off, and says when the choice could not be kept', () => {
        const storage = fakeStorage()
        storage.setItem('etherpk-copy-exclusions:g1', 'nonsense,export')
        expect(readCopyExclusions('g1', storage)).toEqual({ mirror: false, export: true })
        const blocked = {
            getItem: () => {
                throw new Error('blocked')
            },
            setItem: () => {
                throw new Error('blocked')
            },
        } as unknown as Storage
        expect(readCopyExclusions('g1', blocked)).toEqual({ mirror: false, export: false })
        expect(writeCopyExclusions('g1', { mirror: true, export: false }, blocked)).toBe(false)
        expect(writeCopyExclusions('g1', { mirror: true, export: false }, undefined)).toBe(false)
    })

    it('names the graph a storage key belongs to, so another tab’s change can be followed', () => {
        expect(copyExclusionsGraphOf('etherpk-copy-exclusions:g1')).toBe('g1')
        expect(copyExclusionsGraphOf('etherpk-settings-tab:g1')).toBeNull()
        expect(copyExclusionsGraphOf(null)).toBeNull()
    })
})
