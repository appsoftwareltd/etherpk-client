import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { annotationActionText, type ClientAnnotationAction } from './annotation-actions'

/**
 * Whatever blocks an extension's annotation action answers, the journal gets exactly those blocks,
 * in order: each block's first line as a bullet, and its later lines as its Continuation Lines at
 * its content column. An answer with a carriage return anywhere in it writes nothing.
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
    forPage: false,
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

    it('refuses the whole answer when any line holds a carriage return', () => {
        const broken = fc.tuple(oneLine, fc.constantFrom('\r', '\r\n'), oneLine).map(([before, lineBreak, after]) => `${before}${lineBreak}${after}`)
        fc.assert(
            fc.property(fc.array(oneLine, { maxLength: 3 }), broken, fc.array(oneLine, { maxLength: 3 }), (before, bad, after) => {
                expect(() => annotationActionText(answering([]), [...before, bad, ...after])).toThrow('a carriage return')
            }),
            fuzz(300),
        )
    })

    // A block's lines after its first are its Continuation Lines: written at its content column, they
    // stay in it, and the outline read back has the blocks that were answered, one to a bullet.
    it("writes a block's later lines inside it, at its content column, so the blocks read back as answered", () => {
        /** A Continuation Line: words that never start with a bullet marker, or a blank line. */
        const continuation = oneLine.filter((line) => !/^\s*(?:[-*+]|\d+[.)])(?:\s|$)/.test(line) && !/^\s*(?:`{3,}|~{3,})/.test(line)).map((line) => line.trimStart())
        const block = fc.record({ depth: fc.integer({ min: 0, max: 2 }), first: oneLine.map((line) => line.trimStart()), rest: fc.array(continuation, { maxLength: 3 }) })
        fc.assert(
            fc.property(fc.array(block, { minLength: 1, maxLength: 5 }), (blocks) => {
                // Each block no deeper than one below the one before it.
                let depth = -1
                const shaped = blocks.map((one) => {
                    depth = Math.min(one.depth, depth + 1)
                    return { ...one, depth }
                })
                const answer = shaped.map((one) => `${'  '.repeat(one.depth)}${[one.first, ...one.rest].join('\n')}`)
                const text = annotationActionText(answering(answer), answer)!
                const expected = shaped.flatMap((one) => {
                    const at = '  '.repeat(one.depth)
                    return [`${at}- ${one.first}`, ...one.rest.map((line) => (line === '' ? `${at}  ` : `${at}  ${line}`))]
                })
                expect(text.split('\n').slice(0, -1)).toEqual(expected)
            }),
            fuzz(300),
        )
    })
})
