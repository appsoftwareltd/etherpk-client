/**
 * `etherpk-mcp git`: the [[Git Bridge]]'s command line (ADR 0201, ADR 0202).
 *
 *   etherpk-mcp git <folder>... [--hooks <folder>]... [--whole-repository <folder>]... [--origin <url>]... [--port <n>]
 *   etherpk-mcp git unpair
 *
 * An entry of its own, not a command of main.ts: the process that listens for a browser loads
 * nothing of the account (entry-point.test.ts).
 */
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

import { GIT_BRIDGE_PORT } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { PortInUse, startBridge } from './bridge'
import { GitProcesses, findGit, runGit } from './run-git'
import { defaultStateDir, openState } from './state'

/** Where the Client is served. Another Client's origin is added with --origin. */
const CLIENT_ORIGIN = 'https://app.etherpk.com'
const CMD = /[\\/]_npx[\\/]/.test(process.argv[1] ?? '') ? 'npx @appsoftwareltd/etherpk-mcp' : 'etherpk-mcp'

export const GIT_USAGE = `etherpk-mcp git - EtherPK Git Bridge: lets EtherPK in your browser run Git in folders you name

  ${CMD} git <folder>... [--hooks <folder>]... [--whole-repository <folder>]...
      [--origin <url>]... [--port <number>]
      Start the Git Bridge for these folders, and no others. The Git Bridge prints a code to enter
      in EtherPK's Git view, and runs until you press Ctrl+C. Start the Git Bridge when you want
      EtherPK to commit, switch branch, pull or push, and stop the Git Bridge when you have finished.
      The Git Bridge is part of the EtherPK Headless Client and runs on its own. The Git Bridge
      needs no login and no agent, and does not use your account or Encryption Keys.
      While the Git Bridge runs, EtherPK can run Git as you in those folders, with your keys and
      sign-ins.
      --hooks <folder>   Serve this folder with its Git hooks on. A hook runs programs from the
                         folder, which EtherPK can edit, so this option lets EtherPK run programs
                         there. Without this option, an operation that would run a hook is
                         refused and says so.
      --whole-repository <folder>
                         Serve this folder with the whole of its repository. Without this option,
                         EtherPK can change only the files in the folder, and cannot switch branch
                         or pull.
      --origin <url>     Also accept EtherPK from this address, for a Client you host yourself.
      --port <number>    Listen on another port (${GIT_BRIDGE_PORT} by default).
  ${CMD} git unpair
      Forget every browser that was paired. Each browser then needs a new code.
`

function fail(message: string): never {
    console.error(message)
    process.exit(1)
}

/** An origin as a browser sends it, or the sentence saying why it is not one. */
export function readOrigin(value: string): string {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new Error(`${value} is not a web address. Write the address as https://notes.example.com.`)
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost')
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error(`${value} must start with https://, unless it is on this device.`)
    return url.origin
}

export interface GitArgs {
    folders: string[]
    hooks: string[]
    whole: string[]
    origins: string[]
    port: number
}

export function readArgs(argv: readonly string[]): GitArgs | 'help' | 'unpair' {
    const { values, positionals } = parseArgs({
        args: [...argv],
        allowPositionals: true,
        options: {
            hooks: { type: 'string', multiple: true },
            'whole-repository': { type: 'string', multiple: true },
            origin: { type: 'string', multiple: true },
            port: { type: 'string' },
            help: { type: 'boolean', short: 'h' },
        },
    })
    const hooks = values.hooks ?? []
    const whole = values['whole-repository'] ?? []
    if (positionals.length === 1 && positionals[0] === 'unpair') return 'unpair'
    if (values.help || positionals.length + hooks.length + whole.length === 0) return 'help'
    const port = values.port === undefined ? GIT_BRIDGE_PORT : Number(values.port)
    if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw new Error('--port must be a number from 1024 to 65535.')
    return { folders: positionals, hooks, whole, origins: [CLIENT_ORIGIN, ...(values.origin ?? []).map(readOrigin)], port }
}

/** Why there is no Git to run. `inside` is one that a folder being served holds. */
export function gitMissing(inside: string | null): string {
    if (inside === null) return 'Git was not found on this device. Install Git, then start the Git Bridge again.'
    return `The only Git found on this device, ${inside}, is in a folder you named or in the repository around that folder. EtherPK can change that folder, so the Git Bridge does not run programs from there. Name a folder that does not hold Git.`
}

/** The oldest Git with every option the Git Bridge passes. */
const OLDEST_GIT = [2, 26] as const

/** What to say of the installed Git, or null when it will do. */
export function gitProblem(version: string): string | null {
    const found = /^git version (\d+)\.(\d+)/.exec(version)
    if (!found) return `Git could not be started: ${version.trim()}`
    const [major, minor] = [Number(found[1]), Number(found[2])]
    if (major > OLDEST_GIT[0] || (major === OLDEST_GIT[0] && minor >= OLDEST_GIT[1])) return null
    return `The Git Bridge needs Git ${OLDEST_GIT.join('.')} or later, and this device has Git ${major}.${minor}. Install a later Git, then start the Git Bridge again.`
}

async function main(): Promise<void> {
    const args = readArgs(process.argv.slice(3))
    if (args === 'help') return console.log(GIT_USAGE)
    const state = openState(defaultStateDir())
    if (args === 'unpair') return console.log((await state.forgetTokens()) === 0 ? 'No browser was paired.' : 'Every paired browser is forgotten.')

    const processes = new GitProcesses()
    const program = async (roots: readonly string[]): Promise<string> => {
        const found = findGit(roots)
        if (found === null) fail(gitMissing(findGit([])))
        const version = await runGit({ program: found, protocols: '', processes, cwd: dirname(found), noHooksDir: state.noHooksDir, repository: null, hooksTurnedOff: [], roots: [] }, { args: ['--version'] })
        const problem = gitProblem(version.code === 0 ? version.stdout.toString('utf8') : version.stderr)
        if (problem !== null) fail(problem)
        return found
    }

    const bridge = await startBridge({ args, state, program, processes, print: (line) => console.log(line), interactive: process.stdin.isTTY === true }).catch((error: unknown) => {
        if (error instanceof PortInUse) fail(`Port ${args.port} is in use, perhaps by a Git Bridge that is already running. Stop that Git Bridge, or choose another port with --port.`)
        throw error
    })
    if (process.stdin.isTTY) createInterface({ input: process.stdin }).on('line', (line) => void bridge.said(line).catch((error: Error) => console.error(`etherpk-mcp git: ${error.message}`)))
    let stopping = false
    const stop = () => {
        // Pressed again, it does not wait for Git to end.
        if (stopping) process.exit(1)
        stopping = true
        void bridge.close().finally(() => process.exit(0))
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
}

/** Run by the bundle's entry (main.ts), never by importing this module. */
export function runGitCommand(): void {
    main().catch((error: unknown) => fail(`etherpk-mcp git: ${error instanceof Error ? error.message : String(error)}`))
}
