import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Copy names a Sync Server with `syncServerName`: "Sync+" for Managed Sync, its host for any other
 * (Style Guide, Copy, Words). `serverHost` gives the bare host, which reads as an address to a
 * person on Managed Sync, so only the files that need the address itself may use it.
 */
const ROOT = fileURLToPath(new URL('.', import.meta.url))

/** Each file that may read a server's bare host, and why. */
const NEEDS_THE_ADDRESS: Record<string, string> = {
    'lib/sync/sync-connections.ts': 'defines serverHost, serverName and syncPanelKey',
    'lib/sync/recovery-code-file.ts': "a saved Recovery Code's file name and text name the address, to be read outside the app",
}

function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sourceFiles(path)
        return /\.(ts|svelte)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
    })
}

describe('the name of a Sync Server in copy', () => {
    it('comes from syncServerName, never the bare host', () => {
        const offenders = sourceFiles(ROOT)
            .map((path) => relative(ROOT, path))
            .filter((path) => !(path in NEEDS_THE_ADDRESS))
            .filter((path) => /\bserverHost\b/.test(readFileSync(join(ROOT, path), 'utf8')))
        expect(
            offenders,
            'Name a Sync Server with syncServerName(origin) from lib/sync/sync-connection.ts, or `name` on a SyncServerView: '
                + 'Managed Sync reads "Sync+" and any other server its host. For the Sync tab\'s `&server=` use syncPanelKey. '
                + 'A file that needs the address itself is listed in NEEDS_THE_ADDRESS with the reason.',
        ).toEqual([])
    })

    it('lists only files that still read the host', () => {
        for (const path of Object.keys(NEEDS_THE_ADDRESS)) {
            expect(readFileSync(join(ROOT, path), 'utf8'), `${path} no longer uses serverHost: remove it from NEEDS_THE_ADDRESS`).toMatch(/\bserverHost\b/)
        }
    })
})
