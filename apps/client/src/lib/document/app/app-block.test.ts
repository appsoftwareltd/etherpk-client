import { describe, expect, it } from 'vitest'

import { APP_HEIGHT_MAX, APP_HEIGHT_MIN, APP_IMPORTS_MAX, importsNotKept, readAppSource, withImportAddress } from './app-block'

const COUNTER = ['<title>Bean counter</title>', '<meta name="etherpk:height" content="240">', '<script type="importmap">', '  { "imports": { "seeds": "../assets/seeds.a1b2c3d4.js", "pots": "https://cdn.example/pots@1.2.3/pots.js" } }', '</script>', '<p id="count">0</p>', '<script type="module">import { sow } from "seeds"</script>'].join('\n')

describe('reading an App Block', () => {
    it('reads the title, the height and the imports', () => {
        const app = readAppSource(COUNTER)
        expect(app.title).toBe('Bean counter')
        expect(app.height).toBe(240)
        expect(app.importMapProblem).toBeNull()
        expect(app.imports).toEqual([
            { specifier: 'seeds', address: '../assets/seeds.a1b2c3d4.js', kind: 'asset', name: 'seeds.a1b2c3d4.js', reference: '../assets/seeds.a1b2c3d4.js' },
            { specifier: 'pots', address: 'https://cdn.example/pots@1.2.3/pots.js', kind: 'remote' },
        ])
    })

    it('takes the import map out of the markup, and leaves every other line as written', () => {
        const app = readAppSource(COUNTER)
        expect(app.markup).not.toContain('importmap')
        expect(app.markup).toContain('<p id="count">0</p>')
        expect(app.markup).toContain('import { sow } from "seeds"')
    })

    it('calls an app with no title "App", and one with no height follows its content', () => {
        const app = readAppSource('<p>Water the beans</p>')
        expect(app.title).toBe('App')
        expect(app.height).toBeNull()
        expect(app.imports).toEqual([])
        expect(app.markup).toBe('<p>Water the beans</p>')
    })

    it('reads a title as text: entities decoded, lines joined, cut at 120 characters', () => {
        expect(readAppSource('<title>\n  Beans &amp;\n  peas\n</title>').title).toBe('Beans & peas')
        expect(readAppSource(`<title>${'a'.repeat(300)}</title>`).title).toHaveLength(120)
    })

    it.each([
        ['10', APP_HEIGHT_MIN],
        ['99999', APP_HEIGHT_MAX],
        ['480', 480],
    ])('holds a height of %s to %i', (asked, height) => {
        expect(readAppSource(`<meta name="etherpk:height" content="${asked}">`).height).toBe(height)
    })

    it('reads an asset reference with or without the leading dots, and decodes its name', () => {
        const app = readAppSource('<script type="importmap">{"imports":{"a":"assets/a%20b.js","b":"../../assets/b.js"}}</script>')
        expect(app.imports.map((entry) => (entry.kind === 'asset' ? [entry.name, entry.reference] : entry.kind))).toEqual([
            ['a b.js', '../assets/a%20b.js'],
            ['b.js', '../assets/b.js'],
        ])
    })

    it.each([
        ['a path out of assets', '../assets/..%2Fpages%2FSecret.md'],
        ['a plain http address', 'http://cdn.example/a.js'],
        ['an address with a sign-in in it', 'https://user:pass@cdn.example/a.js'],
        ['a relative file', './a.js'],
        ['script text', 'javascript:alert(1)'],
        ['a data address', 'data:text/javascript,alert(1)'],
    ])('does not import %s', (_what, address) => {
        const app = readAppSource(`<script type="importmap">${JSON.stringify({ imports: { a: address } })}</script>`)
        expect(app.imports).toEqual([{ specifier: 'a', address, kind: 'unsupported' }])
    })

    it.each([
        ['not JSON', '{ imports: }', 'The import map is not valid JSON.'],
        ['an array', '[]', 'The import map must be an object with "imports".'],
        ['no imports', '{}', 'The import map must be an object with "imports".'],
        ['an address that is not text', '{"imports":{"a":1}}', 'Each import needs a name and an address.'],
    ])('says what is wrong with an import map that is %s', (_what, json, problem) => {
        const app = readAppSource(`<script type="importmap">${json}</script>`)
        expect(app.importMapProblem).toBe(problem)
        expect(app.imports).toEqual([])
    })

    it('refuses more imports than an app may have', () => {
        const imports = Object.fromEntries(Array.from({ length: APP_IMPORTS_MAX + 1 }, (_, n) => [`lib${n}`, `../assets/lib${n}.js`]))
        expect(readAppSource(`<script type="importmap">${JSON.stringify({ imports })}</script>`).importMapProblem).toBe('An app can import 16 libraries at most.')
    })

    it('lists the imports with no copy in the graph', () => {
        expect(importsNotKept(readAppSource(COUNTER)).map((entry) => entry.specifier)).toEqual(['pots'])
    })
})

describe('changing an import to a kept copy', () => {
    it('rewrites the one address and nothing else', () => {
        const app = readAppSource(COUNTER)
        const changed = withImportAddress(COUNTER, app.imports[1], '../assets/pots-1-2-3.0f0f0f0f.js')
        expect(changed).toBe(COUNTER.replace('https://cdn.example/pots@1.2.3/pots.js', '../assets/pots-1-2-3.0f0f0f0f.js'))
        expect(importsNotKept(readAppSource(changed ?? ''))).toEqual([])
    })

    it('changes the import and not the same address written elsewhere in the app', () => {
        const body = '<p>https://cdn.example/a.js</p>\n<script type="importmap">{"imports":{"a":"https://cdn.example/a.js"}}</script>'
        const app = readAppSource(body)
        expect(withImportAddress(body, app.imports[0], '../assets/a.js')).toBe('<p>https://cdn.example/a.js</p>\n<script type="importmap">{"imports":{"a":"../assets/a.js"}}</script>')
    })

    it('answers null when the block has no such import', () => {
        expect(withImportAddress('<p>None</p>', { specifier: 'a', address: 'https://cdn.example/a.js', kind: 'remote' }, '../assets/a.js')).toBeNull()
    })
})
