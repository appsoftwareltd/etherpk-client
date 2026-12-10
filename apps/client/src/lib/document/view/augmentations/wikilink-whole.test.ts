import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'

import { editorAnalysis } from '../analysis/editor-analysis'
import { wholeWikilinkRanges, wikilinkWholeAugmentation } from './wikilink-whole'

// A wikilink is kept whole on a row (Editor Content Rules → Wikilinks): each link the document
// writes, brackets and all, is one box the browser moves to the next row whole, and a link written
// inside another is part of the outer one's box, never a box of its own. Which ranges get a box is
// provable from the text; how the rows fall is the browser's (tests-client/wikilink-wrap.test.ts).

function ranges(doc: string): string[] {
    const state = EditorState.create({ doc, extensions: [editorAnalysis()] })
    return wholeWikilinkRanges(state).map(({ from, to }) => doc.slice(from, to))
}

describe('the ranges kept whole', () => {
    it('are each link, brackets included', () => {
        expect(ranges('- see [[Kitchen Garden Notes]] and [[2026-03-14]] today')).toEqual(['[[Kitchen Garden Notes]]', '[[2026-03-14]]'])
    })

    it('are the outer link of a scoped concept, with the link inside it in the same box', () => {
        expect(ranges('- the [[[[Garden]] Notes]] page')).toEqual(['[[[[Garden]] Notes]]'])
    })

    it('take in what is written against a link, up to the white space either side', () => {
        expect(ranges('- water ([[Kitchen]]), then "[[Shed]]". Done')).toEqual(['([[Kitchen]]),', '"[[Shed]]".'])
    })

    it('are one box for two links written against each other', () => {
        expect(ranges('- [[Garden]]/[[Shed]] and [[Kitchen]]')).toEqual(['[[Garden]]/[[Shed]]', '[[Kitchen]]'])
    })

    it('leave links in code alone, which are no links', () => {
        expect(ranges('- `[[Garden]]` and [[Shed]]\n```\n[[Kitchen]]\n```')).toEqual(['[[Shed]]'])
    })

    it('are every link of every line, in document order, two written against each other in one', () => {
        expect(ranges('[[Garden]]\n- [[Shed]][[Kitchen]] and [[Beds]]')).toEqual(['[[Garden]]', '[[Shed]][[Kitchen]]', '[[Beds]]'])
    })
})

describe('the box around a link', () => {
    it('is an outer decoration, so no other mark on the link splits it', () => {
        const state = EditorState.create({ extensions: [editorAnalysis(), wikilinkWholeAugmentation()] })
        expect(state.facet(EditorView.outerDecorations)).toHaveLength(1)
    })
})

describe('the ranges kept whole, between two places', () => {
    const doc = '- [[Garden]] and [[Shed]]\n- the [[[[Garden]] Notes]]\n- [[Kitchen]]'
    const state = EditorState.create({ doc, extensions: [editorAnalysis()] })
    const slice = (from: number, to: number) => wholeWikilinkRanges(state, from, to).map((r) => doc.slice(r.from, r.to))

    it('are the links that reach into the range, a scoped concept whole even from inside it', () => {
        const second = doc.indexOf('- the')
        expect(slice(second, second + 5)).toEqual([])
        expect(slice(doc.indexOf('Notes'), doc.indexOf('Notes') + 2)).toEqual(['[[[[Garden]] Notes]]'])
        expect(slice(0, doc.length)).toEqual(['[[Garden]]', '[[Shed]]', '[[[[Garden]] Notes]]', '[[Kitchen]]'])
        expect(slice(doc.indexOf('Shed'), doc.indexOf('Kitchen'))).toEqual(['[[Shed]]', '[[[[Garden]] Notes]]', '[[Kitchen]]'])
    })
})
