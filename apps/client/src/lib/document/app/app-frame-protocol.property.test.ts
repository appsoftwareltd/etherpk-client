import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { APP_HEIGHT_MAX, APP_HEIGHT_MIN } from './app-block'
import { APP_ERROR_MAX, fromAppFrame, readAppFrameMessage } from './app-frame-protocol'

const runs = Number(process.env.APP_FUZZ_RUNS ?? 500)

describe('anything an App Frame says', () => {
    it('is refused, or read as one of four messages whose values are held to their limits', () => {
        // An app chooses every part of what it posts, so the reader is given anything at all, and
        // objects shaped like a message with the wrong things in them.
        const shaped = fc.record({ etherpkApp: fc.oneof(fc.constant(1), fc.anything()), type: fc.oneof(fc.constantFrom('ready', 'started', 'height', 'error', 'document', '__proto__', 'toString'), fc.anything()), height: fc.anything(), message: fc.anything() }, { requiredKeys: [] })
        fc.assert(
            fc.property(fc.oneof(fc.anything(), shaped), (raw) => {
                const read = readAppFrameMessage(raw)
                if (read === null) return
                expect(['ready', 'started', 'height', 'error']).toContain(read.type)
                if (read.type === 'height') {
                    expect(Number.isInteger(read.height)).toBe(true)
                    expect(read.height).toBeGreaterThanOrEqual(APP_HEIGHT_MIN)
                    expect(read.height).toBeLessThanOrEqual(APP_HEIGHT_MAX)
                }
                if (read.type === 'error') {
                    expect(typeof read.message).toBe('string')
                    expect(read.message.length).toBeLessThanOrEqual(APP_ERROR_MAX)
                    // One line of text: nothing in it can break the line it is shown on.
                    for (const char of read.message) expect((char.codePointAt(0) ?? 0) >= 0x20 && char.codePointAt(0) !== 0x7f).toBe(true)
                }
            }),
            { seed: 20261203, numRuns: runs },
        )
    })

    it('is taken as an App Frame’s only from the one origin a document without an origin has', () => {
        // Whatever origin a message names, only the exact word a browser writes for no origin passes:
        // not another case of it, not a host called null, not the word with anything around it.
        const near = fc.constantFrom('NULL', 'Null', ' null', 'null ', 'null/', 'https://null', 'http://null', 'null:443', 'about:blank', 'undefined', '')
        fc.assert(
            fc.property(fc.oneof(fc.string(), fc.webUrl(), near), (origin) => {
                expect(fromAppFrame(origin)).toBe(origin === 'null')
            }),
            { seed: 20261212, numRuns: runs },
        )
    })
})
