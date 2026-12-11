import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderOfFile, mayReach, pathBelow } from './file-folder.ts'

const RUNS = Number(process.env.DESKTOP_PROPERTY_RUNS ?? 100)

let root: string
beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), 'etherpk-file-folder-'))) })
afterEach(() => rm(root, { recursive: true, force: true }))

async function put(path: string, text = ''): Promise<string> {
    const at = join(root, path)
    await mkdir(join(at, '..'), { recursive: true })
    await writeFile(at, text)
    return at
}

describe('the folder offered for a file', () => {
    it('is the file’s own folder when no graph is above it', async () => {
        const file = await put('Garden/Beans.md')
        expect(await folderOfFile(file)).toMatchObject({ path: join(root, 'Garden'), name: 'Garden', kind: 'folder', graphName: null })
    })

    it('is the graph above it, by its files in etherpk/, and a mirror with the graph it copies', async () => {
        await put('Notes/etherpk/graph.json', '{}')
        expect(await folderOfFile(await put('Notes/pages/Beans.md'))).toMatchObject({ path: join(root, 'Notes'), kind: 'graph' })
        await put('Copy/etherpk/mirror.json', JSON.stringify({ graphName: 'Kitchen' }))
        expect(await folderOfFile(await put('Copy/journals/2026-01-01.md'))).toMatchObject({ path: join(root, 'Copy'), kind: 'mirror', graphName: 'Kitchen' })
        await put('Odd/etherpk/mirror.json', 'not json')
        expect(await folderOfFile(await put('Odd/pages/A.md'))).toMatchObject({ kind: 'mirror', graphName: null })
    })

    it('passes over a folder named etherpk that holds nothing of a graph', async () => {
        await put('Code/etherpk/README.md')
        expect(await folderOfFile(await put('Code/notes.md'))).toMatchObject({ path: join(root, 'Code'), kind: 'folder' })
    })

    it('follows a link to the file, so what is offered holds the file itself', async () => {
        await put('Notes/etherpk/settings.json', '{}')
        const real = await put('Notes/pages/Beans.md')
        await mkdir(join(root, 'Desktop'))
        await symlink(real, join(root, 'Desktop', 'Beans.md'))
        expect(await folderOfFile(join(root, 'Desktop', 'Beans.md'))).toMatchObject({ path: join(root, 'Notes'), kind: 'graph' })
    })

    it('property: the folder offered holds the file, and no folder between them is a graph’s', async () => {
        const level = fc.constantFrom('a', 'b', 'c')
        await fc.assert(fc.asyncProperty(fc.array(level, { minLength: 1, maxLength: 5 }), fc.array(fc.nat(5), { maxLength: 3 }), fc.constantFrom('graph.json', 'settings.json', 'mirror.json'), async (dirs, marked, marker) => {
            const base = await mkdtemp(join(root, 'case-'))
            const file = join(base, ...dirs, 'note.md')
            await mkdir(join(file, '..'), { recursive: true })
            await writeFile(file, '')
            const markedDirs = [...new Set(marked.filter((at) => at <= dirs.length))].map((at) => join(base, ...dirs.slice(0, at)))
            for (const dir of markedDirs) {
                await mkdir(join(dir, 'etherpk'), { recursive: true })
                await writeFile(join(dir, 'etherpk', marker), '{}')
            }
            const offered = await folderOfFile(file)
            expect(pathBelow(offered.path, file)).not.toBe(null)
            const nearest = markedDirs.sort((a, b) => b.length - a.length)[0]
            if (nearest === undefined) expect(offered).toMatchObject({ path: join(file, '..'), kind: 'folder' })
            else expect(offered).toMatchObject({ path: nearest, kind: marker === 'mirror.json' ? 'mirror' : 'graph' })
        }), { seed: 20261211, numRuns: RUNS })
    })
})

describe('a file’s path inside a folder', () => {
    it('is its segments, and null for a file outside or the folder itself', () => {
        expect(pathBelow('/notes', '/notes/pages/Beans.md', 'linux')).toEqual(['pages', 'Beans.md'])
        expect(pathBelow('/notes', '/notes2/Beans.md', 'linux')).toBe(null)
        expect(pathBelow('/notes', '/notes', 'linux')).toBe(null)
    })
})

describe('whether a file’s folder is reached without asking', () => {
    const home = '/home/sam'
    it('reaches an ordinary folder in a home, on another disk, or a graph', () => {
        expect(mayReach('/home/sam/Notes', home, 'linux')).toBe(true)
        expect(mayReach('/home/sam/Notes/Garden', home, 'linux')).toBe(true)
        expect(mayReach('/mnt/usb/Recipes', home, 'linux')).toBe(true)
        expect(mayReach('/tmp/downloads', home, 'linux')).toBe(true)
    })

    it('never reaches a home, what holds one, the top of a disk, a system folder or a hidden folder in a home', () => {
        for (const dir of ['/home/sam', '/home', '/', '/etc', '/etc/nginx', '/usr/share/doc/tool', '/home/sam/.ssh', '/home/sam/.config/app', '/home/sam/Notes/.git']) {
            expect(mayReach(dir, home, 'linux'), dir).toBe(false)
        }
    })

    it('on Windows, never a drive’s top, the profile, the Users folder or Windows itself', () => {
        const env = { SystemDrive: 'C:', SystemRoot: 'C:\\Windows' }
        const profile = 'C:\\Users\\Sam'
        expect(mayReach('C:\\Users\\Sam\\Documents\\Notes', profile, 'win32', env)).toBe(true)
        expect(mayReach('D:\\Recipes', profile, 'win32', env)).toBe(true)
        for (const dir of ['C:\\', 'D:\\', 'C:\\Users', 'C:\\Users\\Sam', 'C:\\Windows\\System32', 'C:\\Program Files\\Tool', 'C:\\Users\\Sam\\.ssh']) {
            expect(mayReach(dir, profile, 'win32', env), dir).toBe(false)
        }
    })
})
