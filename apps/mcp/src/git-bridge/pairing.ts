/**
 * Pairing a browser with the [[Git Bridge]] (ADR 0202, decision 3): a code the person reads from
 * their terminal, used once, swapped for a token the browser keeps. The Git Bridge keeps the token's
 * key, its SHA-256, and never the token. From then on the browser proves it holds the token with a
 * proof made with that key for one connection (`handshakeProof`), so the token is sent only once,
 * by the Git Bridge, as the browser pairs.
 *
 * `spec/git-bridge/GitBridge.tla` models the rule.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

import { PAIRING_ALPHABET, PAIRING_CODE_LENGTH, handshakeProof, normalisePairingCode } from '@appsoftwareltd/etherpk-shared/git-bridge'

export const CODE_LIFETIME_MS = 5 * 60_000
export const CODE_TRIES = 5

export function newCode(): string {
    return Array.from({ length: PAIRING_CODE_LENGTH }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join('')
}

/** A code as the terminal shows it: `ABCD-EFGH`. */
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`

const sha256 = (text: string) => createHash('sha256').update(text).digest()

/** Compared as hashes, so the time taken says nothing of where they differ or of their lengths. */
const equal = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b))

export type CodeOutcome = { kind: 'paired'; token: string; key: string } | { kind: 'wrong' } | { kind: 'expired' }

export interface Pairing {
    /** Start a code, in place of any before it. */
    start(): string
    /** Try a code. A right one is used up, and answers with a new token. */
    tryCode(typed: string): Promise<CodeOutcome>
    /** The key of the token a Client's proof was made with, for this port and these nonces, or null. */
    provedBy(proof: string, port: number, bridgeNonce: string, clientNonce: string): Promise<string | null>
    /** Whether the key is still paired: `unpair` forgets them all. */
    holds(key: string): boolean
}

export interface TokenStore {
    /** Hashes of the tokens, hex. */
    hashes(): readonly string[]
    add(hash: string): Promise<void>
}

export function createPairing(store: TokenStore, now: () => number = Date.now): Pairing {
    let current: { code: string; since: number; tries: number } | null = null
    const live = () => {
        if (current && (now() - current.since > CODE_LIFETIME_MS || current.tries >= CODE_TRIES)) current = null
        return current
    }
    return {
        start() {
            current = { code: newCode(), since: now(), tries: 0 }
            return current.code
        },
        async tryCode(typed) {
            const at = live()
            if (!at) return { kind: 'expired' }
            // Counted before it is compared, and used up before anything is waited for, so two tries at
            // once are two tries and one code gives one token.
            at.tries++
            if (!equal(normalisePairingCode(typed), at.code)) return live() ? { kind: 'wrong' } : { kind: 'expired' }
            current = null
            const token = randomBytes(32).toString('base64url')
            const key = sha256(token).toString('hex')
            await store.add(key)
            return { kind: 'paired', token, key }
        },
        async provedBy(proof, port, bridgeNonce, clientNonce) {
            const given = Buffer.from(proof, 'hex')
            let found: string | null = null
            // Every key is tried, found or not, and compared in constant time.
            for (const key of store.hashes()) {
                const expected = Buffer.from(await handshakeProof(key, 'client', port, bridgeNonce, clientNonce), 'hex')
                if (expected.length === given.length && timingSafeEqual(expected, given)) found = key
            }
            return found
        },
        holds(key) {
            const held = Buffer.from(key, 'hex')
            return store.hashes().reduce((found, hex) => {
                const other = Buffer.from(hex, 'hex')
                return (other.length === held.length && timingSafeEqual(other, held)) || found
            }, false)
        },
    }
}
