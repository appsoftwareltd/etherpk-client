/**
 * The .deb installing its own update (ADR 0233): the installer that runs pkexec, the root helper
 * resources/linux/install-update, and the packaging that puts both in the .deb. The helper runs here
 * as this account, with apt-get and dpkg-deb stood in for on the PATH, so nothing is installed.
 */
import fc from 'fast-check'
import { EventEmitter } from 'node:events'
import { type ChildProcess, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Release } from './feed.ts'
import { DEB_UPDATER, installerFor, PKEXEC } from './installers.ts'

const desktop = join(import.meta.dirname, '..', '..')
const helper = join(desktop, 'resources', 'linux', 'install-update')
const policy = join(desktop, 'resources', 'linux', 'com.etherpk.app.update.policy')
const runs = Number(process.env.UPDATE_FUZZ_RUNS ?? 300)

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'etherpk-deb-updater-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

const sha512 = (bytes: Buffer | string) => createHash('sha512').update(bytes).digest('hex')
const release = (bytes: string): Release => ({
    version: '1.1.0', url: 'https://downloads.example/EtherPK-linux-x64.deb', sha512: sha512(bytes), size: bytes.length, minimumVersion: '1.0.0', page: 'https://downloads.example/',
})

describe('the .deb installer', () => {
    function world(exit: number | 'error' = 0, closes = true) {
        const did: string[] = []
        const spawned: string[][] = []
        const life = { closeAll: async () => { did.push('close'); return closes }, reopen: () => did.push('reopen'), quit: () => did.push('quit'), relaunch: (path: string) => did.push(`relaunch ${path}`) }
        const spawner = (command: string, args: string[]) => {
            spawned.push([command, ...args])
            const child = new EventEmitter() as unknown as ChildProcess
            setTimeout(() => (exit === 'error' ? child.emit('error', new Error('ENOENT')) : child.emit('exit', exit)), 0)
            return child
        }
        return { did, spawned, life, spawner }
    }

    it('installs only where pkexec and the updater are both there', async () => {
        for (const [present, installs] of [[[PKEXEC, DEB_UPDATER], true], [[PKEXEC], false], [[DEB_UPDATER], false], [[], false]] as const) {
            const { life, spawner } = world()
            const installer = await installerFor('linux-x64-deb', {}, life, spawner, async (path) => (present as readonly string[]).includes(path))
            expect(installer.installs).toBe(installs)
        }
    })

    it('closes the windows, runs the updater as root with the checked hash, and starts the new version', async () => {
        const { did, spawned, life, spawner } = world(0)
        const installer = await installerFor('linux-x64-deb', {}, life, spawner, async () => true)
        expect(await installer.install('/home/someone/.config/EtherPK/updates/a.bin', release('new'))).toBe(true)
        expect(spawned).toEqual([[PKEXEC, DEB_UPDATER, '/home/someone/.config/EtherPK/updates/a.bin', sha512('new')]])
        expect(did).toEqual(['close', 'relaunch /opt/EtherPK/etherpk', 'quit'])
    })

    it('opens a window again and waits when the person closes the password question', async () => {
        const { did, life, spawner } = world(126)
        const installer = await installerFor('linux-x64-deb', {}, life, spawner, async () => true)
        expect(await installer.install('/x.bin', release('new'))).toBe(false)
        expect(did).toEqual(['close', 'reopen'])
    })

    for (const exit of [1, 3, 127, 'error'] as const) {
        it(`opens a window again and fails when the updater does (${exit})`, async () => {
            const { did, life, spawner } = world(exit)
            const installer = await installerFor('linux-x64-deb', {}, life, spawner, async () => true)
            await expect(installer.install('/x.bin', release('new'))).rejects.toThrow()
            expect(did).toEqual(['close', 'reopen'])
        })
    }

    it('runs nothing while a window keeps unsaved work', async () => {
        const { did, spawned, life, spawner } = world(0, false)
        const installer = await installerFor('linux-x64-deb', {}, life, spawner, async () => true)
        expect(await installer.install('/x.bin', release('new'))).toBe(false)
        expect(spawned).toEqual([])
        expect(did).toEqual(['close'])
    })
})

describe.skipIf(process.platform === 'win32')('the root helper', () => {
    /** Runs the helper with apt-get and dpkg-deb stood in for. Returns its exit and what apt-get was given. */
    async function runHelper(args: string[], packageName = 'etherpk') {
        const bin = join(dir, 'bin')
        await rm(bin, { recursive: true, force: true })
        await import('node:fs/promises').then((fs) => fs.mkdir(bin))
        const log = join(dir, 'apt.log')
        await rm(log, { force: true })
        await writeFile(join(bin, 'apt-get'), `#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' "$last" > '${log}'\ncat "$last" >> '${log}'\n`)
        await writeFile(join(bin, 'dpkg-deb'), `#!/bin/sh\necho ${packageName}\n`)
        await chmod(join(bin, 'apt-get'), 0o755)
        await chmod(join(bin, 'dpkg-deb'), 0o755)
        const run = spawnSync('sh', [helper, ...args], { env: { PATH: `${bin}:/usr/bin:/bin:${process.env.PATH}` }, encoding: 'utf8' })
        const apt = await readFile(log, 'utf8').catch(() => null)
        return { status: run.status, apt: apt === null ? null : { path: apt.split('\n')[0], content: apt.split('\n').slice(1).join('\n') } }
    }

    it('installs a root-owned copy of the checked file, never the download itself', async () => {
        const downloaded = join(dir, 'download.bin')
        await writeFile(downloaded, 'the new deb')
        const { status, apt } = await runHelper([downloaded, sha512('the new deb')])
        expect(status).toBe(0)
        expect(apt!.content).toBe('the new deb')
        expect(apt!.path).not.toBe(downloaded)
    })

    it('refuses wrong arguments, another file and another package, and installs nothing', async () => {
        const downloaded = join(dir, 'download.bin')
        await writeFile(downloaded, 'the new deb')
        const cases: [string[], number, string?][] = [
            [[downloaded], 2],
            [[downloaded, 'ab'], 2],
            [[downloaded, sha512('the new deb').toUpperCase()], 2],
            [[downloaded, `${sha512('the new deb')}; true`], 2],
            [[join(dir, 'missing.bin'), sha512('the new deb')], 2],
            [[downloaded, sha512('another deb')], 3],
            [[downloaded, sha512('the new deb')], 4, 'something-else'],
        ]
        for (const [args, expected, packageName] of cases) {
            const { status, apt } = await runHelper(args, packageName)
            expect({ args, status }).toEqual({ args, status: expected })
            expect(apt).toBe(null)
        }
    })

    it('property: apt is run exactly when the file is the one whose hash was given', async () => {
        await fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 64 }), fc.uint8Array({ maxLength: 64 }), fc.boolean(), async (named, other, same) => {
            const served = Buffer.from(same ? named : other)
            const downloaded = join(dir, 'download.bin')
            await writeFile(downloaded, served)
            const { status, apt } = await runHelper([downloaded, sha512(Buffer.from(named))])
            const matches = served.equals(Buffer.from(named))
            expect(status).toBe(matches ? 0 : 3)
            expect(apt !== null).toBe(matches)
        }), { seed: 20261211, numRuns: Math.min(runs, 60) })
    })
})

describe('the packaging', () => {
    it('puts the helper and its polkit action in the .deb, where the app and pkexec look', async () => {
        const config = createRequire(import.meta.url)(join(desktop, 'electron-builder.config.cjs'))
        const mapped = Object.fromEntries((config.deb.fpm as string[]).map((entry) => entry.split('=')))
        expect(mapped[helper]).toBe(DEB_UPDATER)
        expect(mapped[policy]).toBe('/usr/share/polkit-1/actions/com.etherpk.app.update.policy')
        expect(await readFile(policy, 'utf8')).toContain(`<annotate key="org.freedesktop.policykit.exec.path">${DEB_UPDATER}</annotate>`)
        if (process.platform !== 'win32') expect((await stat(helper)).mode & 0o755).toBe(0o755)
    })
})
