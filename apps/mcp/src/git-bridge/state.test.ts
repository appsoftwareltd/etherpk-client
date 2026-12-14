import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Approval } from './guard'
import { defaultStateDir, openState } from './state'

const APPROVAL: Approval = { top: '/notes', gitDir: '/notes/.git', commonDir: '/notes/.git', alternates: null, settings: [['core.bare', 'x']], hooks: null }

let root: string
let dir: string
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'git-bridge-state-'))
    dir = join(root, 'state')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('what the Git Bridge keeps', () => {
    it('is kept for the next run', async () => {
        const state = openState(dir)
        expect([state.hashes(), state.approval('/notes'), state.stopped('/notes/.git')]).toEqual([[], undefined, null])
        await state.add('aa')
        await state.approve('/notes', APPROVAL)
        await state.approve('/plain', null)
        await state.setStopped('/notes/.git', 'print')
        await state.setPlace('/home/notes', '/notes')
        const next = openState(dir)
        expect(next.hashes()).toEqual(['aa'])
        expect(next.approval('/notes')).toEqual(APPROVAL)
        // A folder with no repository is not a folder never served.
        expect(next.approval('/plain')).toBeNull()
        expect(next.stopped('/notes/.git')).toBe('print')
        expect([next.place('/home/notes'), next.place('/notes')]).toEqual(['/notes', null])
        await next.setStopped('/notes/.git', null)
        expect(openState(dir).stopped('/notes/.git')).toBeNull()
    })

    it.skipIf(process.platform === 'win32')('is readable by this user alone', async () => {
        mkdirSync(dir, { mode: 0o755 })
        const state = openState(dir)
        await state.add('aa')
        state.log('a line')
        expect(statSync(dir).mode & 0o777).toBe(0o700)
        for (const name of ['state.json', 'git-bridge.log']) expect(statSync(join(dir, name)).mode & 0o777, name).toBe(0o600)
        expect(statSync(state.noHooksDir).mode & 0o777).toBe(0o700)
        expect(readdirSync(state.noHooksDir)).toEqual([])
    })

    it('keeps a pairing forgotten, whatever a Git Bridge that is running writes next', async () => {
        const running = openState(dir)
        await running.add('aa')
        expect(await openState(dir).forgetTokens()).toBe(1)
        expect(running.hashes()).toEqual([])
        await running.approve('/notes', APPROVAL)
        expect(openState(dir).hashes()).toEqual([])
        expect(await openState(dir).forgetTokens()).toBe(0)
    })

    it('loses nothing of two Git Bridges that write at once', async () => {
        const [one, other] = [openState(dir), openState(dir)]
        await Promise.all([one.approve('/a', APPROVAL), other.approve('/b', APPROVAL), one.add('aa'), other.add('bb')])
        const kept = openState(dir)
        expect([...kept.hashes()].sort()).toEqual(['aa', 'bb'])
        expect([kept.approval('/a'), kept.approval('/b')]).toEqual([APPROVAL, APPROVAL])
        expect(readdirSync(dir).filter((name) => name.startsWith('state.json')).sort()).toEqual(['state.json'])
    })

    it('waits for another process that is writing', async () => {
        const state = openState(dir)
        writeFileSync(join(dir, 'state.json.lock'), 'another')
        let added = false
        const adding = state.add('aa').then(() => (added = true))
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect([added, state.hashes()]).toEqual([false, []])
        rmSync(join(dir, 'state.json.lock'))
        await adding
        expect(state.hashes()).toEqual(['aa'])
    })

    it('is not taken for a first run when it cannot be read, which would approve every folder again', async () => {
        const state = openState(dir)
        await state.approve('/notes', APPROVAL)
        writeFileSync(join(dir, 'state.json'), '{"tokens": [')
        expect(() => openState(dir)).toThrow('could not be read')
        expect(() => state.approval('/notes')).toThrow('could not be read')
    })

    it('takes nothing that is not what it kept', () => {
        openState(dir)
        writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 2, tokens: ['aa', 3, null], approved: [], places: 3, stopped: 'x' }))
        const state = openState(dir)
        expect(state.hashes()).toEqual(['aa'])
        expect([state.approval('constructor'), state.place('constructor'), state.stopped('constructor')]).toEqual([undefined, null, null])
    })

    it('is not taken for a first run when another version wrote it', () => {
        openState(dir)
        for (const version of [undefined, 1, 3]) {
            writeFileSync(join(dir, 'state.json'), JSON.stringify({ version, tokens: ['aa'], approved: {} }))
            expect(() => openState(dir), String(version)).toThrow('could not be read')
        }
    })

    it('holds no token, which would open the Git Bridge', async () => {
        const state = openState(dir)
        await state.add('a-hash')
        expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).tokens).toEqual(['a-hash'])
    })

    it('is where a person says, or where this device keeps such things', () => {
        expect(defaultStateDir({ ETHERPK_GIT_BRIDGE_DIR: ' /x ' })).toBe('/x')
        expect(defaultStateDir({ XDG_STATE_HOME: '/state' })).toBe(join('/state', 'etherpk', 'git-bridge'))
        expect(defaultStateDir({})).toMatch(/\.local[\\/]state[\\/]etherpk[\\/]git-bridge$/)
    })
})
