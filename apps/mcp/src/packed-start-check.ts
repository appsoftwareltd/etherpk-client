/**
 * Installs a packed package where nothing else is installed and starts its command with
 * `--version`, the way the publish checks the Headless Client before npm gets it:
 *
 *   node apps/mcp/src/packed-start-check.ts <package.tgz>
 *
 * The install is pnpm's with hoisting off, which links a package's own `dependencies` beside it and
 * nothing more. npm hoists the dependencies of dependencies to the top of `node_modules`, and pnpm by
 * default hoists them into `node_modules/.pnpm/node_modules`; a bare import of a package the bundle
 * never listed still resolves from either. In this repository's workspace, under Yarn's Plug'n'Play
 * or under pnpm with `hoist=false` it does not, and the command fails at its first line. Starting it
 * from a strict install finds that before the version is published.
 *
 * Node runs this file as it is (type stripping), so it imports only Node's own modules.
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface PackedStart {
    ok: boolean
    /** The version the tarball's package.json carries. */
    expected: string
    /** What the command printed on stdout, trimmed. */
    printed: string
    /** Why it failed: the installer's or the command's error output. */
    detail?: string
}

interface Manifest {
    name: string
    version: string
    bin?: string | Record<string, string>
}

/** The package.json inside a tarball, read without unpacking it. */
function manifestOf(tarball: string): Manifest {
    return JSON.parse(execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' })) as Manifest
}

/** The file the package's command runs: its only `bin`, or the one named after the package. */
function binPath(manifest: Manifest): string {
    if (typeof manifest.bin === 'string') return manifest.bin
    const entries = Object.values(manifest.bin ?? {})
    if (entries.length !== 1) throw new Error(`${manifest.name} has ${entries.length} commands in "bin"; the start check runs a package with one.`)
    return entries[0]
}

export interface StartOptions {
    /** The pnpm command to install with. */
    pnpm?: string
    /** How long the install may take before the check stops it and fails. */
    installTimeoutMs?: number
}

/** Five minutes: a clean install of the Headless Client takes well under one on a CI runner. */
const INSTALL_TIMEOUT_MS = 300_000

/**
 * Installs `tarball` in a new, empty folder with pnpm, hoisting off, and runs its command with `--version`.
 * Each step has a time limit, so an install that never finishes fails the check with a reason
 * instead of holding the publish job until the runner stops it.
 */
export function startPackedPackage(tarball: string, { pnpm = 'pnpm', installTimeoutMs = INSTALL_TIMEOUT_MS }: StartOptions = {}): PackedStart {
    const path = resolve(tarball)
    const manifest = manifestOf(path)
    const expected = manifest.version
    const folder = mkdtempSync(join(tmpdir(), 'packed-start-'))
    try {
        writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'packed-start-check', private: true }))
        // --ignore-workspace: the temporary folder must never join a workspace above it.
        // hoist=false: no shared folder of every package installed, which a bare import could reach.
        const install = spawnSync(pnpm, ['add', '--ignore-workspace', '--config.hoist=false', path], {
            cwd: folder,
            encoding: 'utf8',
            timeout: installTimeoutMs,
            killSignal: 'SIGKILL',
        })
        const said = install.stderr || install.stdout
        if ((install.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
            return { ok: false, expected, printed: '', detail: `pnpm did not finish installing ${path} within ${installTimeoutMs / 1000} s, so the check stopped it.\n${said}` }
        }
        if (install.error) {
            return { ok: false, expected, printed: '', detail: `pnpm could not be started to install ${path}: ${install.error.message}` }
        }
        if (install.status !== 0) {
            return { ok: false, expected, printed: '', detail: `pnpm could not install ${path}:\n${said}` }
        }
        const command = join(folder, 'node_modules', manifest.name, binPath(manifest))
        const run = spawnSync(process.execPath, [command, '--version'], { cwd: folder, encoding: 'utf8', timeout: 60_000 })
        const printed = (run.stdout ?? '').trim()
        if (run.status === 0 && printed === expected) return { ok: true, expected, printed }
        return { ok: false, expected, printed, detail: run.error?.message ?? (run.stderr || `exit code ${run.status}`) }
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    const tarball = process.argv[2]
    if (!tarball) {
        process.stderr.write('Usage: node apps/mcp/src/packed-start-check.ts <package.tgz>\n')
        process.exit(2)
    }
    const result = startPackedPackage(tarball)
    if (result.ok) {
        process.stdout.write(`${tarball} starts from a clean, strict pnpm install and prints ${result.printed}.\n`)
    } else {
        process.stderr.write(
            `${tarball} did not start from a clean, strict pnpm install: it printed "${result.printed}", not "${result.expected}".\n\n${result.detail ?? ''}\n\n` +
                'A package its code imports is probably missing from "dependencies" in its package.json. ' +
                'Add it there, or keep the import out of the code the package bundles.\n',
        )
        process.exit(1)
    }
}
