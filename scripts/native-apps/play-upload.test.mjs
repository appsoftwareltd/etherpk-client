// Run with `node --test scripts/native-apps/play-upload.test.mjs` (part of `pnpm test`).
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { PLAY_API, TOKEN_URL, UPLOAD_API, uploadToPlay, versionCodeOf } from './play-upload.mjs'

const here = import.meta.dirname
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SERVICE_ACCOUNT = JSON.stringify({
    type: 'service_account',
    client_email: 'uploader@example-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
})
const BUNDLE = Buffer.from('a bundle')
const EDIT = `${PLAY_API}/applications/com.example.app/edits`

/**
 * Google's API as far as the upload uses it, recording each request. `bundles` are the version codes
 * Play already has, and `refuse` answers one request's path with an error.
 */
function fakePlay({ bundles = [], refuse = null } = {}) {
    const requests = []
    const fetch = async (url, init = {}) => {
        const request = { url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body }
        requests.push(request)
        const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
        if (refuse && request.url.includes(refuse)) return json(403, { error: { code: 403, message: 'APK specifies a version code that has already been used.' } })
        if (request.url === TOKEN_URL) return json(200, { access_token: 'token-for-tests', expires_in: 3599 })
        if (request.url === EDIT && request.method === 'POST') return json(200, { id: 'edit-1' })
        if (request.url === `${EDIT}/edit-1/bundles` && request.method === 'GET') return json(200, { bundles: bundles.map((versionCode) => ({ versionCode })) })
        if (request.url.startsWith(`${UPLOAD_API}/applications/com.example.app/edits/edit-1/bundles?`)) {
            return json(200, { versionCode: 1002003 })
        }
        if (request.url === `${EDIT}/edit-1/tracks/internal` && request.method === 'PUT') return json(200, JSON.parse(request.body))
        if (request.url === `${EDIT}/edit-1:commit` && request.method === 'POST') return json(200, { id: 'edit-1' })
        return json(404, { error: { message: `No such fake: ${request.method} ${request.url}` } })
    }
    return { fetch, requests }
}

const upload = (fetch, options = {}) => uploadToPlay({
    serviceAccount: SERVICE_ACCOUNT,
    packageName: 'com.example.app',
    bundle: BUNDLE,
    version: '1.2.3',
    track: 'internal',
    status: 'draft',
    fetch,
    now: () => 1_800_000_000_000,
    ...options,
})

test('a new version is uploaded and released to the track, in one edit', async () => {
    const play = fakePlay()
    await upload(play.fetch)
    assert.deepEqual(play.requests.map((one) => `${one.method} ${one.url.split('?')[0]}`), [
        `POST ${TOKEN_URL}`,
        `POST ${EDIT}`,
        `GET ${EDIT}/edit-1/bundles`,
        `POST ${UPLOAD_API}/applications/com.example.app/edits/edit-1/bundles`,
        `PUT ${EDIT}/edit-1/tracks/internal`,
        `POST ${EDIT}/edit-1:commit`,
    ])
    const uploaded = play.requests[3]
    assert.match(uploaded.url, /uploadType=media/)
    assert.equal(uploaded.headers['Content-Type'], 'application/octet-stream')
    assert.deepEqual(Buffer.from(uploaded.body), BUNDLE)
    assert.deepEqual(JSON.parse(play.requests[4].body), {
        track: 'internal',
        releases: [{ name: '1.2.3', versionCodes: ['1002003'], status: 'draft' }],
    })
    for (const one of play.requests.slice(1)) assert.equal(one.headers.Authorization, 'Bearer token-for-tests')
})

test('the token is asked for with a JWT signed by the service account, for the publishing scope alone', async () => {
    const play = fakePlay()
    await upload(play.fetch)
    const form = new URLSearchParams(play.requests[0].body)
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [header, claims, signature] = form.get('assertion').split('.')
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'RS256', typ: 'JWT' })
    assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {
        iss: 'uploader@example-project.iam.gserviceaccount.com',
        scope: 'https://www.googleapis.com/auth/androidpublisher',
        aud: TOKEN_URL,
        iat: 1_800_000_000,
        exp: 1_800_000_000 + 3600,
    })
    const signed = verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), createPublicKey(privateKey), Buffer.from(signature, 'base64url'))
    assert.equal(signed, true)
})

test('a version Play already has is released without being uploaded again, so a re-run passes', async () => {
    const play = fakePlay({ bundles: [1002002, 1002003] })
    await upload(play.fetch)
    assert.equal(play.requests.some((one) => one.url.includes('/upload/')), false)
    assert.equal(play.requests.at(-1).url, `${EDIT}/edit-1:commit`)
})

test('a refusal stops the upload with Google\'s words, and nothing is committed', async () => {
    const play = fakePlay({ refuse: '/upload/' })
    await assert.rejects(upload(play.fetch), /403.*version code that has already been used/)
    assert.equal(play.requests.some((one) => one.url.endsWith(':commit')), false)
})

test('a key, a track or a status that is not one is refused before anything is sent, and the key is never repeated', async () => {
    const play = fakePlay()
    await assert.rejects(upload(play.fetch, { serviceAccount: '{"private_key": "not a key"}' }), (error) => {
        assert.match(error.message, /GOOGLE_PLAY_SERVICE_ACCOUNT_JSON/)
        assert.doesNotMatch(error.message, /not a key/)
        return true
    })
    await assert.rejects(upload(play.fetch, { track: 'internal/../production' }), /track/)
    await assert.rejects(upload(play.fetch, { status: 'inProgress' }), /draft or completed/)
    assert.deepEqual(play.requests, [])
})

test('the version code is the Android app\'s, from the same version', () => {
    assert.equal(versionCodeOf('1.2.3'), 1_002_003)
    assert.equal(versionCodeOf('12.0.45'), 12_000_045)
    assert.throws(() => versionCodeOf('1.2'), /version/)
    assert.throws(() => versionCodeOf('1.1000.0'), /version/)
    // build.gradle.kts works it out the same way, and the two must agree.
    const gradle = readFileSync(join(here, '../../apps/android/app/build.gradle.kts'), 'utf8')
    assert.match(gradle, /major \* 1_000_000 \+ minor \* 1_000 \+ patch/)
})
