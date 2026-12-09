/**
 * Property tests over the two parts of a Block a Block Editor shows (`block-part-range.ts`, ADR
 * 0224), over any outline rather than the examples in `block-part-range.test.ts`:
 *
 * - The own lines and the nested run never overlap, and together they are the Block exactly: its
 *   own lines start at its first line, the nested run starts on the line after them, and the last
 *   part ends where the Block ends.
 * - Any run of the person's keys in either part keeps the Block under the parent it had, and never
 *   changes a line outside the Block.
 * - An empty Block started under a Block with nothing nested under it (the Flashcard Editor's empty
 *   Answer, pressed and left) is taken out again by the closing tidy, giving back the text exactly; a
 *   Block that already had blocks nested under it, words in them, is never tidied.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { parentIndex } from '../outliner'
import { analysisFor } from './analysis/editor-analysis'
import { blockRange } from './block-actions'
import { blockPartNames, type BlockPart, blockPartIn, blockPartRange, emptyNestedRemoval, newNestedBlock } from './block-part-range'
import { anchoredLine, anchorLine, lineAnchor } from './line-anchor'
import { shownRange, shownRangeIn } from './shown-range'
import { editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

/** A fixed seed keeps the suite deterministic; `EDITOR_FUZZ_SEED` and `EDITOR_FUZZ_RUNS` hunt. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261208 : Number(seed) }
}

/** One line of an outline: a bullet at a depth, or a Continuation Line of the bullet above it. */
type OutlineLine = { kind: 'bullet'; depth: number } | { kind: 'continuation' }

/** An outline whose every line is a bullet no deeper than one below the one before, or a continuation of the bullet above. */
const outline: fc.Arbitrary<OutlineLine[]> = fc
    .array(fc.record({ continuation: fc.boolean(), step: fc.integer({ min: -2, max: 1 }) }), { minLength: 1, maxLength: 9 })
    .map((steps) => {
        const lines: OutlineLine[] = []
        let depth = 0
        steps.forEach(({ continuation, step }, i) => {
            if (i > 0 && continuation) {
                lines.push({ kind: 'continuation' })
                return
            }
            depth = i === 0 ? 0 : Math.max(0, depth + step)
            lines.push({ kind: 'bullet', depth })
        })
        return lines
    })

/** The text: each line's words its own (`b3`, `c4`), so a line can be told after a key moved it. */
function render(lines: OutlineLine[]): string {
    let depth = 0
    return lines
        .map((line, i) => {
            if (line.kind === 'bullet') {
                depth = line.depth
                return `${'  '.repeat(depth)}- b${i}`
            }
            return `${'  '.repeat(depth + 1)}c${i}`
        })
        .join('\n')
}

/** The keys that reach a part's edges, and some that move the caret between them. */
const KEYS = ['Backspace', 'Delete', 'Tab', 'Shift-Tab', 'Alt-ArrowUp', 'Alt-ArrowDown', 'Enter', 'Shift-Enter', 'ArrowUp', 'ArrowDown', 'Mod-a'] as const

const NAMES = blockPartNames({ own: 'Question', nested: 'Answer' })

/** An editor showing `part` of the Block on 1-based `line` of `text`, the caret at its first line's end. */
function showing(text: string, part: BlockPart, line: number): HeadlessEditor {
    const editor = editorFixture(`|${text}`, { extensions: [lineAnchor(), shownRange(blockPartRange(part, NAMES[part]))] })
    editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(line).from) }))
    return editor
}

/** The 1-based lines of each bullet in `lines`. */
const bulletLines = (lines: OutlineLine[]) => lines.flatMap((line, i) => (line.kind === 'bullet' ? [i + 1] : []))

/** The text of the line the Block on the anchored line is nested under, or null at the top level. */
function parentText(editor: HeadlessEditor): string | null {
    const line = anchoredLine(editor.state)!
    const { lines, fencedBlocks } = analysisFor(editor.state)
    const parent = parentIndex([...lines], line - 1, [...fencedBlocks])
    return parent === null ? null : lines[parent]
}

/** The lines outside the Block on the anchored line, in order. */
function outsideBlock(editor: HeadlessEditor): string[] {
    const block = blockRange(editor.state, anchoredLine(editor.state)!)
    // The Block itself is gone: everything outside reads as changed.
    if (block === null) return ['(the Block is gone)']
    const lines = editor.text().split('\n')
    return [...lines.slice(0, block.start), ...lines.slice(block.end + 1)]
}

describe("a Block's own lines and the Blocks nested under it", () => {
    it('never overlap, and together are the Block exactly', () => {
        fc.assert(
            fc.property(outline, fc.nat(), (lines, pick) => {
                const bullets = bulletLines(lines)
                const line = bullets[pick % bullets.length]
                const editor = showing(render(lines), 'own', line)
                const state = editor.state
                const block = blockRange(state, line)!
                const own = blockPartIn(state, 'own')!
                const nested = blockPartIn(state, 'nested')
                expect(own.from).toBe(state.doc.line(block.start + 1).from)
                const ownLast = state.doc.lineAt(own.to).number
                if (nested === null) {
                    expect(ownLast).toBe(block.end + 1)
                } else {
                    expect(state.doc.lineAt(nested.from).number).toBe(ownLast + 1)
                    expect(state.doc.lineAt(nested.to).number).toBe(block.end + 1)
                }
                // The own lines are the bullet and its Continuation Lines; every nested run starts with a bullet.
                for (let n = block.start + 2; n <= ownLast; n++) expect(state.doc.line(n).text).toMatch(/^\s*c\d+$/)
                if (nested) expect(state.doc.lineAt(nested.from).text).toMatch(/^\s*- /)
            }),
            fuzz(400),
        )
    })

    it('keep the Block under its parent, and every line outside it as it was, under any keys in either part', () => {
        fc.assert(
            fc.property(
                outline,
                fc.nat(),
                fc.constantFrom<BlockPart>('own', 'nested'),
                fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
                fc.array(fc.constantFrom(...KEYS), { minLength: 1, maxLength: 6 }),
                (lines, pick, part, where, keys) => {
                    const bullets = bulletLines(lines)
                    const editor = showing(render(lines), part, bullets[pick % bullets.length])
                    const range = shownRangeIn(editor.state)
                    fc.pre(range !== null && range !== undefined)
                    // The caret on a line of the part, at its end.
                    const first = editor.state.doc.lineAt(range!.from).number
                    const last = editor.state.doc.lineAt(range!.to).number
                    editor.select(editor.state.doc.line(first + Math.floor(where * (last - first + 1))).to)
                    const parent = parentText(editor)
                    const outside = outsideBlock(editor)
                    for (const key of keys) {
                        if (!shownRangeIn(editor.state)) break
                        editor.key(key)
                        expect(parentText(editor), `${key} moved the Block to another parent`).toBe(parent)
                        expect(outsideBlock(editor), `${key} changed a line outside the Block`).toEqual(outside)
                    }
                },
            ),
            fuzz(400),
        )
    })
})

describe('the tidy of an empty nested part', () => {
    it('gives back the text exactly after an empty Block was started under a Block with nothing nested', () => {
        fc.assert(
            fc.property(outline, fc.nat(), fc.integer({ min: 1, max: 3 }), (lines, pick, starts) => {
                const bullets = bulletLines(lines)
                const text = render(lines)
                const editor = showing(text, 'nested', bullets[pick % bullets.length])
                fc.pre(blockPartIn(editor.state, 'nested') === null)
                // Started, perhaps more than once (the button, then Enter on an empty line), and nothing typed.
                for (let n = 0; n < starts; n++) editor.dispatch(editor.state.update(newNestedBlock(editor.state)!))
                const spec = emptyNestedRemoval(editor.state)
                expect(spec, 'an empty nested part was left to tidy').not.toBeNull()
                editor.dispatch(editor.state.update(spec!))
                expect(editor.text()).toBe(text)
            }),
            fuzz(400),
        )
    })

    it('never tidies a Block whose nested part holds words', () => {
        fc.assert(
            fc.property(outline, fc.nat(), (lines, pick) => {
                const bullets = bulletLines(lines)
                const editor = showing(render(lines), 'nested', bullets[pick % bullets.length])
                fc.pre(blockPartIn(editor.state, 'nested') !== null)
                expect(emptyNestedRemoval(editor.state)).toBeNull()
            }),
            fuzz(400),
        )
    })
})
