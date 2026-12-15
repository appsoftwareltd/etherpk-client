import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createReleaseFiles, memoryTextStore } from './release-files'

/**
 * The release files a Native App keeps (ADR 0243), over any order of reads and forgets across a few
 * releases: a file read back is always the one asked for, never another release's or another file's,
 * and a forgotten release's files are fetched again. `RELEASE_FILES_FUZZ_RUNS` raises the run count.
 */
const RUNS = Number(process.env.RELEASE_FILES_FUZZ_RUNS ?? 300)
const RELEASES = ['video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'video/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'google-calendar/cccccccccccccccccccccccccccccccc']
const FILES = ['dist/main.js', 'dist/main.css', 'package.json']

const content = (path: string) => `content of ${path}`
type Step = { kind: 'read'; release: number; file: number } | { kind: 'forget'; release: number }

describe('release files, over any order of reads and forgets', () => {
    it('a read answers the file asked for, and a forgotten release is fetched again', async () => {
        const step: fc.Arbitrary<Step> = fc.oneof(
            fc.record({ kind: fc.constant('read' as const), release: fc.nat(RELEASES.length - 1), file: fc.nat(FILES.length - 1) }),
            fc.record({ kind: fc.constant('forget' as const), release: fc.nat(RELEASES.length - 1) }),
        )
        await fc.assert(
            fc.asyncProperty(fc.array(step, { maxLength: 30 }), async (steps) => {
                const fetched: string[] = []
                const files = createReleaseFiles({
                    origin: 'https://app.example.test',
                    fetch: (async (url: string) => {
                        const path = url.replace('https://app.example.test', '')
                        fetched.push(path)
                        return new Response(content(path))
                    }) as unknown as typeof fetch,
                    store: memoryTextStore(),
                })
                const held = new Set<string>()
                for (const each of steps) {
                    const [id, key] = RELEASES[each.release].split('/')
                    if (each.kind === 'forget') {
                        await files.forget(id, key)
                        for (const path of [...held]) if (path.startsWith(`/extensions/${id}/${key}/`)) held.delete(path)
                        continue
                    }
                    const path = `/extensions/${id}/${key}/${FILES[each.file]}`
                    const before = fetched.length
                    expect(await files.text(path)).toBe(content(path))
                    // Fetched exactly when the device did not hold it.
                    expect(fetched.length - before).toBe(held.has(path) ? 0 : 1)
                    held.add(path)
                }
            }),
            { numRuns: RUNS, seed: 20261215 },
        )
    })
})
