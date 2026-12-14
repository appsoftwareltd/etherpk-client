/**
 * What the [[Git Bridge]] keeps between runs: the hashes of the tokens it gave, what the person
 * approved of each folder, and each rebase it left stopped. One file, readable by this user alone,
 * beside its log.
 *
 * It has nothing to do with the account: no Sync Server, no Agent Token and no key is read here.
 *
 * Two Git Bridges can run at once, on two ports, and `unpair` runs beside them. So what is kept is
 * read each time it is asked for, and changed by reading it, changing it and writing it under a lock.
 */
import { appendFileSync, chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { withFileLock } from '../file-lock'
import type { ApprovalStore } from './approvals'
import type { Approval } from './guard'
import type { TokenStore } from './pairing'

/** Raised when what is kept changes shape. What is of another shape is not read, and not taken for nothing. */
const VERSION = 2

interface Kept {
    version: number
    tokens: string[]
    /** By folder. Null for a folder that had no repository. */
    approved: Record<string, Approval | null>
    /** The folder each path the person typed led to. */
    places: Record<string, string>
    /** The fingerprint of the rebase the Git Bridge left stopped, by Git directory. */
    stopped: Record<string, string>
}

export interface StoppedRebases {
    stopped(gitDir: string): string | null
    setStopped(gitDir: string, fingerprint: string | null): Promise<void>
}

export interface BridgeState extends TokenStore, ApprovalStore, StoppedRebases {
    /** An empty directory, named as the hooks directory where hooks are off. */
    noHooksDir: string
    /** Answers how many there were. */
    forgetTokens(): Promise<number>
    log(line: string): void
}

export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
    const override = env.ETHERPK_GIT_BRIDGE_DIR?.trim()
    if (override) return override
    return join(env.XDG_STATE_HOME?.trim() || join(homedir(), '.local', 'state'), 'etherpk', 'git-bridge')
}

const record = (value: unknown): Record<string, never> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, never>) : {})

function parse(text: string): Kept {
    const read = record(JSON.parse(text))
    if (read.version !== VERSION) throw new Error('another version')
    const tokens: unknown = read.tokens
    return {
        version: VERSION,
        tokens: Array.isArray(tokens) ? tokens.filter((token) => typeof token === 'string') : [],
        approved: record(read.approved),
        places: record(read.places),
        stopped: record(read.stopped),
    }
}

export function openState(dir: string): BridgeState {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    const noHooksDir = join(dir, 'no-hooks')
    mkdirSync(noHooksDir, { recursive: true, mode: 0o700 })
    const path = join(dir, 'state.json')

    function kept(): Kept {
        let text: string
        try {
            text = readFileSync(path, 'utf8')
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: VERSION, tokens: [], approved: {}, places: {}, stopped: {} }
            throw error
        }
        try {
            return parse(text)
        } catch {
            // Taken for a first run, it would approve every folder again without asking.
            throw new Error(`${path} could not be read. To pair every browser and approve every folder again, delete that file.`)
        }
    }

    const change = <T>(work: (kept: Kept) => T): Promise<T> =>
        withFileLock(path, async () => {
            const now = kept()
            const answer = work(now)
            const temporary = `${path}.${process.pid}`
            writeFileSync(temporary, JSON.stringify(now, null, 2), { mode: 0o600 })
            renameSync(temporary, path)
            return answer
        })

    // Said when the Git Bridge starts, not at the first request.
    kept()
    return {
        noHooksDir,
        hashes: () => kept().tokens,
        add: (hash) => change((now) => void now.tokens.push(hash)),
        forgetTokens: () => change((now) => now.tokens.splice(0).length),
        approval(folder) {
            const { approved } = kept()
            return Object.hasOwn(approved, folder) ? approved[folder] : undefined
        },
        approve: (folder, approval) => change((now) => void (now.approved = { ...now.approved, [folder]: approval })),
        place(typed) {
            const { places } = kept()
            return Object.hasOwn(places, typed) ? places[typed] : null
        },
        setPlace: (typed, folder) => change((now) => void (now.places = { ...now.places, [typed]: folder })),
        stopped(gitDir) {
            const { stopped } = kept()
            return Object.hasOwn(stopped, gitDir) ? stopped[gitDir] : null
        },
        setStopped: (gitDir, fingerprint) =>
            change((now) => {
                const { [gitDir]: _before, ...others } = now.stopped
                now.stopped = fingerprint === null ? others : { ...others, [gitDir]: fingerprint }
            }),
        log(line) {
            appendFileSync(join(dir, 'git-bridge.log'), `${line}\n`, { mode: 0o600 })
        },
    }
}
