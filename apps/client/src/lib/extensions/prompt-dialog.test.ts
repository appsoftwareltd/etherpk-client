import { describe, expect, it } from 'vitest'

import { promptAnswer, promptDescribedBy, promptKeyAnswers } from './prompt-dialog'

const key = (over: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, isComposing: false, ...over })

describe("a prompt's field", () => {
    it('in a text area, Enter adds a line and Ctrl+Enter or Cmd+Enter answers', () => {
        expect(promptKeyAnswers(key(), true)).toBe(false)
        expect(promptKeyAnswers(key({ ctrlKey: true }), true)).toBe(true)
        expect(promptKeyAnswers(key({ metaKey: true }), true)).toBe(true)
        expect(promptKeyAnswers(key({ key: 'a', ctrlKey: true }), true)).toBe(false)
    })

    it('never answers on the Enter that ends a composition', () => {
        expect(promptKeyAnswers(key({ ctrlKey: true, isComposing: true }), true)).toBe(false)
    })

    it("on one line, leaves Enter to the dialog's form, which answers on it", () => {
        expect(promptKeyAnswers(key(), false)).toBe(false)
        expect(promptKeyAnswers(key({ ctrlKey: true }), false)).toBe(false)
    })

    it('answers with the text trimmed at its ends, its line breaks kept', () => {
        expect(promptAnswer('  north bed  ')).toBe('north bed')
        expect(promptAnswer('\n- water the beans\n  - twice a week\n\n- feed the tomatoes\n\n')).toBe('- water the beans\n  - twice a week\n\n- feed the tomatoes')
    })

    it('names the hint and the error as what describes the field, the hint first, and nothing when there is neither', () => {
        expect(promptDescribedBy('p1', { hint: false, error: false })).toBeUndefined()
        expect(promptDescribedBy('p1', { hint: true, error: false })).toBe('p1-hint')
        expect(promptDescribedBy('p1', { hint: false, error: true })).toBe('p1-error')
        expect(promptDescribedBy('p1', { hint: true, error: true })).toBe('p1-hint p1-error')
    })
})
