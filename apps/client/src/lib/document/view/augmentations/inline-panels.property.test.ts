import { EditorState } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { analysisFor, editorAnalysis } from '../analysis/editor-analysis'
import { panelFencedBlocks } from '../outliner-context'
import { addInlinePanel, inlinePanelsField, inlinePanelWidgets, panelAnchorFor, panelCloseReason, planPanelInsert, removeInlinePanel } from './inline-panels'
import { isProtectedDocumentFacet } from './protected-document'

/**
 * A panel is never held in a Protected Document, whatever order things happen in: panels opening
 * and closing, text typed, removed or arriving whole, and the document becoming protected or
 * ordinary again between them. A document's own answer changes outside the editor (its stored text
 * is read, another device protects it), so the editor learns of it only at its next transaction:
 * after every transaction, a protected document holds no panel and draws none.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261124 : Number(seed) }
}

type Step =
    | { kind: 'open'; id: number; at: number; end: boolean }
    | { kind: 'close'; id: number }
    | { kind: 'insert'; at: number; text: string }
    | { kind: 'remove'; from: number; length: number }
    | { kind: 'protect'; on: boolean }
    | { kind: 'tick' }

const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('open' as const), id: fc.integer({ min: 1, max: 3 }), at: fc.nat(60), end: fc.boolean() }),
    fc.record({ kind: fc.constant('close' as const), id: fc.integer({ min: 1, max: 3 }) }),
    fc.record({ kind: fc.constant('insert' as const), at: fc.nat(60), text: fc.constantFrom('- water the beans\n', 'x', '\n', '  - basil\n', '---\ntitle: Diary\n---\n```etherpk-cipher\nv1:c2VjcmV0\n```\n') }),
    fc.record({ kind: fc.constant('remove' as const), from: fc.nat(60), length: fc.nat(12) }),
    fc.record({ kind: fc.constant('protect' as const), on: fc.boolean() }),
    fc.record({ kind: fc.constant('tick' as const) }),
)

/** Text that makes and breaks fenced blocks and a frontmatter around whatever lines are there. */
const fenceText = fc.constantFrom('```\n', '```js\n', '````\n', '  ```\n', '- ```\n', '---\n', 'water the beans\n', '- basil\n', '\n', '`', '| Bed | Rows |\n| --- | --- |\n| beans | 4 |\n', '| x |\n')

/** A caret move: which blocks are drawn follows the caret (a fence still being typed is text). */
type CaretStep = { kind: 'caret'; at: number }

const fenceStep: fc.Arbitrary<Step | CaretStep> = fc.oneof(
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('caret' as const), at: fc.nat(80) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('open' as const), id: fc.integer({ min: 1, max: 3 }), at: fc.nat(80), end: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('close' as const), id: fc.integer({ min: 1, max: 3 }) }) },
    { weight: 6, arbitrary: fc.record({ kind: fc.constant('insert' as const), at: fc.nat(80), text: fenceText }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('remove' as const), from: fc.nat(80), length: fc.nat(6) }) },
)

describe('inline panels, over any order of events', () => {
    it('are never drawn between two lines of one fenced block or of a table, or inside the frontmatter', () => {
        // A panel's line can end up inside either: fences or delimiters typed around it, here or on
        // another device, or text removed between them. After every transaction each panel is drawn
        // beneath a line that is outside every block, a block's closing fence or the frontmatter's
        // closing delimiter.
        fc.assert(
            fc.property(fc.constantFrom('', 'first\nmiddle\nlast\n', '- Garden\n  - beans\n- Kitchen\n', '```\none\ntwo\n```\nafter\n'), fc.array(fenceStep, { maxLength: 30 }), (doc, steps) => {
                let state = EditorState.create({ doc, extensions: [editorAnalysis(), inlinePanelsField, isProtectedDocumentFacet.of(() => false)] })
                const trail: string[] = []
                for (const next of steps) {
                    const length = state.doc.length
                    if (next.kind === 'open') {
                        const lineStart = next.end ? state.doc.lineAt(length).from : state.doc.lineAt(Math.min(next.at, length)).from
                        state = state.update({ effects: addInlinePanel.of({ id: next.id, lineStart, mode: next.end ? 'end' : 'line' }) }).state
                    } else if (next.kind === 'close') state = state.update({ effects: removeInlinePanel.of(next.id) }).state
                    else if (next.kind === 'insert') state = state.update({ changes: { from: Math.min(next.at, length), insert: next.text } }).state
                    else if (next.kind === 'remove') {
                        const from = Math.min(next.from, length)
                        state = state.update({ changes: { from, to: Math.min(from + next.length, length) } }).state
                    } else if (next.kind === 'caret') state = state.update({ selection: { anchor: Math.min(next.at, length) } }).state
                    trail.push(`${JSON.stringify(next)} -> ${JSON.stringify(state.doc.toString())}`)
                    // The blocks as they are drawn, which is what a panel must stand clear of.
                    const blocks = panelFencedBlocks(state)
                    const { frontmatterEnd, tables } = analysisFor(state)
                    for (const placement of inlinePanelWidgets(state)) {
                        const line = state.doc.lineAt(placement.pos)
                        const says = `panel ${placement.id} beneath line ${line.number}\n${trail.join('\n')}`
                        expect(placement.pos, says).toBe(line.to)
                        for (const block of blocks) expect(block.start <= line.number - 1 && line.number - 1 < block.end, `inside a block: ${says}`).toBe(false)
                        for (const table of tables) expect(table.startLine <= line.number - 1 && line.number - 1 < table.endLine, `inside a table: ${says}`).toBe(false)
                        if (line.from <= frontmatterEnd) expect(state.doc.lineAt(frontmatterEnd).number, `inside the frontmatter: ${says}`).toBe(line.number)
                    }
                }
            }),
            fuzz(500),
        )
    })

    it('hold and draw no panel in a Protected Document after any transaction', () => {
        fc.assert(
            fc.property(fc.constantFrom('', '- Garden\n- Kitchen\n'), fc.array(step, { maxLength: 30 }), (doc, steps) => {
                let protectedDocument = false
                let state = EditorState.create({ doc, extensions: [editorAnalysis(), inlinePanelsField, isProtectedDocumentFacet.of(() => protectedDocument)] })
                for (const next of steps) {
                    if (next.kind === 'protect') {
                        // Outside the editor: no transaction says so.
                        protectedDocument = next.on
                        continue
                    }
                    const length = state.doc.length
                    if (next.kind === 'open') {
                        const lineStart = next.end ? state.doc.lineAt(length).from : state.doc.lineAt(Math.min(next.at, length)).from
                        state = state.update({ effects: addInlinePanel.of({ id: next.id, lineStart, mode: next.end ? 'end' : 'line' }) }).state
                    } else if (next.kind === 'close') state = state.update({ effects: removeInlinePanel.of(next.id) }).state
                    else if (next.kind === 'insert') state = state.update({ changes: { from: Math.min(next.at, length), insert: next.text } }).state
                    else if (next.kind === 'remove') {
                        const from = Math.min(next.from, length)
                        state = state.update({ changes: { from, to: Math.min(from + next.length, length) } }).state
                    } else state = state.update({}).state
                    if (protectedDocument) {
                        expect(state.field(inlinePanelsField)).toEqual([])
                        expect(inlinePanelWidgets(state)).toEqual([])
                    }
                }
            }),
            fuzz(300),
        )
    })

    it('drop a panel nobody closed only where its opener is told that no panel can be there', () => {
        fc.assert(
            fc.property(fc.constantFrom('', '- Garden\n- Kitchen\n'), fc.array(step, { maxLength: 30 }), (doc, steps) => {
                let protectedDocument = false
                let state = EditorState.create({ doc, extensions: [editorAnalysis(), inlinePanelsField, isProtectedDocumentFacet.of(() => protectedDocument)] })
                const held = () => new Set(state.field(inlinePanelsField).map((spot) => spot.id))
                for (const next of steps) {
                    if (next.kind === 'protect') {
                        protectedDocument = next.on
                        continue
                    }
                    const before = held()
                    const length = state.doc.length
                    if (next.kind === 'open') {
                        const lineStart = next.end ? state.doc.lineAt(length).from : state.doc.lineAt(Math.min(next.at, length)).from
                        state = state.update({ effects: addInlinePanel.of({ id: next.id, lineStart, mode: next.end ? 'end' : 'line' }) }).state
                    } else if (next.kind === 'close') {
                        state = state.update({ effects: removeInlinePanel.of(next.id) }).state
                        before.delete(next.id)
                    } else if (next.kind === 'insert') state = state.update({ changes: { from: Math.min(next.at, length), insert: next.text } }).state
                    else if (next.kind === 'remove') {
                        const from = Math.min(next.from, length)
                        state = state.update({ changes: { from, to: Math.min(from + next.length, length) } }).state
                    } else state = state.update({}).state
                    // The editor took these out itself: what `closeDropped` closes, with the reason this state gives.
                    const after = held()
                    const dropped = [...before].filter((id) => !after.has(id))
                    if (dropped.length > 0) expect(panelCloseReason(state)).toBe('unavailable')
                    // And where a panel is told so, none could be opened: under the last line is the
                    // one place a panel opens wherever the caret is.
                    if (panelCloseReason(state) === 'unavailable') expect(panelAnchorFor(state, 'end')).toBeNull()
                }
            }),
            fuzz(300),
        )
    })

    it('keep every panel opened and not closed in a document that is never protected', () => {
        fc.assert(
            fc.property(fc.constantFrom('', '- Garden\n- Kitchen\n'), fc.array(step, { maxLength: 30 }), (doc, steps) => {
                let state = EditorState.create({ doc, extensions: [editorAnalysis(), inlinePanelsField, isProtectedDocumentFacet.of(() => false)] })
                const open = new Set<number>()
                for (const next of steps) {
                    const length = state.doc.length
                    if (next.kind === 'open') {
                        const lineStart = next.end ? state.doc.lineAt(length).from : state.doc.lineAt(Math.min(next.at, length)).from
                        state = state.update({ effects: addInlinePanel.of({ id: next.id, lineStart, mode: next.end ? 'end' : 'line' }) }).state
                        open.add(next.id)
                    } else if (next.kind === 'close') {
                        state = state.update({ effects: removeInlinePanel.of(next.id) }).state
                        open.delete(next.id)
                    } else if (next.kind === 'insert') state = state.update({ changes: { from: Math.min(next.at, length), insert: next.text } }).state
                    else if (next.kind === 'remove') {
                        const from = Math.min(next.from, length)
                        state = state.update({ changes: { from, to: Math.min(from + next.length, length) } }).state
                    } else state = state.update({}).state
                    expect(
                        state
                            .field(inlinePanelsField)
                            .map((spot) => spot.id)
                            .sort(),
                    ).toEqual([...open].sort())
                }
            }),
            fuzz(300),
        )
    })
})

/**
 * Where a panel's first block lands on the line it opened at, for any such line: an empty bullet or
 * an empty task (open or done, with or without the space after its box) is taken, the block in its
 * place at its indentation and no box left behind; a bullet or task with anything in it, a task tag
 * alone included, keeps its line and the block goes beneath it, deeper.
 */
describe('a panel’s first block, at the line it opened at', () => {
    const marker = fc.constantFrom('- ', '- [ ] ', '- [ ]', '- [x] ')
    const content = fc.constantFrom('', '', 'sow the peas', '#P1', '[[Garden]]')
    const block = fc.constantFrom('- Agent Chat\n  - What?\n    - Beans.', '- Beans\n- Peas', '```garden.plan\n{"id":"k1"}\n```')

    it('takes an empty bullet’s or empty task’s place, and goes beneath one with anything in it', () => {
        fc.assert(
            fc.property(marker, content, fc.boolean(), block, (mark, text, nested, saved) => {
                const own = `${nested ? '  ' : ''}${mark}${text}`
                const doc = `- Garden\n${own}\n- Kitchen`
                let state = EditorState.create({ doc, extensions: [editorAnalysis(), inlinePanelsField, isProtectedDocumentFacet.of(() => false)] })
                state = state.update({ effects: addInlinePanel.of({ id: 1, lineStart: state.doc.line(2).from, mode: 'line' }) }).state
                const plan = planPanelInsert(state, 1, saved)
                expect(plan, own).not.toBeNull()
                state = state.update({ changes: plan!.changes, effects: plan!.effects }).state
                const after = state.doc.toString().split('\n')
                const first = saved.split('\n')[0]
                const indent = nested ? '  ' : ''
                if (text.trim() === '') {
                    // Taken: the block's first line where the line was, a fence after a bare bullet marker.
                    expect(after[1], own).toBe(first.startsWith('- ') ? `${indent}${first}` : `${indent}- ${first}`)
                    expect(after.some((line) => /^\s*- \[[ x]\]\s*$/.test(line)), own).toBe(false)
                } else {
                    // Kept, with the block beneath it as its first child.
                    expect(after[1], own).toBe(own)
                    expect(after[2].length - after[2].trimStart().length, own).toBeGreaterThan(indent.length)
                }
                expect(after.at(-1)).toBe('- Kitchen')
            }),
            fuzz(300),
        )
    })
})
