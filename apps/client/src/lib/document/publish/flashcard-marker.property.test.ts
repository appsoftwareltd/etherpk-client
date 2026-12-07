import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { flashcardMarkerOf, withoutFlashcardMarkers } from './flashcard-marker'

/**
 * Writing `[[Flashcard]]` onto a bullet's first line and publishing the bullet gives back the bullet as
 * it was before the marker went in, whatever else the line holds and wherever the marker stands. A
 * marker on a later line, in code or inside another link is never taken out.
 *
 * Reproduce a failure with `DOCUMENT_FUZZ_SEED=<n>`, and run longer with `DOCUMENT_FUZZ_RUNS=<n>`.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const MARKER = '[[Flashcard]]'
const strip = (body: string) => withoutFlashcardMarkers(body, flashcardMarkerOf((concept) => concept))

/** Words of a bullet, among them a marker in code and one inside a scoped link, which are not markers. */
const word = fc.constantFrom('beans', 'sow', '==peas==', 'well,', '[[Garden]]', '`[[Flashcard]]`', '[[[[Flashcard]] Notes]]', 'north?')

interface Bullet {
    depth: number
    words: string[]
    /** Where the marker goes among the words, or null for none. */
    markerAt: number | null
    /** A second line under the bullet's text, with a marker that stays. */
    continued: boolean
}

const bullet: fc.Arbitrary<Omit<Bullet, 'depth'> & { deeper: boolean }> = fc
    .record({ words: fc.array(word, { minLength: 0, maxLength: 5 }), marker: fc.option(fc.nat(), { nil: null }), continued: fc.boolean(), deeper: fc.boolean() })
    .map(({ words, marker, continued, deeper }) => ({ words, markerAt: marker === null ? null : marker % (words.length + 1), continued, deeper }))

/** An outline where each bullet sits at most one level below the one above it. */
const outline: fc.Arbitrary<Bullet[]> = fc.array(bullet, { minLength: 1, maxLength: 8 }).map((items) => {
    let depth = -1
    return items.map(({ deeper, ...item }) => {
        depth = deeper ? depth + 1 : Math.max(0, depth)
        return { ...item, depth }
    })
})

function write(bullets: Bullet[], withMarkers: boolean): string {
    const lines: string[] = []
    for (const { depth, words, markerAt, continued } of bullets) {
        const text = withMarkers && markerAt !== null ? [...words.slice(0, markerAt), MARKER, ...words.slice(markerAt)] : words
        lines.push(`${'  '.repeat(depth)}- ${text.join(' ')}`)
        if (continued) lines.push(`${'  '.repeat(depth + 1)}later ${MARKER}`)
    }
    return `${lines.join('\n')}\n`
}

describe("a Flashcard's marker, taken out of a published body (properties)", () => {
    it('gives back each bullet as it was before its marker was written', () => {
        fc.assert(
            fc.property(outline, (bullets) => {
                expect(strip(write(bullets, true))).toBe(write(bullets, false))
            }),
            fuzz(400),
        )
    })

    it('changes nothing the second time', () => {
        fc.assert(
            fc.property(outline, (bullets) => {
                const once = strip(write(bullets, true))
                expect(strip(once)).toBe(once)
            }),
            fuzz(200),
        )
    })
})
