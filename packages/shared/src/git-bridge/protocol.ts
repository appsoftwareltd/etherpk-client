/**
 * What the Client and the [[Git Bridge]] say to each other over a loopback WebSocket (ADR 0201,
 * ADR 0202). Both sides check every message against these schemas, so a message that is not one
 * of these is refused rather than interpreted.
 *
 * A request names an operation and its values. It never holds a command line, and it names a
 * folder by the id the Git Bridge gave it, never by a path on the device.
 */
import { z } from 'zod'

import { gitBlobSchema, gitCommitDetailsSchema, gitLogSchema, gitStatusSchema } from './model'

/** Raised when a message changes shape. The Git Bridge refuses a Client that speaks another. */
export const GIT_BRIDGE_PROTOCOL = 2

/** Where the Git Bridge listens unless it is told otherwise. */
export const GIT_BRIDGE_PORT = 47_180

/** The longest message either side accepts, in bytes. */
export const GIT_BRIDGE_MAX_MESSAGE = 32 * 1024 * 1024

/** The most paths one request names. A longer selection is sent as more than one request. */
export const GIT_BRIDGE_MAX_PATHS = 2_000

/** Letters and digits that are not read as one another, so a code can be typed from a terminal. */
export const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const PAIRING_CODE_LENGTH = 8

/** A code as a person types it, reduced to what is compared: no spaces or hyphens, in capitals. */
export function normalisePairingCode(typed: string): string {
    return typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

// --- the handshake ------------------------------------------------------------------------------
//
// The token never crosses the socket (ADR 0202, decision 3). Any program on the device can listen on
// the port while the Git Bridge is stopped, so each side proves it holds the token without sending
// it, and the Client tells nothing to a listener that cannot prove it:
//
// 1. The Git Bridge opens with a challenge: a nonce of its own.
// 2. The Client answers with a nonce of its own and a proof made with the token's key, the port it
//    connected to and both nonces. Or, the first time, with the pairing code.
// 3. The Git Bridge answers with a proof of its own, made the same way, which the Client checks
//    before it believes anything the Git Bridge says.
//
// The port is in both proofs, so a program on another port cannot pass the Client's proof on to a
// Git Bridge on this one.

export const challengeSchema = z.object({ type: z.literal('challenge'), protocol: z.number().int(), nonce: z.string().min(16).max(100) })
export type Challenge = z.infer<typeof challengeSchema>

const nonce = z.string().min(16).max(100)
const proof = z.string().regex(/^[0-9a-f]{64}$/)

export const helloSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('hello'), protocol: z.number().int(), nonce, proof }),
    z.object({ type: z.literal('pair'), protocol: z.number().int(), code: z.string().min(1).max(40) }),
])
export type Hello = z.infer<typeof helloSchema>

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

/** The key a token is proved with: SHA-256 of the token, hex. The Git Bridge keeps this, never the token. */
export async function tokenKey(token: string): Promise<string> {
    return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
}

/** A nonce: 32 random bytes, base64url. */
export function newNonce(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** HMAC-SHA-256, keyed by `key` (`tokenKey`), of who is proving, the port and both nonces. Hex. */
export async function handshakeProof(key: string, role: 'client' | 'bridge', port: number, bridgeNonce: string, clientNonce: string): Promise<string> {
    const secret = await crypto.subtle.importKey('raw', unhex(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    return hex(await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(`etherpk-git-bridge ${role}\n${port}\n${bridgeNonce}\n${clientNonce}`)))
}

/**
 * What a folder holds, as both sides can see it: the Client has a handle and no path, so it finds
 * the folder it has open by comparing these.
 */
export const folderProbeSchema = z.object({
    /** SHA-256 of the sorted names at the top of the folder. */
    names: z.string(),
    /** SHA-256 of up to five small files at the top of the folder, by name. */
    files: z.record(z.string(), z.string()),
})
export type FolderProbe = z.infer<typeof folderProbeSchema>

export const servedFolderSchema = z.object({
    id: z.string(),
    name: z.string(),
    hooks: z.boolean(),
    probe: folderProbeSchema,
    /**
     * Set only when another served folder looks the same from a browser (ADR 0202): the name of the
     * folder it is in, so a person can choose between the two.
     */
    parent: z.string().nullable(),
    /** Where the terminal lists it, from 1. */
    number: z.number().int().positive(),
})
export type ServedFolder = z.infer<typeof servedFolderSchema>

export const refusals = ['token', 'code', 'code-expired', 'protocol'] as const
export type Refusal = (typeof refusals)[number]

export const welcomeSchema = z.discriminatedUnion('type', [
    /** `proof` is the Git Bridge's (`handshakeProof` with role `bridge`). */
    z.object({ type: z.literal('welcome'), folders: z.array(servedFolderSchema), proof }),
    z.object({ type: z.literal('paired'), token: z.string(), folders: z.array(servedFolderSchema) }),
    z.object({ type: z.literal('refused'), reason: z.enum(refusals) }),
])
export type Welcome = z.infer<typeof welcomeSchema>

// --- values a request carries -------------------------------------------------------------------

/**
 * A path in the repository. Never absolute, never out of it, never Git's own directory, and never
 * one Git could read as an option. A backslash and a leading `C:` are letters of a name, except to
 * a Git Bridge on Windows (`isWindowsSafePath`).
 */
export function isRepositoryPath(path: string): boolean {
    if (path === '' || path.includes('\0') || path.startsWith('/') || path.endsWith('/')) return false
    return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

/** Whether Windows reads the path as one inside the repository: a backslash separates names there, and a drive letter leaves it. */
export const isWindowsSafePath = (path: string): boolean => !path.includes('\\') && !/^[A-Za-z]:/.test(path)

/** A branch name as `git check-ref-format --branch` has it, and none that Git could read as an option. */
export function isBranchName(name: string): boolean {
    if (name === '' || name.length > 200 || name === '@' || name === 'HEAD' || name.startsWith('-')) return false
    if (/[\p{Cc} ~^:?*[\\]/u.test(name) || name.includes('..') || name.includes('@{') || name.endsWith('.')) return false
    return name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}

const folder = z.string().min(1).max(64)
const path = z.string().max(4_096).refine(isRepositoryPath, 'not a path in the repository')
const paths = z.array(path).min(1).max(GIT_BRIDGE_MAX_PATHS)
const oid = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)
const branch = z.string().refine(isBranchName, 'not a branch name')
const message = z.string().min(1).max(100_000).refine((text) => text.trim() !== '' && !text.includes('\0'), 'an empty message')

// --- requests -----------------------------------------------------------------------------------

/** Operations that change nothing. */
export const readRequests = [
    z.object({ op: z.literal('status'), folder, ignored: z.boolean() }),
    z.object({ op: z.literal('log'), folder, limit: z.number().int().min(1).max(100_000) }),
    z.object({ op: z.literal('commit-details'), folder, oid, parent: oid.nullable() }),
    /** A file's content: at a commit, or `index` for what is staged. */
    z.object({ op: z.literal('blob'), folder, rev: z.union([z.literal('index'), z.literal('HEAD'), oid]), path }),
    z.object({ op: z.literal('branches'), folder }),
    /**
     * Prove the folder the Client has open is this one, and not a copy that looks the same: the Git
     * Bridge writes a value into a file of its own in the folder, which the Client reads through its
     * handle, then `unmark` takes the file away.
     */
    z.object({ op: z.literal('mark'), folder }),
    z.object({ op: z.literal('unmark'), folder }),
] as const

/** Operations that change the repository, its folder or its remote. */
export const writeRequests = [
    z.object({ op: z.literal('stage'), folder, paths }),
    z.object({ op: z.literal('unstage'), folder, paths }),
    /** Put tracked files back as they are in the index, and delete untracked ones. */
    z.object({ op: z.literal('discard'), folder, tracked: z.array(path).max(GIT_BRIDGE_MAX_PATHS), untracked: z.array(path).max(GIT_BRIDGE_MAX_PATHS) }),
    z.object({ op: z.literal('commit'), folder, message }),
    z.object({ op: z.literal('amend'), folder, message: message.nullable() }),
    z.object({ op: z.literal('switch'), folder, branch }),
    z.object({ op: z.literal('create-branch'), folder, branch }),
    z.object({ op: z.literal('fetch'), folder }),
    z.object({ op: z.literal('pull'), folder }),
    z.object({ op: z.literal('push'), folder }),
    z.object({ op: z.literal('continue'), folder }),
    z.object({ op: z.literal('abort'), folder }),
] as const

export const gitRequestSchema = z.discriminatedUnion('op', [...readRequests, ...writeRequests])
export type GitRequest = z.infer<typeof gitRequestSchema>
export type GitOp = GitRequest['op']

const WRITES = new Set<string>(writeRequests.map((schema) => schema.shape.op.value))
export const isWrite = (op: GitOp): boolean => WRITES.has(op)

export const requestEnvelopeSchema = z.object({ id: z.number().int().nonnegative(), request: gitRequestSchema })
export type RequestEnvelope = z.infer<typeof requestEnvelopeSchema>

// --- answers ------------------------------------------------------------------------------------

export const gitBranchesSchema = z.object({ current: z.string().nullable(), names: z.array(z.string()) })

/** What each operation answers with. A write answers with nothing: the Client reads the status again. */
export const gitResultSchemas = {
    status: gitStatusSchema,
    log: gitLogSchema,
    'commit-details': gitCommitDetailsSchema,
    blob: gitBlobSchema,
    branches: gitBranchesSchema,
    /** `path` is the file's, from the top of the folder, and `value` what it holds. */
    mark: z.object({ path: z.enum(['.git/etherpk-folder-check', '.etherpk-folder-check']), value: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
} as const

export type GitResult<O extends GitOp> = O extends keyof typeof gitResultSchemas ? z.infer<(typeof gitResultSchemas)[O]> : null

/** Why an operation was refused or failed. The Client has words for each (its `git/errors.ts`). */
export const gitErrorCodes = [
    'bad-request',
    'unknown-folder',
    'no-repository',
    /** The folder's `.git` names files in another place. */
    'other-repository',
    /** A repository inside this one has settings that could run a program, or is kept elsewhere. `names` holds its path. */
    'nested-repository',
    /** The folder is not there any more, or cannot be opened. */
    'folder-missing',
    'not-approved',
    /** The folder's Git settings or hooks changed while a write was checked or ran, and the Git Bridge serves it no more until it starts again. */
    'withdrawn',
    'hooks-off',
    /** The request is for more than the folder, and the folder is limited (ADR 0241). */
    'limited',
    /** A commit would take files staged outside a limited folder. `count` says how many. */
    'staged-outside',
    /** The commit an amend replaces changed files outside a limited folder. */
    'amend-outside',
    /** A merge or a rebase is stopped, and to finish it is the whole repository's. */
    'operation-limited',
    'nothing-staged',
    'sign-in-needed',
    'push-refused',
    /** The branch follows one of another name, so where a push should go is the person's to say. `names` holds both. */
    'push-elsewhere',
    /** The person's settings say a push names no branch by itself (`push.default=nothing`). */
    'push-off',
    'no-upstream',
    'no-remote',
    'transport-refused',
    'would-overwrite',
    'branch-exists',
    'conflicts',
    'in-progress',
    'diverged',
    /** A rebase, or patches being applied, that the Git Bridge did not start, so a terminal must finish it. */
    'started-elsewhere',
    'identity-needed',
    'lock',
    'busy',
    'timeout',
    'git-missing',
    'failed',
] as const
export type GitErrorCode = (typeof gitErrorCodes)[number]

export const gitErrorSchema = z.object({
    code: z.enum(gitErrorCodes),
    /** Git's own words, or what the Git Bridge says. Shown as given. */
    detail: z.string(),
    /** The names the error is about: the files that would be overwritten, the hooks found. */
    names: z.array(z.string()),
    /** How many the error is about, where they are not named. */
    count: z.number().int().nullable(),
})
export type GitBridgeError = z.infer<typeof gitErrorSchema>

export const replyEnvelopeSchema = z.discriminatedUnion('ok', [
    z.object({ id: z.number().int(), ok: z.literal(true), result: z.unknown() }),
    z.object({ id: z.number().int(), ok: z.literal(false), error: gitErrorSchema }),
])
export type ReplyEnvelope = z.infer<typeof replyEnvelopeSchema>

// --- the folder probe ---------------------------------------------------------------------------

/** What a probe reads of a folder, whichever side is reading. */
export interface ProbeSource {
    /** The entries at the top of the folder, with each file's size. */
    entries(): Promise<Array<{ name: string; kind: 'file' | 'directory'; size: number }>>
    read(name: string): Promise<Uint8Array>
}

const PROBE_FILES = 5
const PROBE_FILE_LIMIT = 64 * 1024

async function sha256(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The same probe from both sides. Names are composed (NFC), because macOS can store them
 * decomposed, and a browser's swap file is left out, because it comes and goes.
 */
export async function probeFolder(source: ProbeSource): Promise<FolderProbe> {
    const entries = (await source.entries()).filter((entry) => !entry.name.endsWith('.crswap')).map((entry) => ({ ...entry, stored: entry.name, name: entry.name.normalize('NFC') }))
    entries.sort((a, b) => (a.name < b.name ? -1 : 1))
    const files: Record<string, string> = {}
    for (const entry of entries.filter((each) => each.kind === 'file' && each.size <= PROBE_FILE_LIMIT).slice(0, PROBE_FILES)) {
        // A file neither side may read says nothing, and is no reason to have no probe.
        const bytes = await source.read(entry.stored).catch(() => null)
        if (bytes !== null) files[entry.name] = await sha256(bytes)
    }
    return { names: await sha256(new TextEncoder().encode(entries.map((entry) => `${entry.kind}:${entry.name}`).join('\n'))), files }
}

/** Whether two probes are of one folder. */
export function sameProbe(a: FolderProbe, b: FolderProbe): boolean {
    const names = Object.keys(a.files)
    return a.names === b.names && names.length === Object.keys(b.files).length && names.every((name) => a.files[name] === b.files[name])
}
