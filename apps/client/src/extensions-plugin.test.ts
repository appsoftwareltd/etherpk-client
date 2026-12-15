import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { builtInFileAddresses, readLoadedExtensions } from '../extensions-plugin'

let scratch: string

afterEach(() => rmSync(scratch, { recursive: true, force: true }))

/** A Client folder whose package.json names `builtIn`, with each named package installed as pnpm links it. */
function setUp(builtIn: string[], packages: Record<string, Record<string, unknown>>) {
    scratch = mkdtempSync(join(tmpdir(), 'etherpk-extensions-'))
    const client = join(scratch, 'client')
    mkdirSync(join(client, 'node_modules', '@appsoftwareltd'), { recursive: true })
    writeFileSync(join(client, 'package.json'), JSON.stringify({ name: 'client', etherpk: { builtInExtensions: builtIn } }))
    for (const [folder, packageJson] of Object.entries(packages)) {
        const directory = join(scratch, folder)
        mkdirSync(join(directory, 'dist'), { recursive: true })
        writeFileSync(join(directory, 'package.json'), JSON.stringify(packageJson))
        writeFileSync(join(directory, 'dist', 'main.js'), 'export function activate() {}')
        const name = packageJson.name as string
        symlinkSync(directory, join(client, 'node_modules', ...name.split('/')))
    }
    return client
}

const graphView = (version: string) => ({
    name: '@appsoftwareltd/etherpk-extension-graph-view',
    version,
    etherpk: { id: 'graph-view', main: './dist/main.js', styles: ['./dist/main.css'] },
})

describe('reading the loaded extensions', () => {
    it("reads each package the Client's package.json names, from where it really is, served under its id and version", () => {
        const client = setUp(['@appsoftwareltd/etherpk-extension-graph-view'], { 'graph-view': graphView('1.2.3') })
        const [extension] = readLoadedExtensions(client)
        expect(extension.base).toBe('/extensions/graph-view/1.2.3/')
        expect(extension.directory).toBe(join(scratch, 'graph-view'))
        expect(extension.folders).toEqual(['dist'])
        expect((extension.packageJson.etherpk as { id: string }).id).toBe('graph-view')
    })

    it('lets a development folder replace the built-in with the same id', () => {
        const client = setUp(['@appsoftwareltd/etherpk-extension-graph-view'], { 'graph-view': graphView('1.2.3') })
        const local = join(scratch, 'my-graph-view')
        mkdirSync(join(local, 'dist'), { recursive: true })
        writeFileSync(join(local, 'package.json'), JSON.stringify(graphView('1.3.0')))
        const extensions = readLoadedExtensions(client, ['../my-graph-view'])
        expect(extensions.map((extension) => [extension.base, extension.directory, extension.builtIn])).toEqual([['/extensions/graph-view/1.3.0/', local, true]])
    })

    it('marks a development folder that holds no built-in as not built in, so it gets what a Directory release gets', () => {
        const client = setUp(['@appsoftwareltd/etherpk-extension-graph-view'], { 'graph-view': graphView('1.2.3') })
        const local = join(scratch, 'my-garden')
        mkdirSync(join(local, 'dist'), { recursive: true })
        writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'etherpk-extension-garden', version: '0.1.0', etherpk: { id: 'garden', main: './dist/main.js' } }))
        const extensions = readLoadedExtensions(client, ['../my-garden'])
        expect(extensions.map((extension) => [(extension.packageJson.etherpk as { id: string }).id, extension.builtIn])).toEqual([
            ['graph-view', true],
            ['garden', false],
        ])
    })

    it("loads a development folder named as a built-in as a Built-in Extension, as EtherPK's own tests load one that runs in the page", () => {
        const client = setUp([], {})
        const local = join(scratch, 'my-garden')
        mkdirSync(join(local, 'dist'), { recursive: true })
        writeFileSync(join(local, 'package.json'), JSON.stringify({ name: 'etherpk-extension-garden', version: '0.1.0', etherpk: { id: 'garden', main: './dist/main.js' } }))
        const extensions = readLoadedExtensions(client, [], ['../my-garden'])
        expect(extensions.map((extension) => [extension.base, extension.builtIn])).toEqual([['/extensions/garden/0.1.0/', true]])
    })

    it('says plainly when a named package is not installed', () => {
        const client = setUp(['@appsoftwareltd/etherpk-extension-missing'], {})
        expect(() => readLoadedExtensions(client)).toThrow(
            "The Client's package.json names @appsoftwareltd/etherpk-extension-missing under etherpk.builtInExtensions, but it is not installed. Run pnpm install.",
        )
    })

    it('names none when the Client lists none', () => {
        expect(readLoadedExtensions(setUp([], {}))).toEqual([])
    })
})

describe('builtInFileAddresses', () => {
    it("lists the address of every file a build ships for its loaded extensions, for the service worker to keep", () => {
        const client = setUp(['@appsoftwareltd/etherpk-extension-graph-view'], { 'graph-view': graphView('1.2.3') })
        writeFileSync(join(scratch, 'graph-view', 'dist', 'main.css'), '.graph {}')
        expect(builtInFileAddresses(readLoadedExtensions(client)).sort()).toEqual([
            '/extensions/graph-view/1.2.3/dist/main.css',
            '/extensions/graph-view/1.2.3/dist/main.js',
        ])
    })
    it('lists the page the frames of an extension that runs in frames open, kept with its files', () => {
        const packageJson = graphView('1.2.3') as { etherpk: Record<string, unknown> }
        packageJson.etherpk.isolation = 'frames'
        const client = setUp(['@appsoftwareltd/etherpk-extension-graph-view'], { 'graph-view': packageJson })
        expect(builtInFileAddresses(readLoadedExtensions(client))).toContain('/__etherpk-extension/graph-view/1.2.3/frame.html')
    })

})
