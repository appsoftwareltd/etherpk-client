/**
 * Sends a release's Android App Bundle to a Google Play track, through the Google Play Developer API:
 *
 *   GOOGLE_PLAY_SERVICE_ACCOUNT_JSON=<key> node scripts/native-apps/play-upload.mjs \
 *       --bundle EtherPK-android.aab --version 1.2.3 --track qa --status draft
 *
 * The API names the internal testing track `qa` (developers.google.com/android-publisher/tracks).
 *
 * One edit: open it, upload the bundle unless Play has its version code already (a re-run of the job),
 * put the version on the track, and commit. The key is a Google Cloud service account's JSON key that
 * Play Console lets release to testing tracks. It signs the request for an access token here, and
 * nothing prints it. Node's own modules only, so the job that runs this installs nothing.
 *
 * Google takes only `draft` for an app that has never been published, so the release job passes the
 * repository variable GOOGLE_PLAY_RELEASE_STATUS: `draft` until the first production release, then
 * `completed`. The first bundle of a new app is uploaded in Play Console by hand: the API accepts none
 * before it.
 */
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export const PACKAGE_NAME = 'com.etherpk.app'
export const PLAY_API = 'https://androidpublisher.googleapis.com/androidpublisher/v3'
export const UPLOAD_API = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const STATUSES = new Set(['draft', 'completed'])

/**
 * The version code of a release, as `apps/android/app/build.gradle.kts` works it out: 1.2.3 is
 * 1002003, so each release is newer than the last. A test holds the two to the same formula.
 */
export function versionCodeOf(version) {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-.*)?$/.exec(version)
    if (!match) throw new Error(`"${version}" is not a release version (x.y.z).`)
    const [major, minor, patch] = match.slice(1).map(Number)
    if (minor >= 1000 || patch >= 1000) throw new Error(`Version ${version} does not fit a version code.`)
    return major * 1_000_000 + minor * 1_000 + patch
}

/**
 * Uploads `bundle` (its bytes) as `version` and releases it on `track` with `status`. Throws with
 * Google's own message when a request is refused, before the edit is committed, so nothing changes
 * on Play. `fetch` and `now` are for tests.
 */
export async function uploadToPlay({ serviceAccount, packageName = PACKAGE_NAME, bundle, version, track, status, fetch = globalThis.fetch, now = Date.now }) {
    const account = serviceAccountOf(serviceAccount)
    if (!/^[a-z0-9][a-z0-9:-]*$/.test(track)) throw new Error(`"${track}" is not a Google Play track.`)
    if (!STATUSES.has(status)) throw new Error(`The release status must be draft or completed, not "${status}".`)
    const versionCode = versionCodeOf(version)

    const token = await accessToken(account, fetch, now)
    const call = async (method, url, body, contentType = 'application/json') => {
        const response = await fetch(url, {
            method,
            headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': contentType }) },
            body,
        })
        if (!response.ok) throw new Error(`Google Play answered ${response.status} to ${method} ${url.split('?')[0]}: ${await messageOf(response)}`)
        return response.json()
    }

    const app = `${PLAY_API}/applications/${packageName}`
    const { id } = await call('POST', `${app}/edits`, '{}')
    const edit = `${app}/edits/${id}`
    const { bundles = [] } = await call('GET', `${edit}/bundles`)
    if (bundles.some((one) => one.versionCode === versionCode)) {
        console.log(`Google Play has version code ${versionCode} already, so it is not uploaded again.`)
    } else {
        const uploaded = await call('POST', `${UPLOAD_API}/applications/${packageName}/edits/${id}/bundles?uploadType=media`, bundle, 'application/octet-stream')
        if (uploaded.versionCode !== versionCode) {
            throw new Error(`The bundle has version code ${uploaded.versionCode}, and version ${version} should have ${versionCode}.`)
        }
    }
    await call('PUT', `${edit}/tracks/${track}`, JSON.stringify({ track, releases: [{ name: version, versionCodes: [String(versionCode)], status }] }))
    await call('POST', `${edit}:commit`)
    console.log(`Version ${version} (${versionCode}) is on the ${track} track of ${packageName}, as ${status}.`)
}

/** The parts of a service account's JSON key this uses. Never repeats the key in a message. */
function serviceAccountOf(json) {
    let parsed
    try {
        parsed = JSON.parse(json ?? '')
    } catch {
        throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not JSON. Set it to the service account\'s JSON key, as Google Cloud downloads it.')
    }
    try {
        return { email: String(parsed.client_email), key: createPrivateKey(String(parsed.private_key)) }
    } catch {
        throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON has no usable client_email and private_key. Set it to the service account\'s JSON key.')
    }
}

/** An access token for the publishing API, from a JWT the service account signs (RFC 7523). */
async function accessToken(account, fetch, now) {
    const issued = Math.floor(now() / 1000)
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat: issued, exp: issued + 3600 })}`
    const signature = sign('RSA-SHA256', Buffer.from(unsigned), account.key).toString('base64url')
    const response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString(),
    })
    if (!response.ok) throw new Error(`Google refused the service account's sign-in with ${response.status}: ${await messageOf(response)}`)
    return (await response.json()).access_token
}

/** Google's own words for a refusal, or the status line when the body has none. */
async function messageOf(response) {
    const text = await response.text()
    try {
        const body = JSON.parse(text)
        return body.error?.message ?? body.error_description ?? body.error ?? text
    } catch {
        return text || response.statusText
    }
}

async function main() {
    const { values } = parseArgs({
        options: {
            bundle: { type: 'string' },
            version: { type: 'string' },
            track: { type: 'string' },
            status: { type: 'string' },
        },
    })
    for (const name of ['bundle', 'version', 'track', 'status']) {
        if (!values[name]) throw new Error(`--${name} is required.`)
    }
    await uploadToPlay({
        serviceAccount: process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON,
        bundle: readFileSync(values.bundle),
        version: values.version,
        track: values.track,
        status: values.status,
    })
}

if (import.meta.main) {
    main().catch((error) => {
        console.log(`::error title=Google Play upload::${error.message}`)
        process.exit(1)
    })
}
