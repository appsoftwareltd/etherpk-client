/**
 * A [[Mind Map]]'s Node editor for the Node tier, built as the map mounts it: the document editor's
 * base extensions in their order (`cm-document.ts`), then the whole feature stack for the Node
 * editor's services (`editorFeatures`), anchored on the Node's line. Not the rule tables' own fixture
 * (`editor-state-fixture.ts`), which loads features a field of one Block drops (block selection, the
 * code carets, the fence pad and its deletes) and in another order. The order matters: transaction
 * filters run from the last registered back, and the id's caret rule holds only when it runs after the
 * shown run's.
 */
import { EditorSelection, EditorState } from '@codemirror/state'

import { nodeEditRange } from '../../mind-map/node-range'
import { editorAnalysis } from '../analysis/editor-analysis'
import { settledCaret, WRITTEN_ID_KEYS } from '../augmentations/written-id'
import { deleteHeal } from '../delete-heal'
import { type EditorExtensionServices, editorFeatures } from '../editor-extensions'
import { localHistoryExtension, redoCommand, undoCommand } from '../editor-history'
import { fenceGuard } from '../fence-guard'
import { leaveTidy } from '../leave-tidy'
import { anchorLine } from '../line-anchor'
import { outlinerKeymap } from '../outliner-keymap'
import { pasteClamp } from '../paste-clamp'
import { HeadlessEditor, parseFixture } from './editor-state-fixture'

/** A Node's editor over `text` (a fixture, with the caret marked), anchored on the 1-based `line` of the Node. `onEnter` is the map's move to the next Node. */
export function nodeEditor(text: string, onEnter: () => void = () => {}, line = 1): HeadlessEditor {
    // What `MindMapView.svelte` passes its `DocumentView`, with the services every editor has, as stand-ins.
    const services = {
        assetStore: () => null,
        graphIndex: () => null,
        conceptIsMissing: () => false,
        openConcept: () => {},
        onFocus: () => {},
        onUpdate: () => {},
        document: { concept: 'Garden', panelId: 'pane' },
        bookmarks: { lineMenu: undefined },
        shownRange: nodeEditRange(),
        oneBlock: onEnter,
        oneBlockBreaks: true,
        guardWrittenIds: true,
    } as unknown as EditorExtensionServices
    const parsed = parseFixture(text)
    const state = EditorState.create({
        doc: parsed.doc,
        selection: EditorSelection.single(parsed.anchor, parsed.head),
        extensions: [localHistoryExtension(), outlinerKeymap(), leaveTidy(), fenceGuard(), pasteClamp(), deleteHeal(), editorAnalysis(), ...editorFeatures(services).map((feature) => feature.extension)],
    })
    const editor = new HeadlessEditor(state)
    editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(line).from) }))
    return editor
}

/**
 * `name` pressed as the live keymap runs it: the id's own keys before the outliner's, each seeing the
 * state the one before it left, and Undo and Redo as the map binds them. An undo or a redo passes no
 * filter, and the live editor puts the caret back before the id right after it (`settledCaret`, the
 * guard's update listener): a view's work, done here by hand.
 */
export function pressNodeKey(editor: HeadlessEditor, name: string): void {
    if (name === 'Mod-z' || name === 'Mod-y') {
        ;(name === 'Mod-z' ? undoCommand : redoCommand)(editor as never)
        const selection = settledCaret(editor.state)
        if (selection) editor.dispatch(editor.state.update({ selection }))
        return
    }
    for (const binding of WRITTEN_ID_KEYS) if (binding.key === name && binding.run(editor as never)) return
    editor.key(name)
}
