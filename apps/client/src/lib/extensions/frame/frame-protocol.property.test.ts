import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { FRAME_ARGS_MAX, FRAME_FAILURE_MAX, FRAME_METHOD_MAX, isFrameData, readFrameMessage, withCallbacks, withoutCallbacks } from './frame-protocol'

const runs = Number(process.env.FRAME_FUZZ_RUNS ?? 500)

describe('anything an extension’s frame says', () => {
    it('is refused, or read as one of six messages that hold data alone, within their limits', () => {
        // An extension chooses every part of what it posts, so the reader is given anything at all, and
        // objects shaped like a message with the wrong things in them.
        const shaped = fc.record(
            {
                etherpkFrame: fc.oneof(fc.constant(1), fc.anything()),
                type: fc.oneof(fc.constantFrom('ready', 'started', 'failed', 'call', 'answer', 'key', 'init', 'invoke', 'push', '__proto__', 'constructor'), fc.anything()),
                id: fc.oneof(fc.nat(), fc.anything()),
                method: fc.oneof(fc.constantFrom('commands.register', 'documents.read', 'a.b.c.d.e', '__proto__', 'constructor.prototype'), fc.string(), fc.anything()),
                args: fc.oneof(fc.array(fc.anything({ withMap: true, withSet: true, withDate: true, withTypedArray: true }), { maxLength: 12 }), fc.anything()),
                ok: fc.oneof(fc.boolean(), fc.anything()),
                value: fc.anything({ withMap: true, withDate: true }),
                message: fc.oneof(fc.string(), fc.anything()),
            },
            { requiredKeys: [] },
        )
        fc.assert(
            fc.property(fc.oneof(fc.anything(), shaped), (raw) => {
                const read = readFrameMessage(raw)
                if (read === null) return
                expect(['ready', 'started', 'failed', 'call', 'answer', 'key']).toContain(read.type)
                if (read.type === 'key') expect(read.key.length > 0 && read.key.length <= 32 && typeof read.alt === 'boolean').toBe(true)
                if (read.type === 'failed') expect(read.message.length).toBeLessThanOrEqual(FRAME_FAILURE_MAX)
                if (read.type === 'call') {
                    expect(Number.isSafeInteger(read.id) && read.id >= 0).toBe(true)
                    expect(read.method.length).toBeLessThanOrEqual(FRAME_METHOD_MAX)
                    expect(read.method).toMatch(/^[a-zA-Z.]+$/)
                    expect(read.args.length).toBeLessThanOrEqual(FRAME_ARGS_MAX)
                    expect(isFrameData(read.args)).toBe(true)
                }
                if (read.type === 'answer') {
                    expect(Number.isSafeInteger(read.id) && read.id >= 0).toBe(true)
                    if (read.ok) expect(isFrameData(read.value)).toBe(true)
                    else expect(read.message.length).toBeLessThanOrEqual(FRAME_FAILURE_MAX)
                }
            }),
            { seed: 20261212, numRuns: runs },
        )
    })

    it('carries plain data across and back unchanged, with each function in it run by its number', () => {
        const data = fc.jsonValue()
        fc.assert(
            fc.property(fc.array(data, { maxLength: 6 }), (args) => {
                const sent = withCallbacks(args, () => 0)
                expect(sent).toEqual(args)
                expect(withoutCallbacks(sent, () => () => Promise.resolve())).toEqual(args)
            }),
            { seed: 20261212, numRuns: runs },
        )
    })
})
