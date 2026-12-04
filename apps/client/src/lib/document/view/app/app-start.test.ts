import { describe, expect, it } from 'vitest'

import { readAppSource } from '../../app/app-block'
import { type AppStanding, appStartFromSource, appStartFromStanding, importAddressEdits } from './app-start'

const map = (imports: Record<string, string>) => `<script type="importmap">${JSON.stringify({ imports })}</script>`

describe('what an App Block’s text alone decides', () => {
    it('is nothing for an app with no imports, or with imports kept in the graph', () => {
        expect(appStartFromSource(readAppSource('<p>Beans</p>'))).toBeNull()
        expect(appStartFromSource(readAppSource(map({ seeds: '../assets/seeds.a1b2c3d4.js' })))).toBeNull()
    })

    it('is a problem for an import map that cannot be read, before anything else', () => {
        expect(appStartFromSource(readAppSource('<script type="importmap">{ imports }</script>'))).toEqual({ kind: 'problem', problem: 'The import map is not valid JSON.' })
    })

    it('is a problem for an address that is neither a file of the graph nor https, even beside one that could be kept', () => {
        expect(appStartFromSource(readAppSource(map({ seeds: 'https://cdn.example/seeds.js', pots: './pots.js' })))).toEqual({
            kind: 'problem',
            problem: 'This app imports "pots" from ./pots.js, which is not a file kept in the graph. Use an https address, then keep a copy.',
        })
    })

    it('asks to keep every import that names an address', () => {
        const start = appStartFromSource(readAppSource(map({ seeds: 'https://cdn.example/seeds.js', pots: '../assets/pots.js', soil: 'https://cdn.example/soil.js' })))
        expect(start?.kind === 'keep' && start.imports.map((entry) => entry.specifier)).toEqual(['seeds', 'soil'])
    })
})

describe('whether an app that can run starts by itself', () => {
    const alone: AppStanding = { fingerprint: 'aaa', shared: false, stalled: false, approved: false }
    const rows: [string, Partial<AppStanding>, ReturnType<typeof appStartFromStanding>][] = [
        ['starts in a graph of one person', {}, { kind: 'start' }],
        ['waits in a graph with other members', { shared: true }, { kind: 'ask', reason: 'shared' }],
        ['starts there once Run was pressed for its text', { shared: true, approved: true }, { kind: 'start' }],
        ['waits where the Client cannot tell who else is in the graph', { shared: null }, { kind: 'ask', reason: 'unknown' }],
        ['starts there too once Run was pressed', { shared: null, approved: true }, { kind: 'start' }],
        ['waits after it may have stopped a page, in a graph of one person', { stalled: true }, { kind: 'ask', reason: 'stalled' }],
        ['waits after it may have stopped a page, even though Run was pressed before', { shared: true, approved: true, stalled: true }, { kind: 'ask', reason: 'stalled' }],
        ['waits where its text has no fingerprint, since nothing can be remembered of it', { fingerprint: null }, { kind: 'ask', reason: 'unknown' }],
    ]
    it.each(rows)('%s', (_rule, standing, start) => {
        expect(appStartFromStanding({ ...alone, ...standing })).toEqual(start)
    })
})

describe('pointing an import at its kept copy', () => {
    const body = ['<title>Seed list</title>', '<script type="importmap">', '  { "imports": { "seeds": "https://cdn.example/seeds.js",', '    "soil": "https://cdn.example/soil.js" } }', '</script>', '<p>https://cdn.example/seeds.js</p>']
    const source = readAppSource(body.join('\n'))

    it('changes one line for each import, and says what each line held', () => {
        expect(importAddressEdits(body, [{ entry: source.imports[0], reference: '../assets/seeds.a1b2c3d4.js' }])).toEqual([
            { kind: 'replace', line: 2, expect: body[2], text: '  { "imports": { "seeds": "../assets/seeds.a1b2c3d4.js",' },
        ])
        expect(
            importAddressEdits(body, [
                { entry: source.imports[0], reference: '../assets/seeds.a1b2c3d4.js' },
                { entry: source.imports[1], reference: '../assets/soil.0f0f0f0f.js' },
            ])?.map((edit) => edit.line),
        ).toEqual([2, 3])
    })

    it('changes nothing for no imports, and answers null for an import the block no longer holds', () => {
        expect(importAddressEdits(body, [])).toEqual([])
        expect(importAddressEdits(['<p>Beans</p>'], [{ entry: source.imports[0], reference: '../assets/seeds.js' }])).toBeNull()
        const moved = body.map((line) => line.replace('https://cdn.example/seeds.js",', 'https://cdn.example/beans.js",'))
        expect(importAddressEdits(moved, [{ entry: source.imports[0], reference: '../assets/seeds.js' }])).toBeNull()
    })
})
