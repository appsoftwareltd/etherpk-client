import { describe, expect, it } from 'vitest'

import { eventMatches, parseChord } from '#lib/surface/index.js'

import { APP_KEYBINDINGS, EDITOR_SHORTCUTS, focusLeavesChordFree } from './keyboard-shortcuts'

// The list is both the binding and the card, so its shape is worth pinning: a chord that
// dispatches to two commands would fire the first and silently hide the second, and a row with
// no label would show as a blank line in the dialog.
describe('APP_KEYBINDINGS', () => {
    it('binds each chord to exactly one command', () => {
        const chords = APP_KEYBINDINGS.map((b) => b.key.toLowerCase())
        expect(new Set(chords).size).toBe(chords.length)
    })

    it('labels every row and parses every chord to a main key', () => {
        for (const binding of APP_KEYBINDINGS) {
            expect(binding.label.length, binding.key).toBeGreaterThan(0)
            expect(parseChord(binding.key).key, binding.key).not.toBe('')
        }
    })

    it("opens today's journal on Alt+J", () => {
        const journal = APP_KEYBINDINGS.filter((b) => b.command === 'document.openTodayJournal')
        expect(journal.map((b) => b.key)).toEqual(['Alt+J'])
        expect(
            eventMatches(journal[0].key, { key: 'j', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }),
        ).toBe(true)
    })

    it('reaches the Publish tab on Alt+P and publishes again on Alt+Shift+P', () => {
        // The pair a writer wants after an edit: open the publication's settings, or run the
        // last publish again without opening anything (2026-09-19).
        const keyFor = (command: string) => APP_KEYBINDINGS.filter((b) => b.command === command).map((b) => b.key)
        expect(keyFor('publish.settings')).toEqual(['Alt+P'])
        expect(keyFor('publish.run')).toEqual(['Alt+Shift+P'])
        expect(APP_KEYBINDINGS.filter((b) => b.group === 'Publish').map((b) => b.command)).toEqual(['publish.settings', 'publish.run'])
        expect(
            eventMatches('Alt+Shift+P', { key: 'P', altKey: true, ctrlKey: false, metaKey: false, shiftKey: true }),
        ).toBe(true)
    })

    it('gives each Sidebar a toggle letter and each resident a reveal letter', () => {
        const keyFor = (command: string) => APP_KEYBINDINGS.filter((b) => b.command === command).map((b) => b.key)
        expect(keyFor('layout.toggleSidebar')).toEqual(['Alt+L'])
        expect(keyFor('layout.toggleBacklinks')).toEqual(['Alt+R'])
        expect(keyFor('graph.open')).toEqual(['Alt+G'])
        expect(keyFor('quickNotes.open')).toEqual(['Alt+N'])
        expect(keyFor('backlinks.open')).toEqual(['Alt+B'])
        expect(keyFor('tasks.open')).toEqual(['Alt+T'])
    })

    it('toggles spell check on Alt+S, listed under Editor', () => {
        const spell = APP_KEYBINDINGS.filter((b) => b.key === 'Alt+S')
        expect(spell.map((b) => [b.command, b.group])).toEqual([['editor.toggleSpellCheck', 'Editor']])
    })

    it('zooms the document text on Alt+= and Alt+-, listed under Editor, leaving Ctrl with + and - to the browser', () => {
        // Ctrl+wheel was the zoom until 2026-10-09, and a map in a document takes Ctrl+wheel for its own.
        const zoom = APP_KEYBINDINGS.filter((b) => b.command.startsWith('editor.zoom'))
        expect(zoom.map((b) => [b.key, b.command, b.group])).toEqual([
            ['Alt+=', 'editor.zoomIn', 'Editor'],
            ['Alt+-', 'editor.zoomOut', 'Editor'],
        ])
        const key = (k: string) => ({ key: k, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })
        expect(eventMatches('Alt+=', key('='))).toBe(true)
        expect(eventMatches('Alt+-', key('-'))).toBe(true)
        expect(eventMatches('Alt+=', { ...key('='), altKey: false, ctrlKey: true })).toBe(false)
    })

    // Find and Replace (ADR 0153): the chords every editor uses, each the app's only while a
    // document is in front, and Mod+Shift+H left to Highlight.
    it('finds on Mod+F and opens replace on Ctrl+H off a Mac and Cmd+Option+F on one', () => {
        const keyFor = (command: string) => APP_KEYBINDINGS.filter((b) => b.command === command).map((b) => [b.key, b.platform ?? 'all'])
        expect(keyFor('document.find')).toEqual([['Mod+F', 'all']])
        expect(keyFor('document.findReplace')).toEqual([
            ['Ctrl+H', 'other'],
            ['Mod+Alt+F', 'apple'],
        ])
        expect(keyFor('document.findNext')).toEqual([['F3', 'all'], ['Mod+G', 'all']])
        expect(keyFor('document.findPrevious')).toEqual([['Shift+F3', 'all'], ['Mod+Shift+G', 'all']])
        expect(keyFor('document.findNextLine')).toEqual([['F4', 'all']])
        expect(APP_KEYBINDINGS.some((b) => b.key === 'Mod+Shift+H')).toBe(false)
        expect(APP_KEYBINDINGS.filter((b) => b.group === 'Find').every((b) => typeof b.when === 'function')).toBe(true)
    })

    it('goes Back and Forward on Alt with the left and right arrows, off a Mac only', () => {
        const steps = APP_KEYBINDINGS.filter((binding) => binding.command.startsWith('navigation.'))
        expect(steps.map((binding) => [binding.key, binding.command, binding.label, binding.group, binding.platform])).toEqual([
            ['Alt+ArrowLeft', 'navigation.back', 'Back', 'Go to', 'other'],
            ['Alt+ArrowRight', 'navigation.forward', 'Forward', 'Go to', 'other'],
        ])
        // On a Kanban card the same keys move the card, and they do that alone.
        expect(steps.every((binding) => binding.yields === true)).toBe(true)
        expect(APP_KEYBINDINGS.filter((binding) => binding.yields).map((binding) => binding.command)).toEqual(['navigation.back', 'navigation.forward'])
    })

    it('has a chord that opens the card itself', () => {
        expect(APP_KEYBINDINGS.some((b) => b.command === 'help.openShortcuts')).toBe(true)
    })
})

describe('EDITOR_SHORTCUTS', () => {
    it('labels every row in every group', () => {
        for (const group of EDITOR_SHORTCUTS) {
            expect(group.shortcuts.length, group.title).toBeGreaterThan(0)
            for (const s of group.shortcuts) expect(s.label.length, `${group.title}: ${s.key}`).toBeGreaterThan(0)
        }
    })
})

describe('the bookmark chord', () => {
    it('acts on the caret line from an editor or nowhere, never from a text field of the app\'s', () => {
        const editorText = { tagName: 'DIV', isContentEditable: true, closest: (selector: string) => (selector === '.cm-editor' ? {} : null) }
        expect(focusLeavesChordFree(null)).toBe(true)
        expect(focusLeavesChordFree({ tagName: 'BODY' })).toBe(true)
        expect(focusLeavesChordFree(editorText)).toBe(true)
        expect(focusLeavesChordFree({ tagName: 'INPUT' })).toBe(false)
        expect(focusLeavesChordFree({ tagName: 'TEXTAREA' })).toBe(false)
        expect(focusLeavesChordFree({ tagName: 'DIV', isContentEditable: true, closest: () => null })).toBe(false)
        expect(APP_KEYBINDINGS.find((b) => b.key === 'Ctrl+Alt+K')?.when).toBeDefined()
    })
})
