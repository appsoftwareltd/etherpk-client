/**
 * Properties of the request log's error-body rule (`shouldCaptureErrorResponseBody`) over the
 * addresses the Client serves, built by the Client's own address code where it has one:
 *
 * - **A refused release says why.** Every file of every release installed from the
 *   [[Extension Directory]], refused with the release route's JSON `{ message }`, has that body on
 *   its request line. Without it a 502 for a release missing from the package registry reads as a
 *   502 and nothing more.
 * - **Only JSON from a release file.** The same address answered with any other type (an HTML
 *   error page, a plain-text 405) is left off the line.
 * - **Built-in Extensions are left alone.** Their files, under `/extensions/<id>/<version>/`, are
 *   static files the server never refuses with a reason worth logging.
 * - **Better Auth is never captured.** No path under `/api/auth/` is, whatever its body, since its
 *   bodies carry account detail; every other `/api/` path is.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `LOG_FUZZ_SEED=<n>` (any integer) and optionally `LOG_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { shouldCaptureErrorResponseBody } from '@appsoftwareltd/etherpk-shared'

import { releaseBase } from './directory-format'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LOG_FUZZ_SEED
    return { numRuns: Number(process.env.LOG_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261130 : Number(seed) }
}

/** An extension id as the directory's format takes it. */
const extensionId = fc.stringMatching(/^[a-z][a-z0-9-]{0,30}$/)
/** A release's npm integrity hash: `sha512-` and the base64 of a 64-byte digest. */
const integrity = fc.uint8Array({ minLength: 64, maxLength: 64 }).map((digest) => `sha512-${Buffer.from(digest).toString('base64')}`)
/** A path inside a package, as a request's pathname carries it. */
const filePath = fc.array(fc.webSegment().filter((part) => part !== '' && part !== '.' && part !== '..'), { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/'))
/** A package version, a pre-release included. */
const version = fc
    .tuple(fc.nat(99), fc.nat(99), fc.nat(99), fc.constantFrom('', '-beta.1', '-rc.2', '+build.7'))
    .map(([major, minor, patch, suffix]) => `${major}.${minor}.${patch}${suffix}`)

const jsonType = fc.constantFrom('application/json', 'application/json; charset=utf-8', 'Application/JSON')
const otherType = fc.oneof(
    fc.constantFrom('text/html; charset=utf-8', 'text/plain', 'text/javascript; charset=utf-8', 'application/octet-stream', 'image/svg+xml', 'application/jsonx', null),
    fc
        .tuple(fc.stringMatching(/^[a-z]{1,11}$/), fc.stringMatching(/^[a-z0-9.+-]{1,12}$/))
        .map(([type, subtype]) => `${type}/${subtype}`)
        .filter((type) => type !== 'application/json'),
)
const anyType = fc.oneof(jsonType, otherType)

/** The rest of an API path, after `/api/`: any segments, possibly none. */
const apiRest = fc.array(fc.webSegment(), { maxLength: 4 }).map((parts) => parts.join('/'))

describe('the error body of a release file', () => {
    it('is on the request line when the route refuses with JSON', () => {
        fc.assert(
            fc.property(extensionId, integrity, filePath, jsonType, (id, hash, path, type) => {
                expect(shouldCaptureErrorResponseBody(`${releaseBase(id, hash)}${path}`, type)).toBe(true)
            }),
            fuzz(500),
        )
    })

    it('is left off when the body is anything but JSON', () => {
        fc.assert(
            fc.property(extensionId, integrity, filePath, otherType, (id, hash, path, type) => {
                expect(shouldCaptureErrorResponseBody(`${releaseBase(id, hash)}${path}`, type)).toBe(false)
            }),
            fuzz(500),
        )
    })
})

describe('the error body of a Built-in Extension file', () => {
    it('is never on the request line', () => {
        fc.assert(
            fc.property(extensionId, version, filePath, anyType, (id, release, path, type) => {
                expect(shouldCaptureErrorResponseBody(`/extensions/${id}/${release}/${path}`, type)).toBe(false)
            }),
            fuzz(500),
        )
    })
})

describe('the error body of an API path', () => {
    it('is never on the request line under /api/auth/', () => {
        fc.assert(
            fc.property(apiRest, anyType, (rest, type) => {
                expect(shouldCaptureErrorResponseBody(`/api/auth/${rest}`, type)).toBe(false)
            }),
            fuzz(500),
        )
    })

    it('is on the request line anywhere else under /api/, whatever its type', () => {
        fc.assert(
            fc.property(fc.webSegment().filter((first) => first !== 'auth'), apiRest, anyType, (first, rest, type) => {
                expect(shouldCaptureErrorResponseBody(`/api/${first}/${rest}`, type)).toBe(true)
            }),
            fuzz(500),
        )
    })
})
