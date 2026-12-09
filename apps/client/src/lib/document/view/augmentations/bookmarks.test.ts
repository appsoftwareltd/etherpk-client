/**
 * Which lines can be bookmarked (bookmarks.ts `bookmarkRefusal`): not a [[Draft]]'s, not protected
 * text, not a blank line (ADR 0159).
 */

import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { type Extension } from '@codemirror/state'

import { captureAnchor } from '../../bookmarks/anchor'
import { editorAnalysis } from '../analysis/editor-analysis'
import { blockPartNames, blockPartRange } from '../block-part-range'
import { editorDocument } from '../editor-document'
import { anchorLine, lineAnchor } from '../line-anchor'
import { shownRange } from '../shown-range'
import { bookmarkMarks, syncBookmarkMarks } from './bookmark-marks'
import { bookmarkRefusal, bookmarksAugmentation, drawnBookmarkLines } from './bookmarks'
import { isProtectedDocumentFacet } from './protected-document'

function stateOf(doc: string, options: { draft?: boolean; protectedDoc?: boolean } = {}) {
    return EditorState.create({
        doc,
        extensions: [
            editorDocument.of({ concept: 'Garden' }),
            bookmarksAugmentation({ draft: options.draft }),
            isProtectedDocumentFacet.of(() => options.protectedDoc ?? false),
        ],
    })
}

describe('bookmarkRefusal', () => {
    it('lets a line with words be bookmarked', () => {
        expect(bookmarkRefusal(stateOf('- water the beans'), 1)).toBeNull()
    })

    it('refuses a blank line, a Draft and protected text, saying why', () => {
        for (const empty of ['   ', '- ', '- [ ] ', '## ', '1. ', '  - ']) {
            expect(bookmarkRefusal(stateOf(`- water the beans\n${empty}`), 2), JSON.stringify(empty)).toMatch(/no words/)
        }
        expect(bookmarkRefusal(stateOf('- water the beans', { draft: true }), 1)).toMatch(/not written yet/)
        expect(bookmarkRefusal(stateOf('- water the beans', { protectedDoc: true }), 1)).toBe("Protected text can't be bookmarked.")
    })
})

// A bookmark on a line the editor does not show (a Block View, or a part editor, of a document whose
// other lines are bookmarked) is not drawn. Drawn, it stood on the first line shown, since the hidden
// lines before it are one block replaced at the top (found 2026-12-08 in the Flashcard Editor).
describe('which bookmarked lines are drawn', () => {
    it('every bookmarked line in an editor that shows the whole document', () => {
        const state = withMarks('- Kitchen\n- water the beans\n- Garden', [1, 2])
        expect(drawnBookmarkLines(state)).toEqual([1, 2])
    })

    it('only the lines a part editor shows', () => {
        const doc = '- Kitchen\n- water the beans\n  - at dawn\n- Garden'
        const state = withMarks(doc, [1, 3, 4], [lineAnchor(), shownRange(blockPartRange('nested', blockPartNames({ nested: 'Answer' }).nested))], doc.indexOf('- water'))
        expect(drawnBookmarkLines(state)).toEqual([3])
    })
})

/** A state with bookmarks on the 1-based `lines`, anchored at `anchor` for a part editor. */
function withMarks(doc: string, lines: number[], extensions: Extension[] = [], anchor = 0): EditorState {
    const base = EditorState.create({ doc, extensions: [editorAnalysis(), editorDocument.of({ concept: 'Garden' }), bookmarkMarks(), ...extensions] })
    const bookmarks = lines.map((line, i) => ({ id: `b${i}`, concept: 'Garden', label: '', createdAt: 0, ...captureAnchor(doc.split('\n'), line - 1)! }))
    return base.update({ effects: [anchorLine.of(anchor), syncBookmarkMarks.of(bookmarks as never)] }).state
}
