import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Folder } from './folders'
import { createMarks } from './mark'

let dir: string
const folder = (path: string): Folder => ({ id: 'f', path, name: 'garden' }) as Folder

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'git-bridge-mark-'))
})
afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
})

describe('the mark of a folder', () => {
    it('is a new value in a file of the folder\'s .git, taken away by unmark', async () => {
        mkdirSync(join(dir, '.git'))
        const marks = createMarks()
        const first = await marks.mark(folder(dir))
        expect(first.path).toBe('.git/etherpk-folder-check')
        expect(readFileSync(join(dir, first.path), 'utf8')).toBe(first.value)
        const second = await marks.mark(folder(dir))
        expect(second.value).not.toBe(first.value)
        await marks.unmark(folder(dir))
        expect(existsSync(join(dir, first.path))).toBe(false)
    })

    it('is at the top of a folder with no .git of its own, and of one whose .git is a link', async () => {
        const marks = createMarks()
        expect((await marks.mark(folder(dir))).path).toBe('.etherpk-folder-check')
        await marks.unmark(folder(dir))
        const elsewhere = join(dir, 'elsewhere')
        mkdirSync(elsewhere)
        const linked = join(dir, 'linked')
        mkdirSync(linked)
        symlinkSync(elsewhere, join(linked, '.git'))
        expect((await marks.mark(folder(linked))).path).toBe('.etherpk-folder-check')
        expect(existsSync(join(elsewhere, 'etherpk-folder-check'))).toBe(false)
    })

    it('is never written through a link put where it goes', async () => {
        mkdirSync(join(dir, '.git'))
        const target = join(dir, 'target')
        writeFileSync(target, 'kept')
        symlinkSync(target, join(dir, '.git', 'etherpk-folder-check'))
        const marks = createMarks()
        const { path, value } = await marks.mark(folder(dir))
        expect(readFileSync(target, 'utf8')).toBe('kept')
        expect(lstatSync(join(dir, path)).isSymbolicLink()).toBe(false)
        expect(readFileSync(join(dir, path), 'utf8')).toBe(value)
    })

    it('goes by itself after a minute when nobody takes it away', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        mkdirSync(join(dir, '.git'))
        const marks = createMarks(1_000)
        const { path } = await marks.mark(folder(dir))
        await vi.advanceTimersByTimeAsync(1_100)
        await vi.waitFor(() => expect(existsSync(join(dir, path))).toBe(false))
    })
})
