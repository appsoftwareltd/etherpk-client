import { describe, expect, it } from 'vitest'

import { createHash, createHmac } from 'node:crypto'

import { type ProbeSource, handshakeProof, isRepositoryPath, isWindowsSafePath, newNonce, normalisePairingCode, probeFolder, sameProbe, tokenKey } from './protocol'

type Entry = { name: string; kind?: 'file' | 'directory'; size?: number; text?: string | null }
const source = (entries: Entry[]): ProbeSource => ({
    entries: async () => entries.map(({ name, kind = 'file', size, text }) => ({ name, kind, size: size ?? text?.length ?? 0 })),
    async read(name) {
        const text = entries.find((entry) => entry.name === name)!.text
        if (text === null || text === undefined) throw new Error('not readable')
        return new TextEncoder().encode(text)
    },
})
const probe = (...entries: Entry[]) => probeFolder(source(entries))
const same = async (a: Entry[], b: Entry[]) => sameProbe(await probe(...a), await probe(...b))

describe('the probe of a folder', () => {
    const base: Entry[] = [{ name: 'plan.md', text: 'one' }, { name: 'notes', kind: 'directory' }]

    it('is the same from both sides, whatever order the names come in', async () => {
        expect(await same(base, [...base].reverse())).toBe(true)
    })

    it('tells a folder by its names, what each is and what its files hold', async () => {
        expect(await same(base, [...base, { name: 'more', kind: 'directory' }])).toBe(false)
        expect(await same(base, [{ name: 'plan.md', text: 'one' }, { name: 'notes', text: '' }])).toBe(false)
        expect(await same(base, [{ name: 'plan.md', text: 'two' }, base[1]])).toBe(false)
        expect(await same([{ name: 'a.md', text: 'one' }], [{ name: 'b.md', text: 'one' }])).toBe(false)
        const big = (text: string): Entry => ({ name: 'big', text, size: 65_537 })
        expect(await same([big('x')], [{ name: 'big', kind: 'directory' }])).toBe(false)
    })

    it('reads five small files and no more', async () => {
        const read: string[] = []
        const names = ['a', 'b', 'big', 'c', 'd', 'e', 'f']
        const { files } = await probeFolder({ entries: async () => names.map((name) => ({ name, kind: 'file' as const, size: name === 'big' ? 65_537 : 65_536 })), read: async (name) => (read.push(name), new Uint8Array()) })
        expect(read).toEqual(['a', 'b', 'c', 'd', 'e'])
        expect(Object.keys(files)).toEqual(read)
    })

    it('takes a name as one whichever way it is composed, and leaves out a browser\'s swap file', async () => {
        expect(await same([{ name: 'é.md', text: 'x' }], [{ name: 'e\u0301.md', text: 'x' }])).toBe(true)
        expect(await same(base, [...base, { name: 'plan.md.crswap', text: 'half' }])).toBe(true)
    })

    it('goes on past a file that cannot be read', async () => {
        const locked: Entry[] = [{ name: 'locked.md', text: null, size: 3 }, ...base]
        expect(Object.keys((await probe(...locked)).files)).toEqual(['plan.md'])
        expect(await same(locked, base)).toBe(false)
    })
})

describe('what a request may name', () => {
    it('is a path in the repository, with letters that only Windows reads as more', () => {
        for (const path of ['plan.md', 'a/b c.md', '-x', 'a\\b.md', 'Q: why.md', '.gitignore']) expect(isRepositoryPath(path), path).toBe(true)
        for (const path of ['', '/a', 'a/', '../a', 'a/./b', 'a//b', '.git', 'a/.GIT/config', 'a\0b']) expect(isRepositoryPath(path), path).toBe(false)
        for (const path of ['a\\..\\b', 'C:x', 'C:\\x', 'z:/x']) expect(isWindowsSafePath(path), path).toBe(false)
        for (const path of ['a/b.md', 'a b: c.md', '1:x.md']) expect(isWindowsSafePath(path), path).toBe(true)
    })

    it('is a code in either case, spaced or hyphenated as a person has it', () => {
        expect(normalisePairingCode(' abcd-efgh ')).toBe('ABCDEFGH')
    })
})

describe('the handshake', () => {
    const token = 'kept-token'

    it('keys a proof by the hash of the token the Git Bridge keeps, never by the token', async () => {
        expect(await tokenKey(token)).toBe(createHash('sha256').update(token).digest('hex'))
    })

    it('proves the token for one role, one port and one pair of nonces', async () => {
        const key = await tokenKey(token)
        const proof = await handshakeProof(key, 'client', 47_180, 'bridge-nonce', 'client-nonce')
        const expected = createHmac('sha256', Buffer.from(key, 'hex')).update('etherpk-git-bridge client\n47180\nbridge-nonce\nclient-nonce').digest('hex')
        expect(proof).toBe(expected)
        expect(proof).not.toContain(token)
        for (const other of [
            handshakeProof(key, 'bridge', 47_180, 'bridge-nonce', 'client-nonce'),
            handshakeProof(key, 'client', 47_181, 'bridge-nonce', 'client-nonce'),
            handshakeProof(key, 'client', 47_180, 'another', 'client-nonce'),
            handshakeProof(key, 'client', 47_180, 'bridge-nonce', 'another'),
            handshakeProof(await tokenKey('another-token'), 'client', 47_180, 'bridge-nonce', 'client-nonce'),
        ]) expect(await other).not.toBe(proof)
    })

    it('makes a fresh nonce of 32 random bytes each time', () => {
        const nonces = new Set(Array.from({ length: 50 }, newNonce))
        expect(nonces.size).toBe(50)
        for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/)
    })
})
