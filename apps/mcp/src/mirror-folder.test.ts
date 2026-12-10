import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { mirrorMarkerText } from '#lib/storage/synced/mirror-marker.js'

import { mirrorFolderRefusal } from './mirror-folder'

/** A graph folder, with a mirror's marker at `markerAt` (a path from the folder) when given. */
async function graphFolder(markerAt?: string, text = mirrorMarkerText({ graphId: 'g-garden', name: 'Garden' })): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'etherpk-mirror-folder-'))
    await mkdir(join(dir, 'pages'))
    await mkdir(join(dir, 'journals'))
    await writeFile(join(dir, 'pages', 'Kitchen.md'), '- water the beans')
    if (markerAt) {
        await mkdir(join(dir, markerAt, '..'), { recursive: true })
        await writeFile(join(dir, markerAt), text)
    }
    return dir
}

describe('mirrorFolderRefusal', () => {
    it('lets an ordinary graph folder through', async () => {
        expect(await mirrorFolderRefusal(await graphFolder(), 'etherpk-mcp')).toBeNull()
    })

    it('refuses a Local Mirror, naming its synced graph and the command that serves that graph', async () => {
        const dir = await graphFolder('etherpk/mirror.json')
        expect(await mirrorFolderRefusal(dir, 'etherpk-mcp')).toBe(
            `${dir} is a Local Mirror of the synced graph “Garden”. EtherPK overwrites changes made in this folder each time the mirror runs. ` +
                'Serve the synced graph instead: etherpk-mcp serve --graph g-garden. To edit a copy of these notes, import the folder into a new graph in EtherPK.',
        )
    })

    it('refuses a damaged marker too, without a graph to name', async () => {
        const dir = await graphFolder('etherpk/mirror.json', 'not json')
        const refusal = await mirrorFolderRefusal(dir, 'etherpk-mcp')
        expect(refusal).toContain('is a Local Mirror of a synced graph.')
        expect(refusal).toContain('Serve the synced graph instead, with etherpk-mcp serve --graph <id or name>.')
    })

    it('refuses a folder that holds a mirror in one of the folders a graph writes into', async () => {
        const dir = await graphFolder('assets/etherpk/mirror.json')
        expect(await mirrorFolderRefusal(dir, 'etherpk-mcp')).toBe(
            `${join(dir, 'assets')} is a Local Mirror of the synced graph “Garden”. A graph served from ${dir} would write into that mirror, ` +
                'where EtherPK overwrites changes each time the mirror runs. Serve another folder.',
        )
    })

    it('looks no deeper than the folders a graph writes into', async () => {
        expect(await mirrorFolderRefusal(await graphFolder('pages/notes/etherpk/mirror.json'), 'etherpk-mcp')).toBeNull()
    })
})
