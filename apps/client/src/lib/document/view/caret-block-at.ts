/**
 * The [[Block]] at an editor's caret, where `/Create a Task` and `/Create a Flashcard` may make
 * something of it (ADR 0229): an editor on a whole document whose body takes an edit, and a Block of
 * words or an empty one, not a heading, a task, fenced code or the frontmatter. A Protected
 * Document's Block is read only when `inProtected` says so: the Client's own Task Editor may write a
 * task there, and an extension is never handed a protected document's words.
 */
import type { EditorView } from '@codemirror/view'

import { caretBlock } from '../caret-block'
import type { BlockPlace } from '../journal-placement'
import { bodyStartsAfter } from './analysis/editor-analysis'
import { isProtectedDocumentFacet } from './augmentations/protected-document'
import { bodyWritable } from './body-writable'
import { editorDocument } from './editor-document'
import { showsPartOfDocument } from './shown-range'

export function blockAtEditorCaret(view: EditorView, options: { inProtected: boolean }): BlockPlace | null {
    const state = view.state
    const shown = state.facet(editorDocument)
    if (!shown || !bodyWritable(state) || showsPartOfDocument(state)) return null
    if (!options.inProtected && state.facet(isProtectedDocumentFacet)()) return null
    const bodyLine = state.doc.lineAt(state.selection.main.head).number - 1 - bodyStartsAfter(state)
    if (bodyLine < 0) return null
    const block = caretBlock(state.doc.toString(), bodyLine)
    if (!block || (block.kind !== 'words' && block.kind !== 'empty')) return null
    return { document: shown.concept, block }
}
