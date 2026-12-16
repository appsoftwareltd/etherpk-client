import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { ChosenFolder } from './choose-folder'
import { type FolderIntent, routeChosenFolder } from './chosen-folder-route'
import type { FolderChoice, FolderProbe, FolderVerdict } from './classify-folder'
import type { PlainFolderRecord } from './plain-folder-registry'

const probe = (over: Partial<FolderProbe> = {}): FolderProbe => ({
    empty: false,
    hasEtherpkDir: false,
    hasJournalsAndPages: false,
    hasManagedAgentsSection: false,
    mirror: null,
    format: 'markdown',
    counts: { markdown: 3, images: 0, pdfs: 0, ebooks: 0, other: 0 },
    skipped: [],
    truncated: false,
    ...over,
})

type Asked = Extract<FolderVerdict, { kind: 'ask' }>
const asked = (over: Partial<Asked> = {}): ChosenFolder => ({
    kind: 'ask',
    verdict: { kind: 'ask', empty: false, choices: ['plain', 'graph', 'import'], preferred: 'plain', probe: probe(), ...over },
})
const EMPTY = asked({ empty: true, choices: ['graph', 'plain'], preferred: 'graph', probe: probe({ empty: true }) })
const NOTES = asked()
const OTHER_TOOL = asked({ preferred: 'import', probe: probe({ format: 'logseq' }) })
const LISTED: PlainFolderRecord = { id: 'garden', name: 'garden', createdAt: 1, handle: null }
const PLAIN: ChosenFolder = { kind: 'plain-folder', folder: LISTED }
const GRAPH: ChosenFolder = { kind: 'folder-graph' }
const REFUSED: ChosenFolder = { kind: 'refused', message: 'This folder is a Local Mirror.' }
const MIRROR: ChosenFolder = { kind: 'mirror-copy', mirror: { relation: 'same', marker: { graphName: 'Garden' } } as never, format: 'etherpk' }

describe('routeChosenFolder', () => {
    it('New / Open Folder Graph opens a graph that is there, and creates one in an empty folder, with nothing asked', () => {
        expect(routeChosenFolder(GRAPH, 'graph')).toEqual({ kind: 'open-graph' })
        expect(routeChosenFolder(EMPTY, 'graph')).toEqual({ kind: 'open-graph' })
    })

    it('New / Open Folder Graph asks before writing into a folder that holds files, with a graph selected', () => {
        expect(routeChosenFolder(NOTES, 'graph')).toEqual({ kind: 'confirm-graph', choices: ['graph', 'import'], listed: null })
    })

    it("New / Open Folder Graph offers the import first for another tool's folder", () => {
        expect(routeChosenFolder(OTHER_TOOL, 'graph')).toEqual({ kind: 'confirm-graph', choices: ['import', 'graph'], listed: null })
    })

    it('New / Open Folder Graph asks about a folder listed as a Plain Folder, and names the entry it would take off the list', () => {
        expect(routeChosenFolder(PLAIN, 'graph')).toEqual({ kind: 'confirm-graph', choices: ['graph', 'import'], listed: LISTED })
    })

    it('Open Plain Folder opens an empty folder, a folder of notes and another tool’s folder with nothing asked', () => {
        for (const chosen of [EMPTY, NOTES, OTHER_TOOL]) expect(routeChosenFolder(chosen, 'plain')).toEqual({ kind: 'add-plain' })
        expect(routeChosenFolder(PLAIN, 'plain')).toEqual({ kind: 'open-plain', folder: LISTED })
    })

    it('Open Plain Folder says so when the folder holds a graph, and does not open it as a Plain Folder', () => {
        expect(routeChosenFolder(GRAPH, 'plain')).toEqual({ kind: 'holds-graph' })
    })

    it('a folder that came with no button pressed is asked about, as before', () => {
        expect(routeChosenFolder(NOTES, null)).toEqual({ kind: 'ask', verdict: (NOTES as Extract<ChosenFolder, { kind: 'ask' }>).verdict })
        expect(routeChosenFolder(EMPTY, null).kind).toBe('ask')
        expect(routeChosenFolder(GRAPH, null)).toEqual({ kind: 'open-graph' })
        expect(routeChosenFolder(PLAIN, null)).toEqual({ kind: 'open-plain', folder: LISTED })
    })

    it('refuses a folder that belongs to something else, and warns about a mirror, whichever button was pressed', () => {
        for (const intent of ['graph', 'plain', null] as const) {
            expect(routeChosenFolder(REFUSED, intent)).toEqual({ kind: 'refuse', message: 'This folder is a Local Mirror.' })
            expect(routeChosenFolder(MIRROR, intent).kind).toBe('mirror-warning')
        }
    })
})

/**
 * Over any folder and any button. Fixed seed and run count, so a failure reproduces:
 * `PLAIN_FUZZ_RUNS` and `PLAIN_FUZZ_SEED` change them, as for the other Plain Folder properties.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.PLAIN_FUZZ_SEED
    return { numRuns: Number(process.env.PLAIN_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261216 : Number(seed) }
}

const askedArb: fc.Arbitrary<ChosenFolder> = fc
    .record({ empty: fc.boolean(), preferred: fc.constantFrom<FolderChoice>('plain', 'graph', 'import') })
    .map(({ empty, preferred }) =>
        empty
            ? asked({ empty: true, choices: ['graph', 'plain'], preferred: 'graph', probe: probe({ empty: true }) })
            : asked({ preferred }),
    )
const chosenArb = fc.oneof(askedArb, fc.constantFrom(PLAIN, GRAPH, REFUSED, MIRROR))
const intentArb = fc.constantFrom<FolderIntent>('graph', 'plain', null)

describe('routeChosenFolder, over any folder and any button', () => {
    it('never opens a folder that holds files as a graph, or a graph as a Plain Folder, without asking', () => {
        fc.assert(
            fc.property(chosenArb, intentArb, (chosen, intent) => {
                const route = routeChosenFolder(chosen, intent)
                // A graph is created with nothing asked only where there is nothing to write among.
                if (route.kind === 'open-graph') expect(chosen.kind === 'folder-graph' || (chosen.kind === 'ask' && chosen.verdict.empty && intent === 'graph')).toBe(true)
                // A folder that holds a graph is never added to the Plain Folders.
                if (chosen.kind === 'folder-graph') expect(['open-graph', 'holds-graph']).toContain(route.kind)
                // A Plain Folder is added only when that button was pressed.
                if (route.kind === 'add-plain') expect(intent).toBe('plain')
                // A refusal and a mirror's warning hold whichever button was pressed.
                if (chosen.kind === 'refused') expect(route.kind).toBe('refuse')
                if (chosen.kind === 'mirror-copy') expect(route.kind).toBe('mirror-warning')
            }),
            fuzz(500),
        )
    })

    it('offers a graph and never a Plain Folder in the question a graph asked for raises, the first choice being one of them', () => {
        fc.assert(
            fc.property(chosenArb, (chosen) => {
                const route = routeChosenFolder(chosen, 'graph')
                if (route.kind !== 'confirm-graph') return
                expect(route.choices).toContain('graph')
                expect(route.choices).not.toContain('plain')
                expect(new Set(route.choices).size).toBe(route.choices.length)
            }),
            fuzz(300),
        )
    })
})
