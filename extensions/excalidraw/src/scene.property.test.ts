import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { SkeletonRecord } from './format'
import type { ExcalidrawKit } from './load'
import { convertMeasured, convertSkeletons } from './scene'

/**
 * Shapes written by hand are converted, and where the document can be written saved, once: so
 * whatever they hold, `convertMeasured` makes what a conversion in a page that has its fonts would
 * make, never what one in a page that has not loaded them yet would.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

/** A stand-in for Excalidraw that measures in a fallback font until a canvas export loads the drawing's fonts. */
function fakeKit(loaded = false): ExcalidrawKit {
    const width = (skeleton: SkeletonRecord) => String(skeleton.text).length * Number(skeleton.fontSize ?? 20) * (loaded ? 0.6 : 0.5)
    return {
        excalidraw: {
            convertToExcalidrawElements: (skeletons: SkeletonRecord[]) =>
                skeletons.map((skeleton) => ({ ...skeleton, version: 1, versionNonce: 1, width: skeleton.type === 'text' ? width(skeleton) : skeleton.width })),
            exportToCanvas: async () => {
                await Promise.resolve()
                loaded = true
                return {}
            },
        },
    } as unknown as ExcalidrawKit
}

const skeleton: fc.Arbitrary<SkeletonRecord> = fc.oneof(
    fc.record({ type: fc.constant('text'), x: fc.integer({ min: 0, max: 400 }), y: fc.integer({ min: 0, max: 400 }), text: fc.stringMatching(/^[A-Za-z ]{1,30}$/), fontSize: fc.constantFrom(16, 20, 28, 36), fontFamily: fc.constantFrom(1, 5, 6) }),
    fc.record({ type: fc.constantFrom('rectangle', 'ellipse'), x: fc.integer({ min: 0, max: 400 }), y: fc.integer({ min: 0, max: 400 }), width: fc.integer({ min: 10, max: 300 }), height: fc.integer({ min: 10, max: 300 }) }),
) as fc.Arbitrary<SkeletonRecord>

describe('convertMeasured', () => {
    it('makes what a conversion in a page with its fonts loaded makes, whatever the shapes', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(skeleton, { maxLength: 6 }), async (skeletons) => {
                const measured = await convertMeasured(fakeKit(), skeletons)
                const withFonts = convertSkeletons(fakeKit(true), skeletons)
                expect(measured.elements).toEqual(withFonts.elements)
                expect([...measured.converted].sort()).toEqual([...withFonts.converted].sort())
            }),
            fuzz(200),
        )
    })
})
