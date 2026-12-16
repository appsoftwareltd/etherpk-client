import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readFolders } from './folders'

// A shell reads `~` in a bare path and leaves one in double quotes as it is. The command EtherPK
// shows has the path in quotes, so the Git Bridge reads `~` itself.
describe('a path that starts with ~', () => {
    let home: string

    beforeEach(() => {
        home = realpathSync(mkdtempSync(join(tmpdir(), 'git-bridge-home-')))
        mkdirSync(join(home, 'src', 'garden'), { recursive: true })
    })

    afterEach(() => {
        vi.unstubAllEnvs()
        rmSync(home, { recursive: true })
    })

    it('names the folder in the home folder, for a folder, --hooks and --whole-repository alike', async () => {
        const garden = join(home, 'src', 'garden')
        const [folder, ...others] = await readFolders(['~/src/garden'], { hooks: ['~/src/garden'], whole: ['~/src/garden'], home })
        expect(others).toEqual([])
        expect(folder).toMatchObject({ path: garden, name: 'garden', typed: [garden], hooks: true, wholeRepository: true })
    })

    it('is read from the home folder of the person who started the Git Bridge', async () => {
        vi.stubEnv('HOME', home)
        vi.stubEnv('USERPROFILE', home)
        expect((await readFolders(['~/src/garden']))[0].path).toBe(join(home, 'src', 'garden'))
    })

    it('says the whole path of a folder that is not there', async () => {
        await expect(readFolders(['~/src/kitchen'], { home })).rejects.toThrow(`${join(home, 'src', 'kitchen')} is not a folder on this device.`)
    })
})
