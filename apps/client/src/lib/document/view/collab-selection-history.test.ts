import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { keepStepSelections } from './collab-selection-history'

/**
 * What the collaborative history keeps with each step (collab-selection-history.ts): the selection
 * before it and after it, as Notepad++ keeps them, on a real Y.UndoManager. The selections here are
 * names; the editor keeps Yjs positions and the column selection.
 */
describe('the selections kept with each step of a Y.UndoManager', () => {
    /** A text, its undo manager, and a person who edits it, with the selection each edit leaves. */
    function setUp(captureTimeout = 0) {
        const doc = new Y.Doc()
        const text = doc.getText('content')
        const local = { person: true }
        const undoManager = new Y.UndoManager(text, { trackedOrigins: new Set([local]), captureTimeout })
        const given: string[] = []
        const kept = keepStepSelections<string>(undoManager, text, 'at start', (selection) => given.push(selection))
        /** An edit, and the editor settling on the selection it left. */
        const edit = (change: () => void, leaves: string) => {
            doc.transact(change, local)
            kept.settled(leaves)
        }
        /** A step back or forward, and the editor settling on the selection given back. */
        const step = (run: () => unknown) => {
            run()
            kept.settled(given.at(-1) ?? '')
        }
        return { doc, text, undoManager, given, kept, edit, step }
    }

    it('undo gives back the selection before the step, and redo the one after it', () => {
        const { text, undoManager, given, edit, step } = setUp()
        edit(() => text.insert(0, 'beans'), 'after beans')
        undoManager.stopCapturing()
        edit(() => text.insert(5, ' and kale'), 'after kale')
        step(() => undoManager.undo())
        step(() => undoManager.undo())
        expect(given).toEqual(['after beans', 'at start'])
        step(() => undoManager.redo())
        step(() => undoManager.redo())
        expect(given).toEqual(['after beans', 'at start', 'after beans', 'after kale'])
        expect(text.toString()).toBe('beans and kale')
    })

    it('edits the manager joins into one step give back the selection before the first and after the last', () => {
        const { text, undoManager, given, edit, step } = setUp(Number.POSITIVE_INFINITY)
        edit(() => text.insert(0, 'a'), 'after a')
        edit(() => text.insert(1, 'b'), 'after b')
        edit(() => text.insert(2, 'c'), 'after c')
        step(() => undoManager.undo())
        expect(given).toEqual(['at start'])
        step(() => undoManager.redo())
        expect(given).toEqual(['at start', 'after c'])
    })

    it('a selection moved after the step leaves the step its own: redo gives back the selection the step left', () => {
        const { text, undoManager, given, kept, edit, step } = setUp()
        edit(() => text.insert(0, 'beans'), 'after beans')
        // The person moves the caret; nothing is edited.
        kept.settled('moved away')
        step(() => undoManager.undo())
        step(() => undoManager.redo())
        expect(given).toEqual(['at start', 'after beans'])
    })

    it('another member’s edit keeps nothing and gives nothing back', () => {
        const { doc, text, undoManager, given, edit, step } = setUp()
        edit(() => text.insert(0, 'beans'), 'after beans')
        doc.transact(() => text.insert(0, 'peer '), 'a peer')
        step(() => undoManager.undo())
        expect(given).toEqual(['at start'])
        expect(text.toString()).toBe('peer ')
    })

    it('a new step after an undo starts again from the selection that stood then', () => {
        const { text, undoManager, given, kept, edit, step } = setUp()
        edit(() => text.insert(0, 'beans'), 'after beans')
        step(() => undoManager.undo())
        kept.settled('somewhere else')
        edit(() => text.insert(0, 'kale'), 'after kale')
        step(() => undoManager.undo())
        expect(given).toEqual(['at start', 'somewhere else'])
        expect(undoManager.redoStack.length).toBe(1)
    })
})
