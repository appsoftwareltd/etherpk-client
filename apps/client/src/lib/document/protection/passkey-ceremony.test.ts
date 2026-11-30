import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The real ceremony's options, with the browser's credential store stood in for: which domain the
 * passkey belongs to, and the names a password manager shows. The browser tier runs it for real.
 */
const shell = vi.hoisted(() => ({
    passkeyDomain: null as string | null,
    native: false,
    /** In a Native App whose shell makes no passkeys, as the desktop app. */
    nativeWithoutPasskeys: false,
    call: async (_method: string, _args: { request: string }): Promise<unknown> => undefined,
}))
vi.mock('#lib/native/bridge.js', async (original) => ({
    ...(await original<object>()),
    nativePasskeyDomain: () => shell.passkeyDomain,
    hasNativeFeature: (feature: string) => feature === 'passkeys' && shell.native,
    isNativeApp: () => shell.native || shell.nativeWithoutPasskeys,
    nativeBridge: () => (shell.native ? { call: (method: string, args: { request: string }) => shell.call(method, args) } : null),
}))

const { webAuthnCeremony, prfSalt, prfEnabledOn, prfSecretOf, passkeysAvailable } = await import('./passkey-protection')
const { toBase64Url } = await import('#lib/crypto/index.js')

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

/**
 * The Android app's ceremony: its WebView runs no WebAuthn (the pages have no TLS certificate), so
 * the shell makes and uses the passkey through Android's Credential Manager, given the options as
 * WebAuthn JSON. What comes back must read as a browser's credential does.
 */
describe('the ceremony through the app', () => {
    const calls: Array<{ method: string; args: { request: string } }> = []
    const answers: Record<string, string> = {}

    afterEach(() => {
        calls.length = 0
        shell.native = false
        shell.nativeWithoutPasskeys = false
        vi.unstubAllGlobals()
    })

    function throughTheApp() {
        shell.native = true
        shell.passkeyDomain = 'example.com'
        shell.call = async (method: string, args: { request: string }) => {
            calls.push({ method, args })
            return answers[method]
        }
        vi.stubGlobal('location', { hostname: 'installed.example.com' })
    }

    it('asks the app with the options as JSON, binary values in base64url, and reads its answer', async () => {
        throughTheApp()
        answers['passkeys.create'] = JSON.stringify({ id: 'AQID', rawId: 'AQID', type: 'public-key', response: {}, clientExtensionResults: { prf: { enabled: true } } })
        const created = await webAuthnCeremony.create(GRAPH)

        const request = JSON.parse(calls[0]!.args.request)
        expect(calls[0]!.method).toBe('passkeys.create')
        expect(request.rp).toEqual({ name: 'EtherPK', id: 'example.com' })
        expect(request.user.name).toBe('EtherPK protected documents (graph 0190a1b2)')
        expect(request.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(request.authenticatorSelection.userVerification).toBe('required')
        expect(request.extensions.prf.eval.first).toBe(toBase64Url(prfSalt(GRAPH)))
        expect(new Uint8Array(created!.rawId)).toEqual(new Uint8Array([1, 2, 3]))
        expect(prfEnabledOn(created!)).toBe(true)
    })

    it('unlocks with the PRF secret the app hands back, for the credential asked for', async () => {
        throughTheApp()
        const secret = new Uint8Array(32).fill(5)
        answers['passkeys.get'] = JSON.stringify({ id: 'AQID', rawId: 'AQID', type: 'public-key', response: {}, clientExtensionResults: { prf: { results: { first: toBase64Url(secret) } } } })
        const asserted = await webAuthnCeremony.assert(GRAPH, 'AQID')

        const request = JSON.parse(calls[0]!.args.request)
        expect(calls[0]!.method).toBe('passkeys.get')
        expect(request.rpId).toBe('example.com')
        expect(request.allowCredentials).toEqual([{ type: 'public-key', id: 'AQID' }])
        expect(request.userVerification).toBe('required')
        expect(prfSecretOf(asserted)).toEqual(secret)
    })

    it('counts as able to use passkeys in the app, though its WebView has no WebAuthn', () => {
        shell.native = true
        expect(passkeysAvailable()).toBe(true)
    })

    // The desktop app's pages are at app://etherpk, which Chromium refuses WebAuthn as not https,
    // though Electron still has PublicKeyCredential. Offering a button that always fails helps nobody.
    it('counts as unable to use passkeys in an app whose shell makes none, though WebAuthn is present', () => {
        standIn()
        shell.nativeWithoutPasskeys = true
        expect(passkeysAvailable()).toBe(false)
    })
})
