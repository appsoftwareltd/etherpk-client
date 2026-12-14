import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { IndexError, readIndex } from './index-file'

/** An index of version 4 whose entries are the given bytes after their 62 fixed ones, and a checksum. */
function indexOf(count: number, ...paths: number[][]): Uint8Array {
    const head = new Uint8Array(12)
    head.set(new TextEncoder().encode('DIRC'))
    new DataView(head.buffer).setUint32(4, 4)
    new DataView(head.buffer).setUint32(8, count)
    const entries = paths.map((path) => {
        const entry = new Uint8Array(62 + path.length)
        entry.set(path, 62)
        return entry
    })
    return new Uint8Array([...head, ...entries.flatMap((entry) => [...entry]), ...new Uint8Array(20)])
}

describe('a hostile index', () => {
    it('is refused, not read, when a path says it drops more of the one before than that has', () => {
        // A strip count in 32-bit arithmetic wraps to a negative number, which is less than any length.
        const wraps = [0x89, 0x84, 0x86, 0xe0, 0x00, 0x61, 0x00]
        expect(() => readIndex(indexOf(1, wraps))).toThrow(IndexError)
        expect(() => readIndex(indexOf(1, [0x05, 0x61, 0x00]))).toThrow(IndexError)
        // Nor a path longer than any a folder can hold, which would be allocated before it is read.
        expect(() => readIndex(indexOf(2, [0x00, ...new Array(70_000).fill(0x61), 0x00], [0x00, 0x62, 0x00]))).toThrow('too long')
    })

    it('is refused when it says it has more entries than its bytes could hold', () => {
        expect(() => readIndex(indexOf(0xffff_ffff, [0x00, 0x61, 0x00]))).toThrow('more entries than it has bytes for')
    })

    it('reads a path that drops what the one before had, as Git writes it', () => {
        const entries = readIndex(indexOf(2, [0x00, ...new TextEncoder().encode('notes/a.md'), 0x00], [0x04, ...new TextEncoder().encode('b.md'), 0x00]))
        expect(entries.map((entry) => entry.path)).toEqual(['notes/a.md', 'notes/b.md'])
    })
})

describe('any index of version 4', () => {
    it('is read, or refused by the parser in its own words, and never makes it run out of room', () => {
        const varint = fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 6 })
        fc.assert(
            fc.property(fc.integer({ min: 0, max: 0xffff_ffff }), fc.array(fc.tuple(varint, fc.uint8Array({ maxLength: 8 })), { maxLength: 4 }), (count, paths) => {
                const bytes = indexOf(count, ...paths.map(([strip, name]) => [...strip, ...name.filter((byte) => byte !== 0), 0]))
                try {
                    readIndex(bytes)
                } catch (error) {
                    expect(error).toBeInstanceOf(IndexError)
                }
            }),
            { numRuns: Number(process.env.GIT_READER_FUZZ_RUNS ?? 500), seed: 20_261_213 },
        )
    })
})
