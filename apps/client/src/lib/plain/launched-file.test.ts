import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { isAppPagePath } from '../offline/app-shell'

import { isOpenableFileName } from './dropped-entry'
import { filesOfLaunch, pathInFolder } from './launched-file'

const handle = (kind: 'file' | 'directory', name: string) => ({ kind, name }) as unknown as FileSystemHandle

describe('a launch from the device’s file manager', () => {
    it('carries every file the person opened together, and a launch from the icon or a link carries none', () => {
        const file = handle('file', 'watering.md')
        const second = handle('file', 'soil.md')
        expect(filesOfLaunch({ files: [handle('directory', 'guide'), file, second] })).toEqual([file, second])
        expect(filesOfLaunch({ files: [] })).toEqual([])
        expect(filesOfLaunch({})).toEqual([])
    })

    it('finds the file inside a chosen folder, or says the folder does not hold it', async () => {
        const file = handle('file', 'watering.md') as FileSystemFileHandle
        const holding = { resolve: async () => ['guide', 'watering.md'] } as unknown as FileSystemDirectoryHandle
        const other = { resolve: async () => null } as unknown as FileSystemDirectoryHandle
        expect(await pathInFolder(holding, file)).toBe('guide/watering.md')
        expect(await pathInFolder(other, file)).toBeNull()
    })
})

describe('the manifest’s file handler', () => {
    it('sends markdown and every other file EtherPK can show to a page the app serves, offline too', () => {
        const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../../static/site.webmanifest', import.meta.url)), 'utf8')) as {
            file_handlers: Array<{ action: string; accept: Record<string, string[]> }>
        }
        for (const handler of manifest.file_handlers) expect(isAppPagePath(handler.action)).toBe(true)
        const extensions = manifest.file_handlers.flatMap((handler) => Object.values(handler.accept).flat())
        expect(extensions).toEqual(expect.arrayContaining(['.md', '.markdown', '.mdown', '.mkd', '.pdf', '.epub', '.png', '.csv', '.txt']))
        // Each is a file the page shows, by the same rule a Native App's launch is held to.
        for (const extension of extensions) expect(isOpenableFileName(`notes${extension}`), extension).toBe(true)
    })
})
