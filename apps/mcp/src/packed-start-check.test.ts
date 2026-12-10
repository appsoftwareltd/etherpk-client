import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { startPackedPackage } from './packed-start-check'

/**
 * The check the publish runs on the packed Headless Client: install the tarball where nothing else
 * is installed, with pnpm and no hoisting, and start its command. These pack stand-in packages
 * whose dependencies are other local tarballs, so the install needs no registry.
 */
const scratch = mkdtempSync(join(tmpdir(), 'packed-start-check-test-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A tarball laid out as `npm pack` and `pnpm pack` lay one out: everything under `package/`. */
function packed(name: string, bin: string | null, dependencies: Record<string, string> = {}): string {
    const folder = join(scratch, name)
    mkdirSync(join(folder, 'package', 'bin'), { recursive: true })
    const manifest = { name: `stand-in-${name}`, version: '2.0.0', type: 'module', dependencies, ...(bin === null ? { main: './index.js' } : { bin: { 'stand-in': './bin/stand-in.js' } }) }
    writeFileSync(join(folder, 'package', 'package.json'), JSON.stringify(manifest))
    if (bin === null) writeFileSync(join(folder, 'package', 'index.js'), 'export const ok = true\n')
    else writeFileSync(join(folder, 'package', 'bin', 'stand-in.js'), bin)
    const tarball = join(scratch, `${name}.tgz`)
    execFileSync('tar', ['-czf', tarball, '-C', folder, 'package'])
    return tarball
}

describe('starting a packed package from a clean install', () => {
    it(
        'passes a package whose command prints its version',
        () => {
            const result = startPackedPackage(packed('starts', "console.log('2.0.0')\n"))
            expect(result).toMatchObject({ ok: true, expected: '2.0.0', printed: '2.0.0' })
        },
        120_000,
    )

    it(
        'fails a package whose command imports a package it does not list, with what Node said',
        () => {
            const result = startPackedPackage(packed('unlisted', "import 'a-package-nobody-listed'\nconsole.log('2.0.0')\n"))
            expect(result.ok).toBe(false)
            expect(result.detail).toMatch(/a-package-nobody-listed/)
        },
        120_000,
    )

    it(
        "fails a package whose command imports a dependency's own dependency, which only a hoisting install would let it reach",
        () => {
            const deep = packed('deep', null)
            const middle = packed('middle', null, { 'stand-in-deep': `file:${deep}` })
            const result = startPackedPackage(packed('reaches-past', "import 'stand-in-deep'\nconsole.log('2.0.0')\n", { 'stand-in-middle': `file:${middle}` }))
            expect(result.ok).toBe(false)
            expect(result.detail).toMatch(/stand-in-deep/)
        },
        120_000,
    )

    it(
        'fails a package whose command prints some other version',
        () => {
            const result = startPackedPackage(packed('other-version', "console.log('1.0.0')\n"))
            expect(result).toMatchObject({ ok: false, expected: '2.0.0', printed: '1.0.0' })
        },
        120_000,
    )

    // In the publish job, an install that never finishes (a registry that stops answering) would
    // hold the job until the runner's own limit, and the check would never say why it stopped.
    it(
        'fails, naming the install, when the installer does not finish in time',
        () => {
            const hangs = join(scratch, 'hanging-pnpm')
            // The sleep outlives the shell the timeout stops, as a process an installer started
            // can; the check must still return on time.
            writeFileSync(hangs, '#!/bin/sh\nsleep 30\n')
            chmodSync(hangs, 0o755)
            const started = Date.now()
            const result = startPackedPackage(packed('slow-install', "console.log('2.0.0')\n"), { pnpm: hangs, installTimeoutMs: 500 })
            expect(Date.now() - started).toBeLessThan(10_000)
            expect(result.ok).toBe(false)
            expect(result.detail).toMatch(/did not finish installing/)
        },
        20_000,
    )

    it('fails, naming pnpm, when pnpm cannot be started', () => {
        const result = startPackedPackage(packed('no-installer', "console.log('2.0.0')\n"), { pnpm: join(scratch, 'no-such-pnpm') })
        expect(result.ok).toBe(false)
        expect(result.detail).toMatch(/pnpm could not be started/)
    })
})
