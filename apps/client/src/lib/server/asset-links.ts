/**
 * `/.well-known/assetlinks.json`: the Digital Asset Links statement that lets the Android app use
 * passkeys for this domain. The app's pages are at their own address, under this domain, and their
 * passkeys for protected documents belong to this domain (`passkeyDomainOf` in `installed-build.ts`).
 * Android allows that only when this file names the app's package and the certificate it is signed
 * with, which `ANDROID_APP_CERT_SHA256` gives. Unset, there is no file, and the app unlocks protected
 * documents with the passphrase.
 */

/** The Android app's package, which every build of it keeps. */
export const ANDROID_PACKAGE = 'com.etherpk.app'

const SETTING = 'ANDROID_APP_CERT_SHA256'

/** One certificate's SHA-256, as Android writes it: upper case, a colon between bytes. */
function fingerprintOf(value: string): string {
    const hex = value.trim().replaceAll(':', '').toUpperCase()
    if (!/^[0-9A-F]{64}$/.test(hex)) {
        throw new Error(`${SETTING} must be the SHA-256 digests of the app's signing certificates, separated by commas: "${value.trim()}" is not one.`)
    }
    return hex.match(/../g)!.join(':')
}

/** The file for the setting's value: a 404 while unset, and an error for a value that is not digests. */
export function assetLinksResponse(setting: string | undefined): Response {
    if (setting === undefined || setting.trim() === '') return new Response('Not found', { status: 404 })
    const statement = [
        {
            // Both relations Google's Credential Manager guide lists for passkeys. With only the second,
            // Play services refused the app's passkey with "RP ID cannot be validated" on a test phone
            // (2026-11-29). The app declares no links of this domain, so the first opens no address in it.
            relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
            target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: setting.split(',').map(fingerprintOf) },
        },
    ]
    return new Response(JSON.stringify(statement), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    })
}
