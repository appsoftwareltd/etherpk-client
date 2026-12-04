/**
 * Property tests for several carets in a [[Fenced Code Block]] (Editor Content Rules → Fenced Code
 * Blocks → Several carets). `code-carets.test.ts` pins each key once; these press any run of the
 * keys from any column of carets and state what must hold after every one.
 *
 * The guards that keep a block whole (the source guard, the fence pad, the caret clamp) were each
 * written for one selection, so the first property is theirs: no key at several carets changes
 * which blocks the document has. The second holds the editor to the column rules of
 * `../code-columns.ts`, which are Notepad++'s: whatever a key does to the block is what the rules say.
 */

import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, type EditorState, Transaction } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fencedBlocks } from '../fenced-code'
import { EXTERNAL } from './cm-document'
import { COLUMN_KEYS, type SavedColumns, codeBodyAt, columnsOf, savedColumnsOf } from './code-carets'
import { historyStep } from './testing/history-step'
import { inVirtualSpace, pressColumnKey, projected, typeText } from '../code-columns'
import { editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

/**
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return {
        numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs),
        seed: seed === undefined ? 20261203 : Number(seed),
    }
}

/** A line of code: its own indentation and its text. A blank one may be written without the fence column's spaces. */
const codeArb = fc.tuple(fc.constantFrom('', '', '  ', '    ', '\t'), fc.constantFrom('return 1', 'water(beans)', '- x', '# c', 'a b c', ''))

/** A document with one block of code under a bullet or at the margin, prose around it, and a column of carets in the code. */
const scenarioArb = fc
    .record({
        column: fc.constantFrom(0, 2, 4),
        code: fc.array(codeArb, { minLength: 2, maxLength: 6 }),
        bareBlanks: fc.boolean(),
        from: fc.nat(),
        height: fc.integer({ min: 2, max: 4 }),
        at: fc.nat({ max: 12 }),
        width: fc.constantFrom(0, 0, 0, 2),
    })
    .map(({ column, code, bareBlanks, from, height, at, width }) => {
        const pad = ' '.repeat(column)
        const body = code.map(([indent, text]) => (text === '' ? (bareBlanks ? '' : pad) : pad + indent + text))
        const head = ['intro', '', ...(column > 0 ? [`${' '.repeat(column - 2)}- item`] : []), `${pad}\`\`\`js`]
        const lines = [...head, ...body, `${pad}\`\`\``, '', 'outro']
        const first = from % body.length
        const count = Math.min(height, body.length - first)
        return { column, lines, firstLine: head.length + first + 1, count, col: column + at, width }
    })

/** The keys pressed at the carets, and the characters typed. */
const stepArb = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom('x', ' ', '(', '`', '-').map((text) => ({ type: text })) },
    {
        weight: 6,
        // Every chord the column rules answer, so none is left to a command of CodeMirror's own.
        arbitrary: fc.constantFrom(...COLUMN_KEYS.filter((key) => !key.page && key.rule !== 'enter' && key.rule !== 'escape').flatMap((key) => (key.key === undefined ? [] : [key.key]))),
    },
    { weight: 1, arbitrary: fc.constantFrom('Enter', 'Shift-Enter', 'Escape') },
)

type Step = string | { type: string }

/** The editor with the scenario's carets set: one on each of `count` lines, at `col` or the line's end. */
function placed(s: { lines: string[]; firstLine: number; count: number; col: number; width: number }): HeadlessEditor {
    const editor = editorFixture(`|${s.lines.join('\n')}`)
    const ranges = Array.from({ length: s.count }, (_, i) => {
        const line = editor.state.doc.line(s.firstLine + i)
        const head = Math.min(line.to, line.from + s.col)
        return EditorSelection.range(Math.min(line.to, head + s.width), head)
    })
    editor.dispatch(editor.state.update({ selection: EditorSelection.create(ranges), userEvent: 'select' }))
    return editor
}

function press(editor: HeadlessEditor, step: Step): void {
    // With one plain caret Escape gives the keyboard back to the page, which a headless editor has none of.
    const columns = columnsOf(editor.state)
    const ruled = columns !== null && (columns.state.sel.ranges.length > 1 || inVirtualSpace(columns.state.sel))
    if (step === 'Escape' && !ruled) return
    if (typeof step === 'string') editor.key(step)
    else editor.type(step.type)
}

const show = (step: Step) => (typeof step === 'string' ? step : `type ${JSON.stringify(step.type)}`)

/** The blocks of the text, as the lines their fences are on and the fence's own text. */
function blocksOf(editor: HeadlessEditor): string[] {
    const lines = editor.text().split('\n')
    return fencedBlocks(lines).map((block) => `${lines[block.start].trim()} … ${lines[block.end].trim()} @${block.fenceColumn}`)
}

describe('any keys at several carets in a block of code', { timeout: 30_000 }, () => {
    it('leave the document with the same blocks, and every caret in the code of one block or one caret alone', () => {
        fc.assert(
            fc.property(scenarioArb, fc.array(stepArb, { minLength: 1, maxLength: 8 }), (s, steps) => {
                const editor = placed(s)
                const blocks = blocksOf(editor)
                const trail: string[] = [JSON.stringify(editor.text())]
                for (const step of steps) {
                    press(editor, step)
                    trail.push(`${show(step)} -> ${JSON.stringify(editor.text())} ${JSON.stringify(editor.state.selection.ranges.map((r) => [r.anchor, r.head]))}`)
                    const says = trail.join('\n')
                    // A backtick typed onto a line can make or break a fence, as it can with one caret:
                    // that is the person's own edit to a fence, and the run stops there.
                    if (typeof step !== 'string' && step.type === '`') return
                    expect(blocksOf(editor), says).toEqual(blocks)
                    const { ranges } = editor.state.selection
                    // Back to one caret, the keys are the editor's usual ones, whose own properties
                    // are in fenced-code.property.test.ts: there a key may edit a fence line.
                    if (ranges.length === 1) return
                    const lines = editor.text().split('\n')
                    const found = fencedBlocks(lines)
                    const holders = new Set<number>()
                    for (const range of ranges) {
                        for (const pos of [range.from, range.to]) {
                            const line = editor.state.doc.lineAt(pos)
                            const holder = found.findIndex((block) => line.number - 1 > block.start && line.number - 1 < block.end)
                            expect(holder, `a caret outside code\n${says}`).toBeGreaterThanOrEqual(0)
                            holders.add(holder)
                            // Never left of the fence column, on a line long enough to have one.
                            const column = found[holder].fenceColumn
                            expect(pos - line.from, `a caret left of the fence column\n${says}`).toBeGreaterThanOrEqual(Math.min(column, line.text.length))
                        }
                    }
                    expect(holders.size, `carets in two blocks\n${says}`).toBe(1)
                }
            }),
            fuzz(500),
        )
    })

    // The rules are pinned over plain text (../code-columns.test.ts). This is the editor's side: the
    // changes it writes for them, the fence column of a bullet's block, the selection it holds.
    it('do to the block exactly what the column rules say, and nothing to the rest of the document', () => {
        fc.assert(
            fc.property(scenarioArb, fc.array(stepArb, { minLength: 1, maxLength: 8 }), (s, steps) => {
                const editor = placed(s)
                const trail: string[] = [JSON.stringify(editor.text())]
                for (const step of steps) {
                    const before = columnsOf(editor.state)
                    const key = typeof step === 'string' ? COLUMN_KEYS.find((found) => found.key === step) : undefined
                    const { sel } = before?.state ?? { sel: null }
                    // One plain caret is the editor's own, but for the keys that start a rectangle.
                    const ruled = sel !== null && (sel.ranges.length > 1 || inVirtualSpace(sel) || key?.always === true)
                    // Text typed at carets that each stand alone is CodeMirror's own typing, held to the next property.
                    const placedByRules = sel !== null && (sel.type !== 'stream' || inVirtualSpace(sel))
                    const typed = typeof step === 'string' || !placedByRules || !before ? null : typeText(before.state, step.type, before.options)
                    const expected = !before || !ruled ? null : typeof step === 'string' ? (key ? pressColumnKey(before.state, key.rule, before.options) : null) : typed
                    const around = (text: string, first: number, last: number) => [text.split('\n').slice(0, first - 1), text.split('\n').slice(last)]
                    const outside = before ? around(editor.text(), before.body.first, before.body.last) : null
                    press(editor, step)
                    trail.push(`${show(step)} -> ${JSON.stringify(editor.text())} ${JSON.stringify(editor.state.selection.ranges.map((r) => [r.anchor, r.head]))}`)
                    // A backtick can make or break a fence, and then the block is another block.
                    if (typeof step !== 'string' && step.type === '`') return
                    if (!expected || !before || !outside) continue
                    const says = trail.join('\n')
                    const after = columnsOf(editor.state)
                    expect(after, `the carets left the block\n${says}`).not.toBeNull()
                    expect(after!.state.text, `the block's code\n${says}`).toBe(expected.text)
                    expect(projected(after!.state.sel), `the selection\n${says}`).toEqual(projected(expected.sel))
                    // The rectangle and its places past the ends of lines are held, not only the ranges.
                    expect(after!.state.sel, `the selection held\n${says}`).toEqual(expected.sel)
                    expect(around(editor.text(), after!.body.first, after!.body.last), `the document around the block\n${says}`).toEqual(outside)
                }
            }),
            fuzz(800),
        )
    })

    it('type the same text on every line, as typing it on each line alone would', () => {
        fc.assert(
            // No bracket: over one selection a bracket wraps it, and over several it is typed (wrap-selection.ts).
            fc.property(scenarioArb, fc.constantFrom('x', 'ab', '.'), (s, text) => {
                const together = placed(s)
                const ranges = together.state.selection.ranges
                together.type(text)
                // The same edit a line at a time, last line first so no offset above it moves.
                const alone = placed(s)
                for (const range of [...ranges].reverse()) {
                    alone.dispatch(alone.state.update({ selection: EditorSelection.single(range.anchor, range.head), userEvent: 'select' }))
                    alone.type(text)
                }
                expect(together.text()).toBe(alone.text())
            }),
            fuzz(300),
        )
    })

    it('undo every step and the document is back', () => {
        fc.assert(
            fc.property(scenarioArb, fc.array(stepArb, { minLength: 1, maxLength: 6 }), (s, steps) => {
                const editor = placed(s)
                const before = editor.text()
                let pressed = 0
                for (const step of steps) {
                    press(editor, step)
                    pressed++
                    // One caret again: the rest would be the usual keys' undo, pinned elsewhere.
                    if (editor.state.selection.ranges.length === 1) break
                }
                for (let n = 0; n < pressed + 1; n++) editor.key('Mod-z')
                expect(editor.text()).toBe(before)
            }),
            fuzz(300),
        )
    })

    // Notepad++ gives a step's selection back with its text (`SCI_SETUNDOSELECTIONHISTORY`): undo the
    // selection that stood before the step, redo the one that stood after it, every caret and the
    // rectangle with its places past the ends of lines. Each edit here is a step of its own, so a
    // step's two selections are the states either side of it.
    it('undo every step and each gives back the text and the selection before it; redo each and it gives back the selection the rules left after it', () => {
        fc.assert(
            fc.property(scenarioArb, fc.array(stepArb, { minLength: 1, maxLength: 8 }), (s, steps) => {
                const editor = placed(s)
                type Side = { text: string; selection: string; columns: SavedColumns | null }
                const side = (state: EditorState): Side => ({ text: state.doc.toString(), selection: JSON.stringify(state.selection.toJSON()), columns: savedColumnsOf(state) })
                const made: { before: Side; after: Side; by: string; fences: boolean }[] = []
                const blocks = (state: EditorState) => JSON.stringify(fencedBlocks(state.doc.toString().split('\n')))
                const dispatch = editor.dispatch
                editor.dispatch = (tr) => {
                    dispatch(tr)
                    if (!tr.docChanged) return
                    made.push({ before: side(tr.startState), after: side(tr.state), by: trail.at(-1) ?? '', fences: blocks(tr.startState) !== blocks(tr.state) })
                    // Each edit a step of its own, so nothing typed joins the step before it.
                    dispatch(editor.state.update({ annotations: isolateHistory.of('full') }))
                }
                const trail: string[] = [JSON.stringify(editor.text())]
                for (const step of steps) {
                    trail.push(show(step))
                    press(editor, step)
                }
                editor.dispatch = dispatch
                const says = () => `${trail.join(', ')}\n${JSON.stringify(made.map((m) => m.by))}`
                for (const step of [...made].reverse()) {
                    historyStep(editor, 'Mod-z')
                    expect(side(editor.state), `undo of ${step.by}\n${says()}`).toEqual(step.before)
                }
                for (const step of made) {
                    historyStep(editor, 'Mod-y')
                    expect(editor.text(), `redo of ${step.by}\n${says()}`).toBe(step.after.text)
                    // The rules' edits give back the column selection they held; the editor's own, at several
                    // carets, the carets they left. With one caret the history's own rule stands, and so it
                    // does where the step made or broke a fence: the carets were kept by their block's code.
                    if (step.fences) continue
                    if (step.after.columns) expect(side(editor.state), `redo of ${step.by}\n${says()}`).toEqual(step.after)
                    else if (JSON.parse(step.after.selection).ranges.length > 1) expect(side(editor.state).selection, `redo of ${step.by}\n${says()}`).toBe(step.after.selection)
                }
            }),
            fuzz(400),
        )
    })
})

/**
 * The same rule with the document changing from three sides at once: the person's keys, another
 * member's edits, and undo and redo. A history step passes no transaction filter, so a listener
 * holds the carets after one (`selectionAfterHistory`); a headless editor has no view to run
 * it, so the test dispatches what the listener would (`testing/history-step.ts`). `spec/code-carets` checks the same rule over
 * every order of the three, on a document of three lines; this presses the real keys.
 */
describe('several carets while the document changes under them', { timeout: 30_000 }, () => {
    /** What another member does to the document, as the change that arrives here. */
    type Peer = 'line above' | 'line of code' | 'drop a line of code' | 'drop the closing fence' | 'write a fence at the end' | 'break the opening fence' | 'fence inside the block'

    const peerArb = fc.constantFrom<Peer>('line above', 'line of code', 'drop a line of code', 'drop the closing fence', 'write a fence at the end', 'break the opening fence', 'fence inside the block')

    /** The change a peer's edit makes to the text as it stands, or null where it has nothing to change. */
    function peerChange(editor: HeadlessEditor, peer: Peer): { from: number; to?: number; insert?: string } | null {
        const doc = editor.state.doc
        const lines = editor.text().split('\n')
        const block = fencedBlocks(lines)[0]
        if (peer === 'line above') return { from: 0, insert: 'more\n' }
        if (peer === 'write a fence at the end') return { from: doc.length, insert: '\n```' }
        if (!block) return null
        const opener = doc.line(block.start + 1)
        const closer = doc.line(block.end + 1)
        if (peer === 'line of code') return { from: opener.to, insert: `\n${' '.repeat(block.fenceColumn)}peer` }
        if (peer === 'drop the closing fence') return { from: closer.from - 1, to: closer.to }
        if (peer === 'break the opening fence') return { from: opener.from + block.fenceColumn, to: opener.from + block.fenceColumn + 1 }
        if (block.end - block.start < 2) return null
        const code = doc.line(block.start + 2)
        // A bare fence of the block's own, before its last line of code: the block ends there.
        if (peer === 'fence inside the block') return { from: doc.line(block.end).from, insert: `${' '.repeat(block.fenceColumn)}\`\`\`\n` }
        return { from: code.from, to: code.to + 1 }
    }

    type Event = { key: Step } | { peer: Peer } | { history: 'Mod-z' | 'Mod-y' }

    const eventArb: fc.Arbitrary<Event> = fc.oneof(
        { weight: 6, arbitrary: stepArb.map((key) => ({ key })) },
        { weight: 3, arbitrary: peerArb.map((peer) => ({ peer })) },
        { weight: 2, arbitrary: fc.constantFrom<'Mod-z' | 'Mod-y'>('Mod-z', 'Mod-y').map((history) => ({ history })) },
    )

    function apply(editor: HeadlessEditor, event: Event): string {
        if ('key' in event) {
            press(editor, event.key)
            return show(event.key)
        }
        if ('peer' in event) {
            const change = peerChange(editor, event.peer)
            // As a change from outside arrives: marked so, and no part of this editor's own history.
            if (change) editor.dispatch(editor.state.update({ changes: change, annotations: [EXTERNAL.of(true), Transaction.addToHistory.of(false)] }))
            return `peer: ${event.peer}`
        }
        historyStep(editor, event.history)
        return event.history
    }

    it('leaves one caret, or several in the code of one block, after every step', () => {
        fc.assert(
            fc.property(scenarioArb, fc.array(eventArb, { minLength: 1, maxLength: 10 }), (s, events) => {
                const editor = placed(s)
                const trail: string[] = [JSON.stringify(editor.text())]
                for (const event of events) {
                    const did = apply(editor, event)
                    const { ranges, main } = editor.state.selection
                    trail.push(`${did} -> ${JSON.stringify(editor.text())} ${JSON.stringify(ranges.map((r) => [r.anchor, r.head]))}`)
                    if (ranges.length === 1) continue
                    const body = codeBodyAt(editor.state, main.head)
                    expect(body, `the main caret is in no code\n${trail.join('\n')}`).not.toBeNull()
                    for (const range of ranges) {
                        for (const pos of [range.from, range.to]) {
                            const line = editor.state.doc.lineAt(pos)
                            expect(line.number >= body!.first && line.number <= body!.last, `a caret outside the block's code\n${trail.join('\n')}`).toBe(true)
                        }
                    }
                }
            }),
            fuzz(600),
        )
    })
})
