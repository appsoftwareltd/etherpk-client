import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { caretBlock, replaceCaretBlock } from './caret-block'

/**
 * `/Create a Task` and `/Create a Flashcard` rewrite the Block at the caret once the dialog is
 * answered. Whatever the page, the rewrite touches only that Block and what is nested under it, a
 * Block written back as it was read leaves the page as it was, and a Block that lines above it pushed
 * down is still found.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const word = fc.constantFrom('water', 'the', 'beans', 'wipe', 'shelves', '#bug', '[[Garden]]', 'twice')
const words = fc.array(word, { minLength: 1, maxLength: 4 }).map((parts) => parts.join(' '))

/** An outline written as EtherPK writes one: two spaces a level, each Block no deeper than one past the one before it. */
const outline = fc.array(fc.tuple(fc.nat(3), words, fc.boolean()), { minLength: 1, maxLength: 10 }).map((rows) => {
    let depth = -1
    return rows
        .map(([wanted, text, continued]) => {
            depth = Math.min(wanted, depth + 1)
            const indent = '  '.repeat(depth)
            return continued ? `${indent}- ${text}\n${indent}  ${text}` : `${indent}- ${text}`
        })
        .join('\n')
})

const apply = (text: string, change: { from: number; to: number; insert: string }) => text.slice(0, change.from) + change.insert + text.slice(change.to)

/** The Block as it was read, written back at the left margin. */
function asRead(block: NonNullable<ReturnType<typeof caretBlock>>): string[] {
    const [first, ...continued] = block.words.split('\n')
    return [`- ${first}`, ...continued.map((line) => `  ${line}`), ...(block.nested === '' ? [] : block.nested.split('\n').map((line) => `  ${line}`))]
}

describe('the Block at the caret', () => {
    it('written back as it was read, leaves the page as it was', () => {
        fc.assert(
            fc.property(outline, fc.nat(30), (text, pick) => {
                const lines = text.split('\n')
                const block = caretBlock(text, pick % lines.length)!
                const change = replaceCaretBlock(text, block, asRead(block))
                expect(change).not.toBeNull()
                expect(apply(text, change!)).toBe(text)
            }),
            fuzz(400),
        )
    })

    it('is rewritten without touching a line before or after it', () => {
        fc.assert(
            fc.property(outline, fc.nat(30), (text, pick) => {
                const lines = text.split('\n')
                const block = caretBlock(text, pick % lines.length)!
                const change = replaceCaretBlock(text, block, ['- [ ] sow the peas'])!
                const after = apply(text, change).split('\n')
                expect(after.slice(0, block.line)).toEqual(lines.slice(0, block.line))
                expect(after.slice(block.line + 1)).toEqual(lines.slice(block.line + block.branch.length))
                expect(after[block.line]).toBe(`${block.indent}- [ ] sow the peas`)
            }),
            fuzz(400),
        )
    })

    it('is found again after lines are added above it, unless the page holds it twice', () => {
        fc.assert(
            fc.property(outline, fc.nat(30), fc.array(words, { minLength: 1, maxLength: 3 }), (text, pick, added) => {
                const lines = text.split('\n')
                const block = caretBlock(text, pick % lines.length)!
                const later = [...added.map((line) => `- ${line}`), ...lines].join('\n')
                const change = replaceCaretBlock(later, block, ['- [ ] sow the peas'])
                const at = (start: number) => block.branch.every((line, i) => later.split('\n')[start + i] === line)
                const copies = later.split('\n').filter((_, i) => at(i)).length
                if (at(block.line) || copies === 1) {
                    expect(change).not.toBeNull()
                    expect(apply(later, change!).split('\n')[change!.line]).toBe(`${block.indent}- [ ] sow the peas`)
                } else {
                    expect(change).toBeNull()
                }
            }),
            fuzz(400),
        )
    })
})
