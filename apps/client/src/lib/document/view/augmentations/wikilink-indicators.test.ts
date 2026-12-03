import { codeFolding, foldEffect } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
import { describe, expect, it } from 'vitest'

import { editorAnalysis } from '../analysis/editor-analysis'
import { buildWikilinkDecorations } from './wikilink'
import { closesWikilink, hasIndicators, type WikilinkIndicators, WikilinkIndicatorsWidget } from './wikilink-indicators'

// The indicators a link wears after its closing brackets: the star of a favourite and the padlock of a
// Protected Document. What is drawn and where is provable from the decorations, with no DOM. How
// the icons look, and that a click on them opens the page, is the browser's
// (tests-client/wikilink-indicators.test.ts).

const NONE: WikilinkIndicators = { favourite: false, protected: false }

interface DrawnIndicators {
    at: number
    concept: string
    favourite: boolean
    protected: boolean
}

/** Every indicators widget of a decoration set, in document order. */
function drawnIndicators(decorations: DecorationSet, length: number): DrawnIndicators[] {
    const out: DrawnIndicators[] = []
    decorations.between(0, length, (from, _to, decoration) => {
        const widget: unknown = decoration.spec.widget
        if (widget instanceof WikilinkIndicatorsWidget) out.push({ at: from, concept: widget.concept, ...widget.indicators })
    })
    return out
}

function indicatorsIn(doc: string, indicators: Record<string, Partial<WikilinkIndicators>>, fold?: { from: number; to: number }): DrawnIndicators[] {
    let state = EditorState.create({ doc, extensions: [editorAnalysis(), codeFolding()] })
    if (fold) state = state.update({ effects: foldEffect.of(fold) }).state
    const built = buildWikilinkDecorations(state, { indicators: (concept) => ({ ...NONE, ...indicators[concept] }) })
    return drawnIndicators(built.decorations, doc.length)
}

/** The offset just past the closing brackets of the first `[[concept]]` in `doc`. */
function after(doc: string, link: string): number {
    return doc.indexOf(link) + link.length
}

describe("a link's indicators", () => {
    it('puts a star after the closing brackets of a link to a favourite', () => {
        const doc = '- water the [[Garden]] today'
        expect(indicatorsIn(doc, { Garden: { favourite: true } })).toEqual([
            { at: after(doc, '[[Garden]]'), concept: 'Garden', favourite: true, protected: false },
        ])
    })

    it('puts a padlock after a link to a Protected Document', () => {
        const doc = '- see [[Diary]]'
        expect(indicatorsIn(doc, { Diary: { protected: true } })).toEqual([{ at: doc.length, concept: 'Diary', favourite: false, protected: true }])
    })

    it('draws both in one widget when the page is both', () => {
        const doc = '[[Diary]]'
        expect(indicatorsIn(doc, { Diary: { favourite: true, protected: true } })).toEqual([{ at: doc.length, concept: 'Diary', favourite: true, protected: true }])
    })

    it('draws nothing after a link whose page is neither', () => {
        expect(indicatorsIn('- see [[Kitchen]] and [[Garden]]', {})).toEqual([])
    })

    it('indicators each link of a line by its own page', () => {
        const doc = '- [[Garden]][[Kitchen]] then [[Diary]]'
        expect(indicatorsIn(doc, { Garden: { favourite: true }, Diary: { protected: true } })).toEqual([
            { at: after(doc, '[[Garden]]'), concept: 'Garden', favourite: true, protected: false },
            { at: doc.length, concept: 'Diary', favourite: false, protected: true },
        ])
    })

    it('indicators a link inside another after its own brackets, and the outer link after the last', () => {
        const doc = '- [[[[Garden]] Notes]] here'
        expect(indicatorsIn(doc, { Garden: { favourite: true }, '[[Garden]] Notes': { protected: true } })).toEqual([
            { at: after(doc, '[[Garden]]'), concept: 'Garden', favourite: true, protected: false },
            { at: after(doc, '[[[[Garden]] Notes]]'), concept: '[[Garden]] Notes', favourite: false, protected: true },
        ])
    })

    it('draws one widget for the outer link, however many links it holds', () => {
        const doc = '[[[[Garden]] and [[Kitchen]]]]'
        expect(indicatorsIn(doc, { '[[Garden]] and [[Kitchen]]': { favourite: true } })).toEqual([
            { at: doc.length, concept: '[[Garden]] and [[Kitchen]]', favourite: true, protected: false },
        ])
    })

    it('draws nothing for a link in code or in frontmatter, which is no link', () => {
        const indicators = { Garden: { favourite: true } }
        expect(indicatorsIn('- `[[Garden]]`', indicators)).toEqual([])
        expect(indicatorsIn('```\n[[Garden]]\n```', indicators)).toEqual([])
        expect(indicatorsIn('---\nrelated: "[[Garden]]"\n---\nbody', indicators)).toEqual([])
    })
})

// A widget that stands where hidden text ends is not hidden with it, so a link that ends there has
// no widget: its indicators would be drawn beside text that names no link.
describe("a link's indicators beside hidden text", () => {
    const GARDEN = { Garden: { favourite: true } }

    it('are not drawn for a link that ends a fold, and are for the same link unfolded', () => {
        const doc = '- Projects\n  - [[Garden]]\n- see [[Garden]]'
        const hidden = { from: doc.indexOf('\n'), to: doc.indexOf('\n- see') }
        const shown = doc.length
        expect(indicatorsIn(doc, GARDEN).map((indicator) => indicator.at)).toEqual([hidden.to, shown])
        expect(indicatorsIn(doc, GARDEN, hidden).map((indicator) => indicator.at)).toEqual([shown])
    })

    it('are drawn for a link inside a fold, which the fold hides whole', () => {
        const doc = '- Projects\n  - [[Garden]] beans\n  - peas'
        const hidden = { from: doc.indexOf('\n'), to: doc.length }
        expect(indicatorsIn(doc, GARDEN, hidden).map((indicator) => indicator.at)).toEqual([doc.indexOf(']]') + 2])
    })

    it("are not drawn for a link that ends a bullet's table, whose text the grid hides: the cell has them", () => {
        const doc = '- | Place | Note\n  | --- | ---\n  | beans | [[Garden]]\nafter [[Garden]]'
        expect(indicatorsIn(doc, GARDEN).map((indicator) => indicator.at)).toEqual([doc.length])
        // A table at the margin is replaced whole, its end with it.
        const plain = '| Place | Note\n| --- | ---\n| beans | [[Garden]]'
        expect(indicatorsIn(plain, GARDEN).map((indicator) => indicator.at)).toEqual([plain.length])
    })
})

describe('hasIndicators', () => {
    it('is true for a favourite, a Protected Document, or both', () => {
        expect(hasIndicators(NONE)).toBe(false)
        expect(hasIndicators({ favourite: true, protected: false })).toBe(true)
        expect(hasIndicators({ favourite: false, protected: true })).toBe(true)
    })
})

describe('closesWikilink', () => {
    // A table's cell draws a link in the pieces the read-only surfaces use, one for each stretch
    // owned by a link: the piece that ends a link is the one its indicators follow.
    it('is true of the piece that holds the closing brackets of a link', () => {
        expect(closesWikilink('[[Garden]]')).toBe(true)
        expect(closesWikilink(' Notes]]')).toBe(true)
        expect(closesWikilink(']]')).toBe(true)
    })

    it('is false of the pieces before it', () => {
        expect(closesWikilink('[[')).toBe(false)
        expect(closesWikilink('[[Types of ')).toBe(false)
    })
})
