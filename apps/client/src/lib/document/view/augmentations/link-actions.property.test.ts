import { EditorState } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { blockBodyEnd, branchRange, parentIndex } from '../../outliner'
import { analysisFor, editorAnalysis } from '../analysis/editor-analysis'
import type { ClientLinkActions } from '#lib/surface/link-actions.js'

import { editorDocument } from '../editor-document'
import { buildLinkActionDecorations, childBulletChange, LinkActionsWidget, nextLinkActionDecorations } from './link-actions'
import { isProtectedDocumentFacet } from './protected-document'

/**
 * The empty answer bullet a link's button puts in (Flashcards' Add an answer) lands straight after
 * the bullet it was pressed on, inside its branch, whatever the outline around it: bullets at any
 * indentation, continuation lines, paragraphs, fenced blocks, tables and a frontmatter. Every other
 * line keeps the parent it had, so the outline only gains the one line.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

/**
 * Lines an outline is made of, at indentations a person writes: bullets indented with spaces or
 * tabs, text of a bullet at its content column and short of it, lines of spaces alone, paragraphs,
 * fences, tables and headings.
 */
const lineArb = fc.oneof(
    { weight: 6, arbitrary: fc.tuple(fc.constantFrom('', '  ', '    ', '      ', '   ', '\t', '\t\t'), fc.constantFrom('- What do beans climb? [[Flashcard]]', '- poles', '- [ ] water the beans', '* basil', '1. mint')).map(([indent, text]) => indent + text) },
    { weight: 3, arbitrary: fc.constantFrom('  continued on a second line', ' text', '   more text', '\tunder a tab', 'A paragraph about the garden', '', ' ', '    ') },
    { weight: 1, arbitrary: fc.constantFrom('```', '  ```', '| Bed | Crop |', '| --- | --- |', '# Herbs', '- ## Beds') },
)

const documentArb = fc.tuple(fc.boolean(), fc.array(lineArb, { minLength: 1, maxLength: 14 })).map(([frontmatter, lines]) => (frontmatter ? ['---', 'title: Garden', '---', ...lines] : lines).join('\n'))

function state(doc: string): EditorState {
    return EditorState.create({ doc, extensions: [editorAnalysis(), isProtectedDocumentFacet.of(() => false)] })
}

/** The body lines of `state` a button would stand on: each holding a link to the Flashcard page. */
function markerLines(state: EditorState, bodyStart: number): number[] {
    const lines = new Set<number>()
    for (const segment of analysisFor(state).wikilinks) {
        if (segment.wikilink.concept.toLowerCase() === 'flashcard') lines.add(state.doc.lineAt(segment.wikilink.start).number - 1 - bodyStart)
    }
    return [...lines]
}

describe("a link button's empty answer bullet", () => {
    it('is the first child of the bullet pressed on, and leaves every other line its parent', () => {
        // How many presses put a bullet in: a function that refused every press would pass every
        // assertion below, so the property counts them and asks for a share of the runs.
        let added = 0
        let pressed = 0
        fc.assert(
            fc.property(documentArb, fc.nat(20), (doc, at) => {
                const before = state(doc)
                const bodyStart = doc.startsWith('---\n') ? 3 : 0
                // A line a button would be drawn on, which is where a press comes from.
                const markers = markerLines(before, bodyStart)
                if (markers.length === 0) return
                const line = markers[at % markers.length]
                pressed += 1
                const change = childBulletChange(before, line)
                if (!change) return
                added += 1
                const after = before.update(change).state
                const was = before.doc.toString().split('\n')
                const now = after.doc.toString().split('\n')
                expect(now.length).toBe(was.length + 1)
                const newLine = after.doc.lineAt(change.changes.from + 1).number - 1
                expect(now[newLine].trim()).toBe('-')
                expect(after.selection.main.head).toBe(after.doc.line(newLine + 1).to)
                const owner = line + bodyStart
                // It comes straight after the bullet's own lines, as the bullet's own child, as the
                // outliner reads a parent.
                expect(newLine).toBe(blockBodyEnd(now, owner) + 1)
                expect(branchRange(now, owner).end).toBeGreaterThanOrEqual(newLine)
                expect(parentIndex(now, newLine), `the new line of\n${doc}`).toBe(owner)
                for (let i = 0; i < was.length; i++) {
                    const moved = i < newLine ? i : i + 1
                    const parent = parentIndex(was, i)
                    const expected = parent === null ? null : parent < newLine ? parent : parent + 1
                    // A line that was a child of the owner after the new bullet stays the owner's child.
                    expect(parentIndex(now, moved), `line ${i} of\n${doc}`).toBe(expected)
                }
            }),
            fuzz(600),
        )
        // A good share of the presses are on a bullet in an ordinary outline, and those take the bullet.
        expect(pressed).toBeGreaterThan(0)
        expect(added / pressed).toBeGreaterThan(0.25)
    })
})

/**
 * The buttons over any run of edits. Typing on one line asks about that line's links and moves the
 * other rows with the text, so the rule is that the patched set never differs from one built from
 * nothing: no row left where its link was, none drawn twice, none missing, and none still saying
 * what its extension answered for another line or other words.
 */

/** A registration whose button says what it was told, so a row drawn from a stale answer reads differently. */
const telling: ClientLinkActions = {
    concept: 'Flashcard',
    extensionName: 'Flashcards',
    actions: (target) => [{ id: 'flashcards.review', icon: 'flashcards', label: `${target.line}: ${target.text}`, run: () => {} }],
    subscribe: () => () => {},
}

/** `Card` is an alias of the Flashcard page. */
const pageOf = (concept: string) => (concept.toLowerCase() === 'card' ? 'flashcard' : concept.toLowerCase())

/** Where each row of buttons stands, and what its buttons say. */
function rows(decorations: DecorationSet, length: number): string[] {
    const out: string[] = []
    decorations.between(0, length, (from, _to, decoration) => {
        const widget: unknown = decoration.spec.widget
        if (widget instanceof LinkActionsWidget) out.push(`${from} ${widget.actions.map((action) => action.label).join(' | ')}`)
    })
    return out
}

type Step = { kind: 'insert'; at: number; text: string; together?: boolean } | { kind: 'remove'; from: number; length: number; together?: boolean }

const TEXTS = ['[[Flashcard]]', '[[card]]', '[[Kitchen]]', '[[[[Flashcard]] Tips]]', '[[', ']]', '[', ']', 'x', ' ', '$', '`', '|', '\n', '\n- ', '\n  - ', '```\n', '---\n']

const stepArb: fc.Arbitrary<Step> = fc.oneof(
    // `together`: this edit and the one before it reach the editor in one update, as two transactions dispatched at once do.
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('insert' as const), at: fc.nat(120), text: fc.constantFrom(...TEXTS), together: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('remove' as const), from: fc.nat(120), length: fc.integer({ min: 1, max: 6 }), together: fc.boolean() }) },
)

const START = ['', '- What do beans climb? [[Flashcard]]\n  - Poles\n- Basil likes sun [[card]] [[Kitchen]]\n', '---\ntitle: Garden\n---\n- [[[[Flashcard]] Tips]] in the shed\n  - [[Flashcard]][[card]]\n']

describe("a link's buttons, over any run of edits", () => {
    it('are the ones a build from nothing draws, after every edit', () => {
        let patched = 0
        fc.assert(
            fc.property(fc.constantFrom(...START), fc.array(stepArb, { maxLength: 40 }), (doc, steps) => {
                let s = EditorState.create({ doc, extensions: [editorAnalysis(), isProtectedDocumentFacet.of(() => false), editorDocument.of({ concept: 'Garden' })] })
                const whole = () => [{ from: 0, to: s.doc.length }]
                let decorations = buildLinkActionDecorations(s, [telling], pageOf, whole()).decorations
                const edit = (next: Step) => {
                    const length = s.doc.length
                    const from = Math.min(next.kind === 'insert' ? next.at : next.from, length)
                    return s.update({
                        changes: next.kind === 'insert' ? { from, insert: next.text } : { from, to: Math.min(from + next.length, length) },
                        // An edit of the person's own, as typing is: what the analysis patches a line for.
                        userEvent: next.kind === 'insert' ? 'input.type' : 'delete.backward',
                    })
                }
                for (let i = 0; i < steps.length; i++) {
                    const first = edit(steps[i])
                    s = first.state
                    let changes = first.changes
                    let edits = first.docChanged ? 1 : 0
                    // Two edits in one update: the buttons hear of both at once, with the changes of both.
                    if (steps[i + 1]?.together) {
                        const second = edit(steps[++i])
                        s = second.state
                        changes = changes.compose(second.changes)
                        if (second.docChanged) edits++
                    }
                    const next = nextLinkActionDecorations(decorations, changes, s, [telling], pageOf, whole(), edits)
                    if (next.lineLocal && !changes.empty) patched += 1
                    decorations = next.decorations
                    expect(rows(decorations, s.doc.length)).toEqual(rows(buildLinkActionDecorations(s, [telling], pageOf, whole()).decorations, s.doc.length))
                }
            }),
            fuzz(300),
        )
        // The line-local path was taken: a build from nothing after every edit would pass the rule too.
        expect(patched).toBeGreaterThan(0)
    })
})
