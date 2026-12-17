/**
 * Devices that share one [[Protected Document]] through a CRDT text, for tests of what two of them
 * leave when each writes before hearing of the other. Test support, not a *.test.ts, so the
 * example tests and the property test share it. NOT production code.
 *
 * Each device is a `Y.Doc`, a stored document over its text that behaves as the Server Backend's
 * does (a local write tells no listener; a remote one tells them all), the wrapper under test, and
 * one editor listening to it. Nothing is sent until the test says so: `send` carries what one
 * device has written to another, which is a device that was offline, or asleep, catching up.
 *
 * The envelopes are real ones under a fixed key, since what breaks is how they are found in the
 * merged text. The clock is a counter every device shares, so a later act has a later time.
 */
import * as Y from 'yjs'

import {
    armourProtected,
    keyFingerprint,
    openProtected,
    resolveLastWriteWins,
    sealProtected,
    unarmourProtected,
} from '#lib/crypto/index.js'

import type { ChangeOrigin, EditorDocument, TextChange } from '../types'
import { CIPHER_FENCE_INFO, documentProtection } from './cipher-fence'
import { ProtectedEditorDocument } from './protected-document'

const REMOTE = Symbol('remote')
const KEY = new Uint8Array(32).fill(9)

export type DeviceStatus = 'locked' | 'masked' | 'unlocked'

export interface SyncDevice {
    readonly name: string
    readonly wrapped: ProtectedEditorDocument
    readonly status: DeviceStatus
    /** The shared text as this device holds it. */
    stored(): string
    /** What this device's editor shows: the text it mounted with, then each text it was told. */
    screen(): string
    /** The bodies this device was told another device's write replaced: unsaved here, or an envelope that lost. */
    readonly replaced: string[]
    /** Type at the end of the body, as its editor would. False when the body is not on screen. */
    type(words: string): boolean
    /** Replace the title in the frontmatter, as its editor would. False when there is none. */
    retitle(title: string): boolean
    /** Seal and write what was typed, as the settle timer does. */
    commit(): Promise<void>
    unlock(): Promise<void>
    lock(): Promise<void>
    /** The window loses attention: the body is hidden and what was typed is written. */
    mask(): Promise<void>
    /** Attention returns. */
    show(): Promise<void>
    /** Take everything `from` has written that this device has not had yet. */
    hear(from: SyncDevice): Promise<void>
    /** For `hear`: this device's writes, oldest first. */
    readonly written: readonly Uint8Array[]
}

export interface SyncRig {
    device(name: string): Promise<SyncDevice>
    /** A document protected on one device and heard by every device made so far. */
    seal(body: string, editedAt?: number): Promise<string>
    /** The body the stored text's surviving envelope holds, or null when it holds none. */
    winner(stored: string): Promise<string | null>
    now(): number
}

const fenceOf = (armoured: string) => [`\`\`\`${CIPHER_FENCE_INFO}`, armoured, '```'].join('\n')

/** Seals and decrypts not yet answered, across every rig: what `settled` waits out. */
let inFlight = 0

function tracked<T>(work: Promise<T>): Promise<T> {
    inFlight++
    return work.finally(() => inFlight--)
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Let everything started so far run to its end: each seal and decrypt answered, and what the
 * wrapper does with the answer done, which may start another.
 */
export async function settled(): Promise<void> {
    for (let quiet = 0; quiet < 3; ) {
        await turn()
        quiet = inFlight === 0 ? quiet + 1 : 0
    }
}

export async function syncRig(initial: { frontmatter?: string; body: string }): Promise<SyncRig> {
    const fingerprint = await keyFingerprint(KEY)
    let clock = 0
    const now = () => ++clock
    const seal = (body: string, editedAt?: number) =>
        tracked(sealProtected({ key: KEY, fingerprint, plaintext: body, writtenAt: editedAt ?? now() }).then(armourProtected))
    const open = (armoured: string) => {
        const envelope = resolveLastWriteWins(unarmourProtected(armoured))
        if (!envelope) return Promise.reject(new Error('no readable envelope'))
        return tracked(openProtected({ key: KEY, envelope }).then((opened) => opened.plaintext))
    }
    const origin = new Y.Doc()
    origin.getText('content').insert(0, (initial.frontmatter ?? '') + fenceOf(await seal(initial.body)))
    const start = Y.encodeStateAsUpdate(origin)

    return {
        now,
        seal,
        async winner(stored) {
            const [fence] = documentProtection(stored).fences
            return fence?.winner ? (await openProtected({ key: KEY, envelope: fence.winner })).plaintext : null
        },
        async device(name) {
            const ydoc = new Y.Doc()
            Y.applyUpdate(ydoc, start, REMOTE)
            const ytext = ydoc.getText('content')
            const written: Uint8Array[] = []
            ydoc.on('update', (update: Uint8Array, from: unknown) => {
                if (from !== REMOTE) written.push(update)
            })
            const heard = new Map<SyncDevice, number>()
            let status: DeviceStatus = 'locked'
            /** The key outlives the locked status by one flush, as the service's does. */
            let keyHeld = false
            const replaced: string[] = []

            const inner: EditorDocument = {
                id: name,
                getText: () => ytext.toString(),
                applyChange(change: TextChange, _origin: ChangeOrigin = 'editor') {
                    ydoc.transact(() => {
                        if (change.to > change.from) ytext.delete(change.from, change.to - change.from)
                        if (change.insert) ytext.insert(change.from, change.insert)
                    })
                },
                subscribe(listener) {
                    const handler = (_event: Y.YTextEvent, tx: Y.Transaction) => {
                        if (tx.origin === REMOTE) listener(ytext.toString())
                    }
                    ytext.observe(handler)
                    return () => ytext.unobserve(handler)
                },
            }
            const wrapped = new ProtectedEditorDocument(inner, {
                encrypt: async (plaintext, editedAt) => {
                    if (!keyHeld) throw new Error('locked')
                    return seal(plaintext, editedAt)
                },
                decryptEnvelope: async (armoured) => {
                    if (status !== 'unlocked') throw new Error('locked')
                    return open(armoured)
                },
                onTextReplaced: async (_target, { unsaved, envelopes }) => {
                    if (unsaved !== null) replaced.push(unsaved)
                    // Read as a version of it would be: the test holds the key whatever the device's lock.
                    for (const envelope of envelopes) replaced.push(await open(envelope))
                    return true
                },
                now: () => clock,
            })
            let screen = wrapped.getText()
            const hear = (text: string) => (screen = text)
            wrapped.subscribe(hear)
            const edit = (change: TextChange) => {
                clock++
                screen = screen.slice(0, change.from) + change.insert + screen.slice(change.to)
                wrapped.applyChange(change, 'editor', hear)
            }

            const self: SyncDevice = {
                name,
                wrapped,
                written,
                replaced,
                get status() {
                    return status
                },
                stored: () => ytext.toString(),
                screen: () => screen,
                type(words) {
                    if (status !== 'unlocked' || !wrapped.isProjecting) return false
                    edit({ from: screen.length, to: screen.length, insert: words })
                    return true
                },
                retitle(title) {
                    const match = /^---\ntitle: (.*)\n/u.exec(screen)
                    if (!match) return false
                    const from = '---\ntitle: '.length
                    edit({ from, to: from + match[1].length, insert: title })
                    return true
                },
                commit: () => wrapped.commit(),
                async unlock() {
                    status = 'unlocked'
                    keyHeld = true
                    wrapped.unmask()
                    await wrapped.unlock()
                },
                async lock() {
                    if (status === 'locked') return
                    status = 'locked'
                    const flush = wrapped.commit()
                    const relock = wrapped.relock()
                    await flush
                    await relock
                    keyHeld = false
                },
                async mask() {
                    if (status !== 'unlocked') return
                    status = 'masked'
                    const flush = wrapped.commit()
                    wrapped.mask()
                    await flush
                },
                async show() {
                    if (status !== 'masked') return
                    status = 'unlocked'
                    wrapped.unmask()
                    await wrapped.unlock()
                },
                async hear(from) {
                    const sent = heard.get(from) ?? 0
                    heard.set(from, from.written.length)
                    for (const update of from.written.slice(sent)) Y.applyUpdate(ydoc, update, REMOTE)
                    await settled()
                },
            }
            return self
        },
    }
}

/** Send each device everything the others have written, until none has anything new. */
export async function exchange(devices: readonly SyncDevice[]): Promise<void> {
    for (let round = 0; round < 6; round++) {
        const before = devices.map((d) => d.written.length).join()
        for (const to of devices) for (const from of devices) if (from !== to) await to.hear(from)
        if (devices.map((d) => d.written.length).join() === before && round > 0) return
    }
}
