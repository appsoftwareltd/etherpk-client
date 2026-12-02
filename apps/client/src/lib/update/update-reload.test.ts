import { describe, expect, it, vi } from 'vitest'

import { markUpdateReload, takeUpdateReload, updateReloadText, type RunningBuild } from './update-reload'

/** A tab's sessionStorage, kept in a map. */
function tabStorage(initial: Record<string, string> = {}): Storage & { entries: Map<string, string> } {
    const entries = new Map(Object.entries(initial))
    return {
        entries,
        get length() {
            return entries.size
        },
        clear: () => entries.clear(),
        getItem: (key) => entries.get(key) ?? null,
        key: (index) => [...entries.keys()][index] ?? null,
        removeItem: (key) => void entries.delete(key),
        setItem: (key, value) => void entries.set(key, value),
    }
}

/** A storage the browser refuses, as a private window or blocked site data does. */
function refusedStorage(): () => Storage {
    return () => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
    }
}

const earlier: RunningBuild = { version: '1.4.0', commit: 'aaaa111', builtAt: '2026-01-05T09:00:00.000Z' }
const later: RunningBuild = { version: '1.5.0', commit: 'bbbb222', builtAt: '2026-01-06T11:00:00.000Z' }

describe('an update that loads the page again says so once the page is back', () => {
    it('gives the build that left to the page that loads next, once', () => {
        const storage = tabStorage()
        markUpdateReload(() => storage, earlier)

        expect(takeUpdateReload(() => storage)).toEqual(earlier)
        // A reload the person makes afterwards is not an update.
        expect(takeUpdateReload(() => storage)).toBeNull()
        expect(storage.entries.size).toBe(0)
    })

    it('says nothing on a page no update loaded', () => {
        expect(takeUpdateReload(() => tabStorage())).toBeNull()
    })

    it('drops a record it cannot read, and says nothing', () => {
        for (const kept of ['', 'not json', '{"version":1}', '{"version":"1.4.0"}', 'null', '[]']) {
            const storage = tabStorage({ 'etherpk.update-reload': kept })
            expect(takeUpdateReload(() => storage)).toBeNull()
            expect(storage.entries.size).toBe(0)
        }
    })

    it('goes on without the notice where the browser refuses session storage', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            expect(() => markUpdateReload(refusedStorage(), earlier)).not.toThrow()
            expect(takeUpdateReload(refusedStorage())).toBeNull()
            // The reason goes to the console, for whoever asks why no notice appeared.
            expect(warn).toHaveBeenCalledTimes(2)
        } finally {
            warn.mockRestore()
        }
    })
})

describe('what the notice says', () => {
    it('names the new version', () => {
        expect(updateReloadText(earlier, later)).toBe('EtherPK was updated to version 1.5.0. The page loaded again to use the new version.')
    })

    it('says the version is the same when only the build is newer', () => {
        const rebuilt: RunningBuild = { ...earlier, commit: 'cccc333', builtAt: '2026-01-05T15:00:00.000Z' }
        expect(updateReloadText(earlier, rebuilt)).toBe('EtherPK was updated, and its version is still 1.4.0. The page loaded again to use the update.')
    })

    it('says the update did not load when the page is still the build that left', () => {
        expect(updateReloadText(earlier, { ...earlier })).toBe(
            'EtherPK loaded the page again to update, but the new version did not load. This tab still runs version 1.4.0. To try again, reload the page.',
        )
    })
})
