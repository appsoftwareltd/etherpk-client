import { afterEach, describe, expect, it, vi } from 'vitest'

import type { EmbeddedEditorOptions } from '@appsoftwareltd/etherpk-extension-api'

import { type DrawEmbeddedEditor, type EmbeddedEditorProps, mountedEmbeddedEditor } from './embedded-editor'

/** A stand-in for the element the extension owns: the rules never look inside it. */
const host = { name: 'host' } as unknown as HTMLElement

/** A way to draw the editor that records what it was asked, answering as an editor showing `shown` would. */
function recorder(shown = { line: 3, text: 'Build the shed' }) {
    const seen = { element: null as HTMLElement | null, props: null as EmbeddedEditorProps | null, hidden: [] as boolean[], removed: 0, files: 0 }
    const draw: DrawEmbeddedEditor = (element, props) => {
        seen.element = element
        seen.props = props
        return {
            hide: (hidden) => void seen.hidden.push(hidden),
            focus: () => true,
            text: () => '- measure the floor',
            shownLine: () => shown,
            addFile: async () => void (seen.files += 1),
            remove: () => void (seen.removed += 1),
        }
    }
    return { draw, seen }
}

const draft = (more: Partial<EmbeddedEditorOptions> = {}): EmbeddedEditorOptions => ({ source: { kind: 'draft', text: '- ' }, label: 'Description', heightKey: 'description', ...more })

afterEach(() => vi.restoreAllMocks())

describe('an embedded editor drawn for an extension', () => {
    it("draws a draft into the extension's element, in a box named by its label, at the box's own height", () => {
        const { draw, seen } = recorder()
        mountedEmbeddedEditor(draw, host, draft({ minRem: 14, testId: 'task-editor-description' }))
        expect(seen.element).toBe(host)
        expect(seen.props).toMatchObject({ source: { kind: 'draft', text: '- ' }, label: 'Description', heightKey: 'description', minRem: 14, hidden: false, testId: 'task-editor-description' })
    })

    it("draws a task's part of a document, ten rem tall unless it says otherwise, with the panel it is in", () => {
        const { draw, seen } = recorder()
        const visibility = { onScreen: true, subscribe: () => () => {} }
        mountedEmbeddedEditor(draw, host, { source: { kind: 'task', document: 'Garden', line: 0, part: 'comments' }, label: 'Comments', heightKey: 'comments', panelId: 'p1', visibility, hidden: true })
        expect(seen.props).toMatchObject({ source: { kind: 'task', document: 'Garden', line: 0, part: 'comments' }, minRem: 10, hidden: true, panelId: 'p1', visibility, testId: 'embedded-editor' })
    })

    it('tells the extension of each change to a draft and each keystroke in the box, and logs its own failure on hearing of one', () => {
        const { draw, seen } = recorder()
        const onDraftChange = vi.fn()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const onInput = vi.fn(() => {
            throw new Error('lost the task')
        })
        mountedEmbeddedEditor(draw, host, draft({ onDraftChange, onInput }))
        seen.props?.ondraftchange('- measure')
        expect(onDraftChange).toHaveBeenCalledWith('- measure')
        expect(() => seen.props?.oninput()).not.toThrow()
        expect(logged).toHaveBeenCalledWith('[extensions] an embedded editor could not handle a change', expect.any(Error))
    })

    it('offers the whole document from a refused edit only when the extension can open it', () => {
        const withOpen = recorder()
        const onOpenDocument = vi.fn()
        mountedEmbeddedEditor(withOpen.draw, host, { source: { kind: 'task', document: 'Garden', line: 0, part: 'description' }, label: 'Description', heightKey: 'description', onOpenDocument })
        withOpen.seen.props?.onopendocument?.()
        expect(onOpenDocument).toHaveBeenCalledTimes(1)
        const without = recorder()
        mountedEmbeddedEditor(without.draw, host, draft())
        expect(without.seen.props?.onopendocument).toBeUndefined()
    })

    it('hides and shows the box as the extension sets it, and answers from the editor', async () => {
        const { draw, seen } = recorder()
        const editor = mountedEmbeddedEditor(draw, host, draft())
        editor.set({ hidden: true })
        editor.set({})
        editor.set({ hidden: false })
        expect(seen.hidden).toEqual([true, false])
        expect([editor.focus(), editor.text(), editor.shownLine()]).toEqual([true, '- measure the floor', { line: 3, text: 'Build the shed' }])
        await editor.addFile()
        expect(seen.files).toBe(1)
    })

    it('takes the editor away once, and answers nothing and tells nothing after', async () => {
        const { draw, seen } = recorder()
        const onDraftChange = vi.fn()
        const editor = mountedEmbeddedEditor(draw, host, draft({ onDraftChange }))
        editor.destroy()
        editor.destroy()
        editor.set({ hidden: true })
        seen.props?.ondraftchange('- late')
        await editor.addFile()
        expect([seen.removed, seen.hidden.length, seen.files, onDraftChange.mock.calls.length]).toEqual([1, 0, 0, 0])
        expect([editor.focus(), editor.text(), editor.shownLine()]).toEqual([false, '', null])
    })

    it.each<[string, EmbeddedEditorOptions]>([
        ['An embedded editor needs a label.', draft({ label: ' ' })],
        ['An embedded editor\'s height key is letters, digits, hyphens and underscores, not "my notes".', draft({ heightKey: 'my notes' })],
        ['An embedded editor\'s source is a draft or a part of a task, not "page".', draft({ source: { kind: 'page' } as unknown as EmbeddedEditorOptions['source'] })],
        ["A draft's text is a string.", draft({ source: { kind: 'draft' } as unknown as EmbeddedEditorOptions['source'] })],
        ['A task part is description, comments or additionalContext, not "title".', draft({ source: { kind: 'task', document: 'Garden', line: 0, part: 'title' } as unknown as EmbeddedEditorOptions['source'] })],
        ["A task part names the task's document.", draft({ source: { kind: 'task', document: '', line: 0, part: 'description' } })],
        ["A task part's line is a whole number from 0, not -1.", draft({ source: { kind: 'task', document: 'Garden', line: -1, part: 'description' } })],
        ["An embedded editor's smallest height is a number of rem above 0, not 0.", draft({ minRem: 0 })],
    ])('refuses options it cannot draw: %s', (reason, options) => {
        const { draw, seen } = recorder()
        expect(() => mountedEmbeddedEditor(draw, host, options)).toThrow(reason)
        expect(seen.props).toBeNull()
    })
})
