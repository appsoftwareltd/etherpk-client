import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The real ceremony's options, with the browser's credential store stood in for: which domain the
 * passkey belongs to, and the names a password manager shows. The browser tier runs it for real.
 */
const shell = vi.hoisted(() => ({ passkeyDomain: null as string | null }))
vi.mock('#lib/native/bridge.js', async (original) => ({ ...(await original<object>()), nativePasskeyDomain: () => shell.passkeyDomain }))

const { webAuthnCeremony } = await import('./passkey-protection')

const GRAPH = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'

function standIn() {
    const create = vi.fn(async () => null)
    const get = vi.fn(async () => null)
    vi.stubGlobal('PublicKeyCredential', class {})
    vi.stubGlobal('navigator', { credentials: { create, get } })
    vi.stubGlobal('location', { hostname: 'installed.example.com' })
    return { create, get }
}

describe('the WebAuthn ceremony', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
        shell.passkeyDomain = null
    })

    it("belongs to the page's own host in a browser, and is named for EtherPK protected documents", async () => {
        const { create, get } = standIn()
        await webAuthnCeremony.create(GRAPH)
        await webAuthnCeremony.assert(GRAPH, 'AQID')
        const made = (create.mock.calls[0] as unknown as [CredentialCreationOptions])[0].publicKey!
        expect(made.rp.id).toBe('installed.example.com')
        expect(made.user.name).toBe('EtherPK protected documents (graph 0190a1b2)')
        expect(made.user.displayName).toBe('EtherPK protected documents')
        expect((get.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!.rpId).toBe('installed.example.com')
    })

    it('belongs to the domain the Android app names, for creating and for unlocking', async () => {
        shell.passkeyDomain = 'example.com'
        const { create, get } = standIn()
        await webAuthnCeremony.create(GRAPH)
        await webAuthnCeremony.assert(GRAPH, 'AQID')
        expect((create.mock.calls[0] as unknown as [CredentialCreationOptions])[0].publicKey!.rp.id).toBe('example.com')
        expect((get.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!.rpId).toBe('example.com')
    })
})
