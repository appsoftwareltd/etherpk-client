import { describe, expect, it } from 'vitest'

import { createHeldDocument } from './held-document'

// Moved from the Kanban extension's own copy (2026-12-08), which the Task Editor no longer needs:
// its new task's description is held by `context.embeddedEditors` (ADR 0225).
describe('a document held in memory', () => {
    it('holds its text, and tells its listeners of every change but their own', () => {
        const held = createHeldDocument('form-answer', '- ')
        const heard: string[] = []
        const editor = (text: string) => heard.push(`editor: ${text}`)
        held.subscribe(editor)
        held.subscribe((text) => heard.push(`other: ${text}`))
        held.applyChange({ from: 2, to: 2, insert: 'a' }, 'editor', editor)
        held.applyChange({ from: 3, to: 3, insert: '\n- ' }, 'external')
        expect([held.id, held.getText()]).toEqual(['form-answer', '- a\n- '])
        expect(heard).toEqual(['other: - a', 'editor: - a\n- ', 'other: - a\n- '])
    })

    it('tells a listener nothing once it has unsubscribed', () => {
        const held = createHeldDocument('form-answer', '- ')
        const heard: string[] = []
        const stop = held.subscribe((text) => heard.push(text))
        stop()
        held.applyChange({ from: 2, to: 2, insert: 'a' }, 'external')
        expect(heard).toEqual([])
    })
})
