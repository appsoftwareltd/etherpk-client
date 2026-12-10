import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createMemoryTreeAdapter } from '#lib/plain/memory-tree-adapter.js'

import { MIRROR_MARKER_PATH, findMirrorMarker, mirrorMarkerText } from './mirror-marker'

/**
 * A folder a [[Local Mirror]] writes is recognised by its marker wherever a graph opened over the
 * chosen folder would write into it, and nowhere else: whatever else the folder holds, the marker
 * at the root, or at the root of journals/, pages/, assets/ or etherpk/, is found, and one deeper
 * or beside those is not.
 *
 * Fixed seed and run count. `MIRROR_MARKER_FUZZ_RUNS` and `MIRROR_MARKER_FUZZ_SEED` change them.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.MIRROR_MARKER_FUZZ_SEED
    return { numRuns: Number(process.env.MIRROR_MARKER_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const MANAGED = ['journals', 'pages', 'assets', 'etherpk']

const dir = fc.constantFrom('journals', 'pages', 'assets', 'etherpk', 'Pages', 'JOURNALS', 'notes', 'garden', '.git', 'logseq')
const fileName = fc.constantFrom('Garden.md', 'Kitchen.md', 'graph.json', 'settings.json', '2026-12-10.md', 'bed.png', 'AGENTS.md', 'mirror.md')
/** Everything else in the folder: never a file named mirror.json. */
const otherFiles = fc.dictionary(
    fc.tuple(fc.array(dir, { maxLength: 3 }), fileName).map(([dirs, file]) => [...dirs, file].join('/')),
    fc.constantFrom('- water the beans', '{"name":"Garden"}', ''),
    { maxKeys: 10 },
)
/** Where the marker goes: the folders above `etherpk/mirror.json`, from none to three deep. */
const markerAt = fc.array(dir, { maxLength: 3 })

/** Where a graph opened over the folder would write into a mirror marked at `dirs`. */
function expected(dirs: string[]): { relation: 'same' } | { relation: 'holds'; subfolder: string } | null {
    if (dirs.length === 0) return { relation: 'same' }
    if (dirs.length === 1 && MANAGED.includes(dirs[0].toLowerCase())) return { relation: 'holds', subfolder: dirs[0] }
    return null
}

describe('a mirror marker', () => {
    it('is found where a graph over the folder would write into the mirror, and only there', async () => {
        await fc.assert(
            fc.asyncProperty(otherFiles, markerAt, async (others, dirs) => {
                const path = [...dirs, MIRROR_MARKER_PATH].join('/')
                const seed = { ...others, [path]: mirrorMarkerText({ graphId: 'g-1', name: 'Garden' }) }
                const found = await findMirrorMarker(createMemoryTreeAdapter({ now: () => 1000, seed }))
                const want = expected(dirs)
                if (want === null) {
                    // A marker deeper down, or under a folder a graph never writes into.
                    expect(found).toBeNull()
                } else {
                    expect(found).toEqual({ marker: { graphId: 'g-1', name: 'Garden' }, ...want })
                }
            }),
            fuzz(400),
        )
    })

    it('is never found in a folder without one, whatever else it holds', async () => {
        await fc.assert(
            fc.asyncProperty(otherFiles, async (others) => {
                expect(await findMirrorMarker(createMemoryTreeAdapter({ now: () => 1000, seed: others }))).toBeNull()
            }),
            fuzz(400),
        )
    })
})
