import { describe, expect, it } from 'vitest'

import { assetLinksResponse, ANDROID_PACKAGE } from './asset-links'

const DIGEST = 'ab'.repeat(32)
const COLONED = Array(32).fill('AB').join(':')

describe("the Android app's asset links", () => {
    it('names no app while the setting is unset, so the page is not found', async () => {
        expect(assetLinksResponse(undefined).status).toBe(404)
        expect(assetLinksResponse('  ').status).toBe(404)
    })

    // Android lets the app use passkeys for this domain only when this file names its package and
    // the certificate it is signed with.
    it("lets the app with that certificate use this domain's passkeys", async () => {
        const answer = assetLinksResponse(DIGEST)
        expect(answer.status).toBe(200)
        expect(answer.headers.get('Content-Type')).toBe('application/json')
        expect(await answer.json()).toEqual([
            {
                relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
                target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: [COLONED] },
            },
        ])
    })

    it('takes each certificate as a digest or as keytool prints it, upper or lower case, separated by commas', async () => {
        const other = 'cd'.repeat(32)
        const answer = await assetLinksResponse(` ${COLONED.toLowerCase()} , ${other.toUpperCase()}`).json()
        expect(answer[0].target.sha256_cert_fingerprints).toEqual([COLONED, Array(32).fill('CD').join(':')])
    })

    it('refuses a value that is not a SHA-256 digest, rather than publish a file no device accepts', () => {
        for (const wrong of ['ab'.repeat(20), 'zz'.repeat(32), `${DIGEST},`]) {
            expect(() => assetLinksResponse(wrong)).toThrow(/ANDROID_APP_CERT_SHA256/)
        }
    })
})
