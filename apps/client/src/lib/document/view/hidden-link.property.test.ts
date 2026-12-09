/**
 * Property tests over a link a field keeps in the document but does not show (`hidden-link.ts`): the
 * Flashcard Editor's Question and its `[[Flashcard]]` marker (the amendment of ADR 0224, 2026-12-08).
 *
 * - Moving the marker to the end keeps the line's words, in order, and leaves the marker once, last;
 *   a line already in that form is left as it is, so the move is written at most once.
 * - Any run of the person's keys in the Question keeps the hidden marker on the Block's first line,
 *   as written, exactly once, and never changes a line outside the Block.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { blockPartNames, blockPartRange } from './block-part-range'
import { linksMovedToEnd } from './hidden-link'
import { anchorLine, lineAnchor } from './line-anchor'
import { oneBlock } from './one-block'
import { shownRange, shownRangeIn } from './shown-range'
import { editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

/** A fixed seed keeps the suite deterministic; `EDITOR_FUZZ_SEED` and `EDITOR_FUZZ_RUNS` hunt. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261208 : Number(seed) }
}

const MARKERS = ['[[Flashcard]]', '[[flashcard]]', '[[fc]]']
const isMarker = (concept: string) => ['flashcard', 'fc'].includes(concept.toLowerCase())

/** A word of a question: plain, highlighted, a link to another page, code, or punctuation. */
const word = fc.constantFrom('What', 'do', 'beans', 'climb?', '==poles==', '[[Garden]]', 'when', '`code`', ',', 'tomatoes', '[Guide p.3](../assets/guide.pdf#page=3)')

/** The spaces between words: usually one, sometimes none or two. */
const gap = fc.constantFrom(' ', ' ', ' ', '', '  ')

/** A question's first line: words with one marker among them, at any place. */
const markedLine = fc
    .record({
        words: fc.array(fc.record({ word, gap }), { minLength: 0, maxLength: 7 }),
        at: fc.nat(),
        marker: fc.constantFrom(...MARKERS),
        gapBefore: gap,
        gapAfter: gap,
        indent: fc.constantFrom('', '  ', '    '),
    })
    .map(({ words, at, marker, gapBefore, gapAfter, indent }) => {
        const place = words.length === 0 ? 0 : at % (words.length + 1)
        let text = ''
        words.forEach((one, i) => {
            if (i === place) text += `${marker}${gapAfter}`
            text += one.word + (i < words.length - 1 ? one.gap : '')
        })
        if (place === words.length) text += `${words.length === 0 ? '' : gapBefore}${marker}`
        return { line: `${indent}- ${text}`, content: indent.length + 2, marker }
    })

/** `line` without its marker, split into words. */
const wordsWithout = (line: string, marker: string) => line.replace(marker, '').split(/\s+/).filter((one) => one !== '')

describe('moving the hidden marker to the end of the line', () => {
    it('keeps the words in order, ends the line with the marker once, and is left as it is after', () => {
        fc.assert(
            fc.property(markedLine, ({ line, content, marker }) => {
                const moved = linksMovedToEnd(line, content, isMarker) ?? line
                expect(wordsWithout(moved, marker)).toEqual(wordsWithout(line, marker))
                expect(moved.split(marker)).toHaveLength(2)
                expect(moved.trimEnd().endsWith(marker)).toBe(true)
                expect(moved.slice(0, content)).toBe(line.slice(0, content))
                expect(linksMovedToEnd(moved, content, isMarker)).toBeNull()
            }),
            fuzz(500),
        )
    })

    it('leaves a line that has its marker at the end already', () => {
        fc.assert(
            fc.property(markedLine, ({ line, content, marker }) => {
                const words = line.slice(content).replace(marker, '').trim()
                if (words === '') return
                const atEnd = `${line.slice(0, content)}${words} ${marker}`
                expect(linksMovedToEnd(atEnd, content, isMarker)).toBeNull()
            }),
            fuzz(300),
        )
    })
})

/** One key or edit the person makes in the Question. */
type Step =
    | { kind: 'key'; key: 'Backspace' | 'Delete' | 'Enter' | 'Shift-Enter' | 'Mod-Backspace' | 'Mod-Delete' | 'Mod-a' | 'Mod-z' }
    | { kind: 'type'; text: string }
    | { kind: 'paste'; text: string }
    | { kind: 'caret'; at: number }
    | { kind: 'select'; from: number; to: number }
    | { kind: 'cut' }

const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('key' as const), key: fc.constantFrom('Backspace', 'Delete', 'Enter', 'Shift-Enter', 'Mod-Backspace', 'Mod-Delete', 'Mod-a', 'Mod-z') }),
    fc.record({ kind: fc.constant('type' as const), text: fc.constantFrom('a', ' ', 'x y', '==', '[[', ']]', '- ') }),
    fc.record({ kind: fc.constant('paste' as const), text: fc.constantFrom('beans\nand peas', 'one two', '\n', '[[Garden]]', '- poles\n  - string') }),
    fc.record({ kind: fc.constant('caret' as const), at: fc.nat() }),
    fc.record({ kind: fc.constant('select' as const), from: fc.nat(), to: fc.nat() }),
    fc.record({ kind: fc.constant('cut' as const) }),
)

/** A place in the Question the person can put the caret on: shown, and not inside what it hides. */
function shownPlace(editor: HeadlessEditor, n: number): number {
    const range = shownRangeIn(editor.state)
    if (!range) return editor.head()
    const places: number[] = []
    for (let pos = range.from; pos <= range.to; pos++) {
        if (!(range.hidden ?? []).some((span) => pos > span.from && pos < span.to)) places.push(pos)
    }
    return places[n % places.length]
}

function run(editor: HeadlessEditor, one: Step): void {
    if (one.kind === 'key') editor.key(one.key)
    else if (one.kind === 'type') editor.type(one.text)
    else if (one.kind === 'paste') editor.paste(one.text)
    else if (one.kind === 'cut') editor.cut()
    else if (one.kind === 'caret') editor.select(shownPlace(editor, one.at))
    else editor.select(shownPlace(editor, one.from), shownPlace(editor, one.to))
}

describe("the person's keys in the Question", () => {
    /** Whether the field hides a link on the Block's first line now. */
    const hidesMarker = (editor: HeadlessEditor) => (shownRangeIn(editor.state)?.hidden ?? []).some((span) => span.link)

    // While the marker is hidden, no key deletes, changes or moves it off the first line. A key on the
    // words the person sees can make the marker code (a backtick deleted pairs another with one after
    // it) or part of a scoped link (`[[` typed before it, `]]` after): it is then text the field shows,
    // as the format reads it, which the person may change as they see it, and the run stops there.
    it('keep the hidden marker, as written, once on the first line, and change nothing outside the Block', () => {
        fc.assert(
            fc.property(markedLine, fc.array(step, { minLength: 1, maxLength: 12 }), ({ line, marker }, steps) => {
                const before = ['- Kitchen', line.trimStart(), '  - poles', '- Shed'].join('\n')
                const editor = editorFixture(before.replace(line.trimStart(), `${line.trimStart()}|`), {
                    extensions: [oneBlock(() => {}), lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own, isMarker))],
                })
                editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
                for (const one of steps) {
                    if (!hidesMarker(editor)) return
                    run(editor, one)
                    const lines = editor.text().split('\n')
                    expect(lines[0]).toBe('- Kitchen')
                    expect(lines.at(-1)).toBe('- Shed')
                    expect(lines[1].split(marker)).toHaveLength(2)
                    expect(lines.slice(2).join('\n')).not.toContain(marker)
                }
            }),
            fuzz(300),
        )
    })
})

describe('words typed in the Question', () => {
    /** What the field shows of its run, and where a document place falls in it. */
    function visible(editor: HeadlessEditor): { text: string; at: (pos: number) => number } {
        const range = shownRangeIn(editor.state)!
        const hidden = range.hidden ?? []
        let text = ''
        const index = new Map<number, number>()
        for (let pos = range.from; pos <= range.to; pos++) {
            if (!index.has(pos)) index.set(pos, text.length)
            const span = hidden.find((one) => one.from === pos && one.to > one.from)
            if (span) {
                for (let skipped = span.from + 1; skipped <= span.to; skipped++) index.set(skipped, text.length)
                pos = span.to - 1
                continue
            }
            if (pos < range.to) text += editor.state.sliceDoc(pos, pos + 1)
        }
        return { text, at: (pos) => index.get(pos) ?? text.length }
    }

    // Over a marker written with a space or the line's edge either side of it, as people write it.
    // A marker written against a word has no space of its own to hide, and the space a person types
    // beside it can become the one the field hides: the words are kept, and one space may show less.
    const spacedMarker = markedLine.filter(({ line, marker }) => new RegExp(`(^- | )${marker.replace(/[[\]]/g, '\\$&')}( |$)`).test(line.trimStart()))

    it('show the words where the caret was drawn, and change nothing else the field shows', () => {
        fc.assert(
            fc.property(spacedMarker, fc.nat(), fc.constantFrom('s', ' or poles', 'x'), ({ line }, place, typed) => {
                const editor = editorFixture(['- Kitchen', `${line.trimStart()}|`, '  - poles'].join('\n'), {
                    extensions: [oneBlock(() => {}), lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own, isMarker))],
                })
                editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
                editor.select(shownPlace(editor, place))
                const before = visible(editor)
                const at = before.at(editor.head())
                editor.type(typed)
                expect(visible(editor).text).toBe(before.text.slice(0, at) + typed + before.text.slice(at))
            }),
            fuzz(500),
        )
    })
})
