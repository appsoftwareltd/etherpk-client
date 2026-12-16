import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The page that lists a person's graphs is the Dashboard, at `/dashboard`. It was the Graphs page, at
 * `/graphs`, and that address only sends on to the Dashboard. A link written to `/graphs` costs a
 * second page load and stops working when the former address is removed (MAINTENANCE.md).
 */
const ROOT = fileURLToPath(new URL('.', import.meta.url))

/** Each file that may name the former address, and why. */
const NAMES_THE_FORMER_ADDRESS: Record<string, string> = {
    'lib/navigation/dashboard-address.ts': 'defines FORMER_DASHBOARD_PATH',
    'routes/(app)/graphs/+page.svelte': 'the page at the former address, which says in a comment where it is',
}

/** `/graphs` as a page's address: not a segment of an API path (`/api/v1/sync/graphs`) or of a longer one (`/graphs/…`). */
const FORMER_ADDRESS = /(?<![\w)\]}-])\/graphs(?![\w/-])/

function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sourceFiles(path)
        return /\.(ts|svelte)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
    })
}

describe('the Dashboard address in the Client', () => {
    it('is /dashboard wherever the Client links to the page', () => {
        const offenders = sourceFiles(ROOT)
            .map((path) => relative(ROOT, path))
            .filter((path) => !(path in NAMES_THE_FORMER_ADDRESS))
            .filter((path) => FORMER_ADDRESS.test(readFileSync(join(ROOT, path), 'utf8')))
        expect(
            offenders,
            'Link to the Dashboard at /dashboard (DASHBOARD_PATH in lib/navigation/dashboard-address.ts). /graphs is its former '
                + 'address and only sends on to it. Write a Sync Server route in full, as /api/v1/sync/graphs.',
        ).toEqual([])
    })

    it('lists only files that still name the former address', () => {
        for (const path of Object.keys(NAMES_THE_FORMER_ADDRESS)) {
            expect(readFileSync(join(ROOT, path), 'utf8'), `${path} no longer names /graphs: remove it from NAMES_THE_FORMER_ADDRESS`).toMatch(FORMER_ADDRESS)
        }
    })
})
