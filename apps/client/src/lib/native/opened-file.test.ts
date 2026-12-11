import { connectNativeBridge, type NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'
import { createMemoryNative, type MemoryNative } from '@appsoftwareltd/etherpk-native-bridge/memory'
import { beforeEach, describe, expect, it } from 'vitest'

import { NativeFolderRef } from './folder-ref'
import { conceptOfGraphFile } from './known-place'
import { type OpenedFileParts, showOpenedFile } from './opened-file'

let native: MemoryNative
let bridge: NativeBridge
beforeEach(() => {
    native = createMemoryNative()
    bridge = connectNativeBridge(native.port)
    native.disk.write('Garden/watering.md', '- water the beans')
    native.disk.write('Notes/etherpk/settings.json', '{}')
    native.disk.write('Notes/pages/Kitchen.md', '- stir')
    native.disk.write('Elsewhere/soil.md', '- dig')
    native.disk.write('Garden/seeds.zip', 'zip')
})

/** A folder this device keeps, as a registry gives it back. */
const kept = <Record>(record: Record, path: string) => {
    const info = native.grantFolder(path)
    return { record, handle: new NativeFolderRef(info.name, info.id) }
}

function world(folders: Awaited<ReturnType<OpenedFileParts<string, string>['keptFolders']>> = { graphs: [], plain: [] }) {
    const did: string[] = []
    const parts: OpenedFileParts<string, string> = {
        bridge,
        keptFolders: async () => folders,
        openPlain: async (folder, path) => { did.push(`plain ${folder} ${path}`) },
        openGraph: async (graph, concept) => { did.push(`graph ${graph} ${concept}`) },
        showAlone: async (file) => { did.push(`alone ${file.name}`) },
        say: (message) => { did.push(`say ${message}`) },
    }
    return { parts, did }
}

describe('a file the device handed to the app', () => {
    it('opens in a Plain Folder this device has, at the file, and the shell lets go of it', async () => {
        const { parts, did } = world({ graphs: [], plain: [kept('garden-record', 'Garden')] })
        const file = native.grantFile('Garden/watering.md')
        await showOpenedFile(file, parts)
        expect(did).toEqual(['plain garden-record watering.md'])
        expect((await native.port.call('files.read', { file: file.id })).ok).toBe(false)
    })

    it('opens in a folder graph this device has, at its page, before a Plain Folder that holds it', async () => {
        const { parts, did } = world({ graphs: [kept('notes-graph', 'Notes')], plain: [kept('everything', '')] })
        await showOpenedFile(native.grantFile('Notes/pages/Kitchen.md'), parts)
        expect(did).toEqual(['graph notes-graph Kitchen'])
    })

    it('is shown on its own when no folder this device has holds it', async () => {
        const { parts, did } = world({ graphs: [kept('notes-graph', 'Notes')], plain: [kept('garden-record', 'Garden')] })
        await showOpenedFile(native.grantFile('Elsewhere/soil.md'), parts)
        expect(did).toEqual(['alone soil.md'])
    })

    it('says so for a file it cannot show, and lets it go', async () => {
        const { parts, did } = world()
        const file = native.grantFile('Garden/seeds.zip')
        await showOpenedFile(file, parts)
        expect(did).toEqual(['say EtherPK cannot show seeds.zip. It opens markdown and other text files, pictures, recordings, PDFs and EBooks.'])
        expect((await native.port.call('files.read', { file: file.id })).ok).toBe(false)
    })

    it('is shown on its own when the kept folders cannot be read, or one has gone', async () => {
        const failing = world()
        failing.parts.keptFolders = async () => { throw new Error('no database') }
        await showOpenedFile(native.grantFile('Garden/watering.md'), failing.parts)
        expect(failing.did).toEqual(['alone watering.md'])
        const gone = kept('garden-record', 'Garden')
        native.withdraw(gone.handle.nativeId)
        const { parts, did } = world({ graphs: [], plain: [gone] })
        await showOpenedFile(native.grantFile('Garden/watering.md'), parts)
        expect(did).toEqual(['alone watering.md'])
    })
})

describe('the page a graph’s file is', () => {
    it('is the name of a page or a journal entry, and nothing for any other file', () => {
        expect(conceptOfGraphFile('pages/Kitchen.md')).toBe('Kitchen')
        expect(conceptOfGraphFile('journals/2026-01-01.md')).toBe('2026-01-01')
        expect(conceptOfGraphFile('assets/bed.png')).toBe(null)
        expect(conceptOfGraphFile('pages/deeper/Kitchen.md')).toBe(null)
        expect(conceptOfGraphFile('README.md')).toBe(null)
    })
})
