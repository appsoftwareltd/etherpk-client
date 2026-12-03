import { EditorState } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { conceptKey } from '../../../storage/fs/identity'
import { wikilinkSegmentsInSource } from '../../wikilink/source'
import { analysisFor, editorAnalysis } from '../analysis/editor-analysis'
import { buildWikilinkDecorations, nextWikilinkDecorations, type WikilinkAugmentationOptions } from './wikilink'
import { closesWikilink, hasIndicators, type WikilinkIndicators, WikilinkIndicatorsWidget } from './wikilink-indicators'

/**
 * A link's indicators over any run of edits. Typing on one line patches that line's decorations and
 * leaves the rest as they were, so the rule is that the patched set never differs from one built
 * from nothing: no indicator left behind where its link was, none drawn twice, none missing. And a
 * indicator is drawn for exactly the links whose page has one, straight after their closing brackets.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261203 : Number(seed) }
}

const INDICATORS: Record<string, WikilinkIndicators> = {
    garden: { favourite: true, protected: false },
    diary: { favourite: false, protected: true },
    shed: { favourite: true, protected: true },
    '[[garden]] notes': { favourite: true, protected: false },
}
const NONE: WikilinkIndicators = { favourite: false, protected: false }

const options: WikilinkAugmentationOptions = {
    isMissing: (concept) => conceptKey(concept) === 'kitchen',
    indicators: (concept) => INDICATORS[conceptKey(concept)] ?? NONE,
}

/** Every decoration of a set as plain data: the links by class and concept, the widgets by what they draw. */
function drawn(decorations: DecorationSet, length: number): string[] {
    const out: string[] = []
    decorations.between(0, length, (from, to, decoration) => {
        const widget: unknown = decoration.spec.widget
        if (widget instanceof WikilinkIndicatorsWidget) out.push(`${from} indicators ${widget.concept} ${JSON.stringify(widget.indicators)}`)
        else out.push(`${from}-${to} ${String(decoration.spec.class)} ${String(decoration.spec.attributes?.['data-concept'])}`)
    })
    return out
}

type Step = { kind: 'insert'; at: number; text: string; together?: boolean } | { kind: 'remove'; from: number; length: number; together?: boolean }

const TEXTS = ['[[Garden]]', '[[Diary]]', '[[Shed]]', '[[Kitchen]]', '[[[[Garden]] Notes]]', '[[', ']]', '[', ']', 'x', ' ', '`', '\n', '\n- ', '```\n', '---\n']

const step: fc.Arbitrary<Step> = fc.oneof(
    // `together`: this edit and the one before it reach the editor in one update, as two transactions dispatched at once do.
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('insert' as const), at: fc.nat(120), text: fc.constantFrom(...TEXTS), together: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('remove' as const), from: fc.nat(120), length: fc.integer({ min: 1, max: 6 }), together: fc.boolean() }) },
)

const START = ['', '- water the [[Garden]]\n- see [[Diary]] and [[Kitchen]]\n', '- [[[[Garden]] Notes]] in the [[Shed]]\n  - [[Shed]][[Garden]]\n']

describe("a link's indicators, over any run of edits", () => {
    it('are the ones a build from nothing draws, after every edit', () => {
        fc.assert(
            fc.property(fc.constantFrom(...START), fc.array(step, { maxLength: 40 }), (doc, steps) => {
                let state = EditorState.create({ doc, extensions: [editorAnalysis()] })
                let decorations = buildWikilinkDecorations(state, options).decorations
                const edit = (next: Step) => {
                    const length = state.doc.length
                    const from = Math.min(next.kind === 'insert' ? next.at : next.from, length)
                    return state.update({
                        changes: next.kind === 'insert' ? { from, insert: next.text } : { from, to: Math.min(from + next.length, length) },
                        // An edit of the person's own, as typing is: what the analysis patches a line for.
                        userEvent: next.kind === 'insert' ? 'input.type' : 'delete.backward',
                    })
                }
                for (let i = 0; i < steps.length; i++) {
                    const first = edit(steps[i])
                    state = first.state
                    let changes = first.changes
                    let edits = first.docChanged ? 1 : 0
                    // Two edits in one update: the decorations hear of both at once, with the changes of both.
                    if (steps[i + 1]?.together) {
                        const second = edit(steps[++i])
                        state = second.state
                        changes = changes.compose(second.changes)
                        if (second.docChanged) edits++
                    }
                    decorations = nextWikilinkDecorations(decorations, changes, state, options, edits)
                    const fresh = buildWikilinkDecorations(state, options).decorations
                    expect(drawn(decorations, state.doc.length)).toEqual(drawn(fresh, state.doc.length))
                }
            }),
            fuzz(300),
        )
    })

    it('are drawn once for each link whose page has one, straight after its closing brackets', () => {
        fc.assert(
            fc.property(fc.constantFrom(...START), fc.array(step, { maxLength: 40 }), (doc, steps) => {
                let state = EditorState.create({ doc, extensions: [editorAnalysis()] })
                for (const next of steps) {
                    const length = state.doc.length
                    const from = Math.min(next.kind === 'insert' ? next.at : next.from, length)
                    state = state.update({
                        changes: next.kind === 'insert' ? { from, insert: next.text } : { from, to: Math.min(from + next.length, length) },
                    }).state
                }
                const analysis = analysisFor(state)
                // The links of the document, each once: a link in pieces is named by every piece.
                const links = new Map<number, string>()
                for (const segment of analysis.wikilinks) links.set(segment.wikilink.end + 1, segment.wikilink.concept)
                const expected = [...links]
                    .filter(([, concept]) => hasIndicators(options.indicators!(concept)))
                    .sort(([a], [b]) => a - b)
                    .map(([at, concept]) => `${at} ${concept}`)
                const indicators: string[] = []
                buildWikilinkDecorations(state, options).decorations.between(0, state.doc.length, (at, _to, decoration) => {
                    const widget: unknown = decoration.spec.widget
                    if (!(widget instanceof WikilinkIndicatorsWidget)) return
                    indicators.push(`${at} ${widget.concept}`)
                    // After the brackets, never inside them: the two characters before it close a link.
                    expect(state.doc.sliceString(at - 2, at)).toBe(']]')
                })
                expect(indicators).toEqual(expected)
            }),
            fuzz(300),
        )
    })

    // A line knows which piece closes a link from the parser's offsets. A table's cell has only the
    // pieces' text (inline-parts.ts) and reads it from the brackets: the two must name the same piece.
    it('follow the same piece of a link on a line and in a cell', () => {
        const piece = fc.constantFrom('[[', ']]', '[', ']', 'Garden', ' Notes', ' ', 'x', '`', '|')
        fc.assert(
            fc.property(fc.array(piece, { maxLength: 14 }), (pieces) => {
                const line = pieces.join('')
                for (const segment of wikilinkSegmentsInSource(line)) {
                    expect(closesWikilink(line.slice(segment.start, segment.end))).toBe(segment.end === segment.wikilink.end + 1)
                }
            }),
            fuzz(1000),
        )
    })
})
