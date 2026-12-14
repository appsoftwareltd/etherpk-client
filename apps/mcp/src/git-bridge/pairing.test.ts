import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { PAIRING_ALPHABET, handshakeProof, tokenKey } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { CODE_LIFETIME_MS, CODE_TRIES, createPairing, newCode, showCode } from './pairing'

function fixture() {
    const hashes: string[] = []
    let clock = 0
    const pairing = createPairing({ hashes: () => hashes, add: async (hash) => void hashes.push(hash) }, () => clock)
    return { pairing, hashes, pass: (ms: number) => (clock += ms) }
}

describe('pairing', () => {
    it('swaps a code for a token, typed in either case and with or without its hyphen, once', async () => {
        const { pairing, hashes } = fixture()
        const code = pairing.start()
        const outcome = await pairing.tryCode(` ${showCode(code).toLowerCase()} `)
        expect(outcome.kind).toBe('paired')
        const token = outcome.kind === 'paired' ? outcome.token : ''
        const key = await tokenKey(token)
        expect(outcome).toMatchObject({ key })
        expect(pairing.holds(key)).toBe(true)
        expect(await pairing.tryCode(code)).toEqual({ kind: 'expired' })
        // What is kept is the token's hash, never the token.
        expect(hashes).toEqual([key])
        expect(hashes[0]).not.toContain(token)
    })

    it('knows a Client by a proof made with the token, for this port and these nonces alone', async () => {
        const { pairing, hashes } = fixture()
        const outcome = await pairing.tryCode(pairing.start())
        const key = outcome.kind === 'paired' ? outcome.key : ''
        const proof = await handshakeProof(key, 'client', 47_180, 'b-nonce', 'c-nonce')
        expect(await pairing.provedBy(proof, 47_180, 'b-nonce', 'c-nonce')).toBe(key)
        // Another port, another challenge, the Git Bridge's own proof, or a guess opens nothing.
        expect(await pairing.provedBy(proof, 47_181, 'b-nonce', 'c-nonce')).toBeNull()
        expect(await pairing.provedBy(proof, 47_180, 'another', 'c-nonce')).toBeNull()
        expect(await pairing.provedBy(await handshakeProof(key, 'bridge', 47_180, 'b-nonce', 'c-nonce'), 47_180, 'b-nonce', 'c-nonce')).toBeNull()
        expect(await pairing.provedBy('0'.repeat(64), 47_180, 'b-nonce', 'c-nonce')).toBeNull()
        // Unpaired, it is known no more.
        hashes.length = 0
        expect(await pairing.provedBy(proof, 47_180, 'b-nonce', 'c-nonce')).toBeNull()
        expect(pairing.holds(key)).toBe(false)
    })

    it('opens a connection only for a proof made for its own port and nonces, and no proof holds the token', async () => {
        const where = fc.record({ port: fc.constantFrom(47_180, 47_181, 50_000), bridge: fc.constantFrom('b1-nonce-aaaaaaaaaaaa', 'b2-nonce-aaaaaaaaaaaa'), client: fc.constantFrom('c1-nonce-aaaaaaaaaaaa', 'c2-nonce-aaaaaaaaaaaa') })
        await fc.assert(
            fc.asyncProperty(where, where, fc.boolean(), async (made, asked, own) => {
                const { pairing } = fixture()
                const outcome = await pairing.tryCode(pairing.start())
                if (outcome.kind !== 'paired') throw new Error(outcome.kind)
                const key = own ? outcome.key : await tokenKey('a token nobody paired')
                const proof = await handshakeProof(key, 'client', made.port, made.bridge, made.client)
                expect(proof).not.toContain(outcome.token)
                const same = made.port === asked.port && made.bridge === asked.bridge && made.client === asked.client
                expect(await pairing.provedBy(proof, asked.port, asked.bridge, asked.client)).toBe(own && same ? outcome.key : null)
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 300), seed: 20_261_213 },
        )
    })

    it('ends a code after five minutes, and after five wrong tries', async () => {
        const late = fixture()
        const code = late.pairing.start()
        late.pass(CODE_LIFETIME_MS + 1)
        expect(await late.pairing.tryCode(code)).toEqual({ kind: 'expired' })

        const guessed = fixture()
        const right = guessed.pairing.start()
        const outcomes = (await Promise.all(Array.from({ length: CODE_TRIES }, () => guessed.pairing.tryCode('WRONGWRONG')))).map(({ kind }) => kind)
        expect(outcomes).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'expired'])
        expect(await guessed.pairing.tryCode(right)).toEqual({ kind: 'expired' })
        expect(guessed.hashes).toEqual([])
    })

    it('has no code until one is started, and one at a time', async () => {
        const { pairing } = fixture()
        expect((await pairing.tryCode('ABCDEFGH')).kind).toBe('expired')
        const first = pairing.start()
        pairing.start()
        expect((await pairing.tryCode(first)).kind).toBe('wrong')
    })

    it('gives one token for a code that two connections try at once', async () => {
        const { pairing, hashes } = fixture()
        const code = pairing.start()
        const outcomes = await Promise.all([pairing.tryCode(code), pairing.tryCode(code)])
        expect(outcomes.map(({ kind }) => kind)).toEqual(['paired', 'expired'])
        expect(hashes).toHaveLength(1)
    })

    it('makes codes of letters and digits that are not read as one another', () => {
        for (let i = 0; i < 200; i++) expect(newCode()).toMatch(new RegExp(`^[${PAIRING_ALPHABET}]{8}$`))
        expect(PAIRING_ALPHABET).not.toMatch(/[01OIL]/)
    })

    it('never gives a token for anything but the code in force, whatever is tried', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(fc.oneof(fc.constant('right'), fc.constant('old'), fc.constant('start'), fc.constant('wait'), fc.string({ maxLength: 10 })), { maxLength: 30 }), async (steps) => {
                const { pairing, hashes, pass } = fixture()
                let code: string | null = null
                let old: string | null = null
                let tries = 0
                let age = 0
                for (const step of steps) {
                    if (step === 'start') {
                        old = code ?? old
                        code = pairing.start()
                        tries = 0
                        age = 0
                    } else if (step === 'wait') {
                        pass(CODE_LIFETIME_MS / 2)
                        age += CODE_LIFETIME_MS / 2
                    } else {
                        const typed = step === 'right' ? (code ?? 'x') : step === 'old' ? (old ?? 'x') : step
                        const usable: boolean = code !== null && tries < CODE_TRIES && age <= CODE_LIFETIME_MS
                        const before = hashes.length
                        const outcome = await pairing.tryCode(typed)
                        tries++
                        expect(outcome.kind === 'paired').toBe(usable && typed === code)
                        expect(hashes.length).toBe(before + (outcome.kind === 'paired' ? 1 : 0))
                        if (outcome.kind === 'paired') {
                            old = code
                            code = null
                        }
                    }
                }
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 300), seed: 20_261_123 },
        )
    })
})
