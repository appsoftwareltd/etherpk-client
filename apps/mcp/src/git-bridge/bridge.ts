/**
 * A running [[Git Bridge]], put together from its parts: the folders it was started for, what the
 * person approved of them, the pairing and the listener. The command line (command.ts) gives it a
 * terminal, and a test gives it one of its own.
 */
import type { GitArgs } from './command'
import { createApprovals } from './approvals'
import { type Folder, type GitOptions, type Repository, contextOf, readFolders, repositoryOf, rootsOf } from './folders'
import { OperationError } from './errors'
import { type Snapshot, forTerminal, snapshot } from './guard'
import { isLimited } from './limit'
import { createOperations } from './operations'
import type { Marks } from './mark'
import { createPairing, showCode } from './pairing'
import type { GitProcesses } from './run-git'
import { startServer } from './server'
import type { BridgeState } from './state'

/** The transports a fetch, a pull or a push may use. */
const PROTOCOLS = 'https:ssh'

export class PortInUse extends Error {}

export interface BridgeOptions {
    args: GitArgs
    state: BridgeState
    /** The Git to run, given the folders no program may come from. Throws with the sentence the terminal shows. */
    program(roots: readonly string[]): Promise<string>
    processes: GitProcesses
    /** A line for the person, in the terminal. */
    print(line: string): void
    /** Whether the person can answer there. */
    interactive: boolean
    /** The time, for the pause between two questions. */
    now?(): number
    /** Other transports than the Git Bridge's own, for a test whose remote is a folder. */
    protocols?: string
    /** The marks that prove which folder a browser has open, for a test whose browser has a copy of the folder. */
    marks?: Marks
}

export interface Bridge {
    port: number
    folders: readonly Folder[]
    /** A line the person typed. */
    said(line: string): Promise<void>
    /** End what runs and stop listening. */
    close(): Promise<void>
}

/** A folder as the terminal lists it: whether hooks are on, and how much of its repository it has. */
export function describeFolder(folder: Folder, repository: Pick<Repository, 'top' | 'prefix'> | null): string {
    const inside = repository === null || repository.prefix === '' ? null : repository.top
    const notes = [folder.hooks ? 'hooks on' : '', inside === null ? '' : isLimited(folder, repository!) ? `limited to this folder of ${inside}` : `with the whole of ${inside}`].filter((note) => note !== '')
    return forTerminal(`${folder.path}${notes.length === 0 ? '' : ` (${notes.join(', ')})`}`)
}

/** Why a folder's repository cannot be used, as the terminal says it. */
function unusable(error: unknown): string {
    if (error instanceof OperationError && error.code === 'other-repository') return '    The .git of this folder names files in another place, so nothing runs here.'
    return `    Git could not read the repository: ${forTerminal(error instanceof Error ? error.message : String(error))}`
}

export async function startBridge({ args, state, program, processes, print, interactive, now: clock, protocols = PROTOCOLS, marks }: BridgeOptions): Promise<Bridge> {
    const folders = await readFolders(args.folders, args)
    const roots = rootsOf(folders)
    const options: GitOptions = { program: await program(roots), protocols, noHooksDir: state.noHooksDir, roots, processes }
    const approvals = createApprovals(state, { print, interactive, now: clock })
    const numbered = (folder: Folder, line: string) => (folders.length === 1 ? line : `${folder.number}. ${line}`)

    for (const folder of folders) {
        let repository: Repository | null = null
        let now: Snapshot | null = null
        try {
            repository = await repositoryOf(folder, options)
            if (repository) now = await snapshot(contextOf(folder, repository, options), repository, folder.hooks)
        } catch (error) {
            // Not "no repository": a folder with one that cannot be read has had no approval.
            print(numbered(folder, describeFolder(folder, null)))
            print(unusable(error))
            continue
        }
        print(numbered(folder, describeFolder(folder, repository)))
        if (now === null) print('    Not a Git repository yet.')
        await approvals.start(folder, now)
    }

    const pairing = createPairing(state)
    const operations = createOperations({
        ...options,
        approved: (folder, now) => approvals.check(folder, now),
        rebases: state,
        log: (line) => {
            print(line)
            state.log(line)
        },
        print,
    })
    const server = await startServer({
        port: args.port,
        origins: new Set(args.origins),
        folders,
        pairing,
        operations,
        marks,
        onPaired: () => print('A browser is paired.'),
        onRefused: (why) => print(`Refused ${forTerminal(why)}.`),
        onLeftOut: (folder, why) => print(`${forTerminal(folder.path)} could not be read, so no browser is shown it: ${forTerminal(why.message)}`),
    }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') throw new PortInUse()
        throw error
    })

    const printCode = () => print(`\nCode to enter in EtherPK: ${showCode(pairing.start())}   (works once, for five minutes)`)
    print(`\nThe Git Bridge is running on port ${server.port}. Press Ctrl+C to stop it.`)
    if (state.hashes().length === 0) printCode()
    else print('Type "pair" and press Enter for a code to pair another browser.')

    return {
        port: server.port,
        folders,
        async said(line) {
            const said = line.trim().toLowerCase()
            if (said === 'pair') return printCode()
            const approve = /^approve(?:\s+(\d+))?$/.exec(said)
            if (!approve) return
            if (approve[1] === undefined) print('Type "approve" and the number shown with the change.')
            else print((await approvals.approve(Number(approve[1]))) ? 'Approved.' : `No change numbered ${approve[1]} is waiting to be approved.`)
        },
        async close() {
            await server.close()
            await processes.stop()
        },
    }
}
