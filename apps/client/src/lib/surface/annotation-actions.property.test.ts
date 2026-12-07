import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { annotationActionText, type ClientAnnotationAction } from './annotation-actions'

/**
 * Whatever one-line bullets an extension's annotation action answers, the journal gets exactly those
 * bullets, one to a line and in order. An answer with a line break anywhere in it writes nothing,
 * since the rest of that line would land in the journal as a stray line of its own.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SURFACE_FUZZ_SEED
    return { numRuns: Number(process.env.SURFACE_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const answering = (lines: string[]): ClientAnnotationAction => ({
    id: 'garden.card',
    title: 'Make a Card',
    icon: 'default',
    extensionName: 'Garden',
    appliesTo: () => true,
    lines: () => lines,
    done: () => 'Card added.',
})

/** A line as an extension might write one: any text, markdown and unicode included, with no line break. */
const oneLine = fc.string({ unit: 'grapheme', maxLength: 40 }).filter((line) => !/[\r\n]/.test(line))

describe('annotationActionText', () => {
    it('writes each line as a bullet of its own, in order, and nothing else', () => {
        fc.assert(
            fc.property(fc.array(oneLine, { minLength: 1, maxLength: 6 }), (lines) => {
                const text = annotationActionText(answering(lines), lines)
                expect(text).not.toBeNull()
                const written = text!.split('\n')
                // The text ends with a line break, so the entry's next line starts clean.
                expect(written.pop()).toBe('')
                expect(written).toEqual(lines.map((line) => `- ${line}`))
            }),
            fuzz(300),
        )
    })

    it('refuses the whole answer when any line holds a line break', () => {
        const broken = fc.tuple(oneLine, fc.constantFrom('\n', '\r', '\r\n'), oneLine).map(([before, lineBreak, after]) => `${before}${lineBreak}${after}`)
        fc.assert(
            fc.property(fc.array(oneLine, { maxLength: 3 }), broken, fc.array(oneLine, { maxLength: 3 }), (before, bad, after) => {
                expect(() => annotationActionText(answering([]), [...before, bad, ...after])).toThrow('a line holding a line break')
            }),
            fuzz(300),
        )
    })
})
