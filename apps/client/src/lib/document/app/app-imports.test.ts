import { describe, expect, it } from 'vitest'

import { APP_IMPORT_MAX_BYTES, readAppSource } from './app-block'
import { AppImportError, checkImportFile, importFileName, readAppModules } from './app-imports'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('a library before it is kept', () => {
    it('is kept when it is one file of text', () => {
        expect(checkImportFile(bytes('export const sow = () => 1'), 'cdn.example')).toBe('export const sow = () => 1')
    })

    it('may import by name, which the app’s own import map answers', () => {
        expect(() => checkImportFile(bytes('import { h } from "seeds"\nexport const sow = h'), 'cdn.example')).not.toThrow()
    })

    it.each([
        ['a file beside it', 'import { h } from "./seeds.js"'],
        ['a file above it', 'export * from "../seeds.js"'],
        ['a path on its host', 'import "/npm/seeds@1/+esm"'],
        ['an address', 'export { h } from "https://cdn.example/seeds.js"'],
        ['a file asked for as it runs', 'const seeds = await import("./seeds.js")'],
    ])('is refused when it imports %s', (_what, text) => {
        expect(() => checkImportFile(bytes(text), 'cdn.example')).toThrow(/^The file at cdn\.example imports other files .* Use a build of the library that is a single file\.$/)
    })

    it('is refused when it is empty, too large, or not text', () => {
        expect(() => checkImportFile(new Uint8Array(0), 'cdn.example')).toThrow('The file at cdn.example is empty.')
        expect(() => checkImportFile(new Uint8Array(APP_IMPORT_MAX_BYTES + 1), 'cdn.example')).toThrow('The file at cdn.example is larger than 4 MB, the most an import can be.')
        expect(() => checkImportFile(new Uint8Array([0xff, 0xfe, 0x00]), 'cdn.example')).toThrow('The file at cdn.example is not text, so it is not a script.')
        expect(() => checkImportFile(new Uint8Array(0), 'cdn.example')).toThrow(AppImportError)
    })
})

describe('the file name of a kept copy', () => {
    it.each([
        ['https://cdn.example/npm/seeds@1.2.3/build/seeds.module.min.js', 'seeds-module-min-1-2-3.js'],
        ['https://cdn.example/seeds@1.2.3', 'seeds-1-2-3.js'],
        ['https://cdn.example/lib/pots.mjs', 'pots.js'],
        ['https://cdn.example/', 'seeds.js'],
    ])('names %s as %s', (address, name) => {
        expect(importFileName({ specifier: 'seeds', address, kind: 'remote' })).toBe(name)
    })
})

describe('reading an app’s kept imports', () => {
    const app = readAppSource('<script type="importmap">{"imports":{"seeds":"../assets/seeds.a1b2c3d4.js","pots":"../assets/pots.0f0f0f0f.js","soil":"https://cdn.example/soil.js"}}</script>')

    it('reads each copy by its Asset Reference, and never an address', async () => {
        const asked: string[] = []
        const read = await readAppModules(app, async (reference) => {
            asked.push(reference)
            return { bytes: bytes(`// ${reference}`) }
        })
        expect(asked).toEqual(['../assets/seeds.a1b2c3d4.js', '../assets/pots.0f0f0f0f.js'])
        expect([...read.modules]).toEqual([
            ['seeds', '// ../assets/seeds.a1b2c3d4.js'],
            ['pots', '// ../assets/pots.0f0f0f0f.js'],
        ])
        expect(read.missing).toEqual([])
    })

    it('lists a copy that is not there, is too large or cannot be read, in words for a person', async () => {
        const read = await readAppModules(app, async (reference) => {
            if (reference.includes('seeds')) return null
            throw new Error('ECONNRESET at socket 7')
        })
        expect(read.modules.size).toBe(0)
        expect(read.missing).toEqual([
            { specifier: 'seeds', name: 'seeds.a1b2c3d4.js', reason: 'The graph has no file by that name.' },
            { specifier: 'pots', name: 'pots.0f0f0f0f.js', reason: 'The file could not be fetched or read just now.' },
        ])
        const large = await readAppModules(readAppSource('<script type="importmap">{"imports":{"a":"../assets/a.js"}}</script>'), async () => ({ bytes: new Uint8Array(APP_IMPORT_MAX_BYTES + 1) }))
        expect(large.missing).toEqual([{ specifier: 'a', name: 'a.js', reason: 'The file is larger than 4 MB.' }])
    })
})
