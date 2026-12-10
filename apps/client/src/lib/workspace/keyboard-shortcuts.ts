/**
 * Every keyboard shortcut the workspace offers, in one place, with the words the user sees.
 *
 * Two layers, two homes (Dual Mode Editor.md → Keyboard scheme):
 *
 * - `APP_KEYBINDINGS` are the app-level chords. This list IS the binding: `GraphWorkspace`
 *   hands it to `attachKeybindings`, and the Keyboard Shortcuts dialog reads the same rows, so
 *   the dialog cannot drift from what the keys do. Add a chord here and it is both bound and
 *   documented.
 * - `EDITOR_SHORTCUTS` are the CodeMirror-native editor keys. Their bindings live in
 *   `document/view/outliner-keymap.ts`, the popover keymaps beside it, and the augmentations that
 *   own a key (a link's keys in `augmentations/wikilink.ts`, the spelling menu's in
 *   `augmentations/spell-check.ts`); most are executable in `outliner-keymap.rules.test.ts`. The
 *   rows here are the reference card for them, kept deliberately to what a user would look up
 *   rather than every rule the keymap holds.
 */

import type { Keybinding } from '#lib/surface/index.js'

import { printKeyAvailable } from '#lib/document/commands/print-commands.js'
import { findKeysAvailable } from '#lib/document/find/find-events.js'
import { HISTORY_BACK, HISTORY_FORWARD } from '#lib/navigation/history-step-commands.js'

/** The parts of the focused element {@link focusLeavesChordFree} reads. */
interface FocusedElement {
    tagName?: string
    isContentEditable?: boolean
    closest?(selector: string): unknown
}

/**
 * Whether the focus leaves a chord free to act on the editor's caret line: on no text field of the
 * app's own (a bookmark's label box, the search field), where the keys belong to what is typed. An
 * editor's text is editable too, and is where the chord is meant for.
 */
export function focusLeavesChordFree(active: FocusedElement | null): boolean {
    if (!active) return true
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName ?? '')) return false
    return !(active.isContentEditable && !active.closest?.('.cm-editor'))
}

const notInTextField = () => focusLeavesChordFree(typeof document === 'undefined' ? null : document.activeElement)

export interface AppKeybinding extends Keybinding {
    /** What the chord does, as the dialog says it. */
    label: string
    /** The section of the Keyboard Shortcuts card the row sits under. */
    group: AppShortcutGroup
}

/**
 * A chord in the live table the window listens with: the app's own, and each one an extension
 * adds as it starts (ADR 0121), whose section is whatever it names, or none.
 */
export interface ShortcutBinding extends Keybinding {
    label: string
    group?: string
}

/** The card's app-level sections, in the order they are shown. */
export const APP_SHORTCUT_GROUPS = ['Go to', 'Sidebars', 'Editor', 'Find', 'Publish', 'Help'] as const
export type AppShortcutGroup = (typeof APP_SHORTCUT_GROUPS)[number]

export interface EditorShortcut {
    /** Chord spec in the app's own `Mod+Shift+K` spelling (rendered by `formatChord`). */
    key: string
    label: string
}

export interface ShortcutGroup {
    title: string
    /** An optional line under the title: where these keys apply. */
    note?: string
    shortcuts: EditorShortcut[]
}

export const APP_KEYBINDINGS: AppKeybinding[] = [
    // ── Go to ─────────────────────────────────────────────────────────────────────────────
    { key: 'Alt+J', command: 'document.openTodayJournal', label: "Today's journal entry", group: 'Go to' },
    // Deliberately off the app's Alt-only convention. Mod+K is what everyone reaches for first
    // in a modern editor, and one extra binding on the same command is a cheap way to be right
    // about that. Listed before Alt+F, so the Search buttons' help text names it first.
    { key: 'Mod+K', command: 'search.open', label: 'Search the graph', group: 'Go to' },
    { key: 'Alt+F', command: 'search.open', label: 'Search the graph', group: 'Go to' },
    // The browser's own key, which would print the workspace around the document (ADR 0207).
    { key: 'Mod+P', command: 'document.print', label: 'Print or save as PDF', group: 'Go to', when: printKeyAvailable },
    // A browser's own keys for its Back and Forward. Bound here so they also work where no browser
    // handles them (a Native App) and with the caret in a document, where the editor would otherwise
    // take them (document/view/editor-default-keymap.ts). Not on a Mac: Option with an arrow moves
    // the caret by a word there, and Cmd+[ is outdent. They yield to a control that uses the same
    // keys for itself: on a Kanban card they move the card a lane.
    { key: 'Alt+ArrowLeft', command: HISTORY_BACK, label: 'Back', group: 'Go to', platform: 'other', yields: true },
    { key: 'Alt+ArrowRight', command: HISTORY_FORWARD, label: 'Forward', group: 'Go to', platform: 'other', yields: true },
    // ── Sidebars ──────────────────────────────────────────────────────────────────────────
    // One letter per Sidebar (L, R) to toggle it, and one per resident (G, B, T, N, K) to get to it: a
    // reveal ends with the View in front of an expanded Sidebar, a toggle collapses as often as it
    // expands, and each brings a closed resident back (workspace/residents.ts, 2026-09-18). An
    // extension's resident binds its own letter as it starts (ADR 0121): the Graph View's is M,
    // for map, which is why this one is "Explorer" rather than "Graph".
    { key: 'Alt+G', command: 'graph.open', label: 'Explorer', group: 'Sidebars' },
    { key: 'Alt+B', command: 'backlinks.open', label: 'Backlinks', group: 'Sidebars' },
    { key: 'Alt+T', command: 'tasks.open', label: 'Tasks', group: 'Sidebars' },
    // The Quick Note dialog, with the caret in its box: Alt+N, type, Enter (ADR 0230). Listed with
    // the Sidebars, where Quick notes was a View, so a person who learned it there finds it.
    { key: 'Alt+N', command: 'quickNotes.open', label: 'Quick note: add to today\'s journal', group: 'Sidebars' },
    // K for key. It shows the View and unlocks nothing.
    { key: 'Alt+K', command: 'protection.open', label: 'Protected documents', group: 'Sidebars' },
    { key: 'Alt+L', command: 'layout.toggleSidebar', label: 'Show or hide the left sidebar', group: 'Sidebars' },
    { key: 'Alt+R', command: 'layout.toggleBacklinks', label: 'Show or hide the right sidebar', group: 'Sidebars' },
    // ── Editor ────────────────────────────────────────────────────────────────────────────
    // A [[Bookmark]] on the caret's line (ADR 0159), as the VS Code Bookmarks extension binds it.
    // Ctrl, not Cmd, on a Mac too: Cmd+Option+K opens Firefox's Web Console there.
    { key: 'Ctrl+Alt+K', command: 'bookmarks.toggle', label: 'Bookmark the line, or remove its bookmark', group: 'Editor', when: notInTextField },
    // Spell Check is a device preference, so the chord works with no editor focused. Alt+S was
    // the left sidebar's toggle until 2026-09-18 (Alt+L now); reused for spell check on 2026-09-23.
    { key: 'Alt+S', command: 'editor.toggleSpellCheck', label: 'Turn spell check on or off (this device)', group: 'Editor' },
    // The text size is a device preference as well. On Alt because the browser zooms the page with
    // Ctrl and + or -, and with Ctrl and the wheel, which a map in a document takes for its own zoom.
    // Ctrl+wheel over an editor was this zoom until 2026-10-09.
    { key: 'Alt+=', command: 'editor.zoomIn', label: 'Increase font size (this device)', group: 'Editor' },
    { key: 'Alt+-', command: 'editor.zoomOut', label: 'Decrease font size (this device)', group: 'Editor' },
    // ── Find ──────────────────────────────────────────────────────────────────────────────
    // Find and Replace (ADR 0153). Off the Alt convention like Mod+K: Mod+F is where everyone
    // reaches, and the browser's own find cannot see the lines CodeMirror has not drawn. Each
    // chord is the app's only while a document is in front with no dialog over it, and the
    // browser's everywhere else. Ctrl+H deletes backwards in a Mac text field, and Cmd+H hides
    // the app before the page sees it, so a Mac opens replace with Cmd+Option+F, as VS Code does.
    { key: 'Mod+F', command: 'document.find', label: 'Find in this document', group: 'Find', when: findKeysAvailable },
    { key: 'Ctrl+H', command: 'document.findReplace', label: 'Find and replace in this document', group: 'Find', platform: 'other', when: findKeysAvailable },
    { key: 'Mod+Alt+F', command: 'document.findReplace', label: 'Find and replace in this document', group: 'Find', platform: 'apple', when: findKeysAvailable },
    { key: 'F3', command: 'document.findNext', label: 'Next match', group: 'Find', when: findKeysAvailable },
    { key: 'Mod+G', command: 'document.findNext', label: 'Next match', group: 'Find', when: findKeysAvailable },
    { key: 'Shift+F3', command: 'document.findPrevious', label: 'Previous match', group: 'Find', when: findKeysAvailable },
    { key: 'Mod+Shift+G', command: 'document.findPrevious', label: 'Previous match', group: 'Find', when: findKeysAvailable },
    { key: 'F4', command: 'document.findNextLine', label: 'Next line in the list of matches', group: 'Find', when: findKeysAvailable },
    { key: 'Shift+F4', command: 'document.findPreviousLine', label: 'Previous line in the list of matches', group: 'Find', when: findKeysAvailable },
    // ── Publish ───────────────────────────────────────────────────────────────────────────
    // After an edit: P opens the publication's settings (the Publish tab of Settings), Shift+P
    // publishes the last publication published from this device again, to its folder, with no
    // dialog in between; it opens the tab instead when it cannot tell which or where.
    { key: 'Alt+P', command: 'publish.settings', label: 'Publish settings', group: 'Publish' },
    { key: 'Alt+Shift+P', command: 'publish.run', label: 'Publish again (the last publication, to its folder)', group: 'Publish' },
    // ── Help ──────────────────────────────────────────────────────────────────────────────
    // The same exception as Mod+K, for the same reason: `Mod+/` is where a keyboard user looks
    // for the list of keys in most tools, and this list is only useful once it has been found.
    { key: 'Mod+/', command: 'help.openShortcuts', label: 'This card', group: 'Help' },
]

export const EDITOR_SHORTCUTS: ShortcutGroup[] = [
    {
        title: 'Outliner blocks',
        note: 'On a block or a task. A block moves with its children.',
        shortcuts: [
            { key: 'Tab', label: 'Indent the block (a paragraph becomes a block)' },
            { key: 'Shift+Tab', label: 'Outdent the block (past the root it becomes prose)' },
            { key: 'Enter', label: 'New sibling block' },
            { key: 'Shift+Enter', label: 'Line break within the block' },
            { key: 'Mod+Shift+V', label: 'Paste as plain text, every line in this block (Safari on a Mac: Cmd+Option+Shift+V)' },
            { key: 'Mod+Enter', label: 'Leave the outliner: a prose line after the tree' },
            { key: 'Alt+ArrowUp', label: 'Move the block up' },
            { key: 'Alt+ArrowDown', label: 'Move the block down' },
            { key: 'Mod+.', label: 'Fold or unfold the block' },
            { key: 'Mod+Shift+Enter', label: 'Cycle task state: plain → open → done (prose: make the line a task)' },
        ],
    },
    {
        title: 'Code blocks',
        shortcuts: [
            { key: 'Enter', label: 'New line inside the block; before the opening backticks, a new line above it' },
            { key: 'Tab', label: 'Indent the code' },
            { key: 'Shift+Tab', label: 'Outdent the code' },
            { key: 'Mod+Enter', label: 'Leave the block' },
        ],
    },
    {
        title: 'While typing',
        shortcuts: [
            { key: '/', label: 'Open the command menu' },
            { key: '[[', label: 'Link to a document' },
            { key: 'Alt+Enter', label: 'On a link: open the page it names' },
            { key: 'Mod+Alt+Enter', label: 'On a link: open the page in the pane to the right' },
            { key: 'Mod+Alt+Shift+Enter', label: 'On a link: open the page in the pane below' },
            { key: 'Shift+F10', label: "On a link: its menu (Open in pane to the right, Show Backlinks, Rename…). On a picture's line: the picture's menu (View larger, Copy image, Delete…). Elsewhere: the line's menu (Bookmark line, Paste)" },
            { key: '#', label: 'Add a task tag (on a task line)' },
            { key: '* _ ~ = [ ( `', label: 'Over selected text: wrap it (press again to add a layer, e.g. ** or [[)' },
            { key: 'Mod+B', label: 'Bold the selection, or unbold it' },
            { key: 'Mod+I', label: 'Italicise the selection, or unitalicise it' },
            { key: 'Mod+Shift+H', label: 'Highlight the selection, or clear the highlight' },
            { key: 'Mod+A', label: "Select all: the frontmatter's lines, or the text below them, never both" },
            { key: '```', label: 'Then Enter: complete a code fence' },
            { key: 'Mod+Z', label: 'Undo' },
            { key: 'Mod+Shift+Z', label: 'Redo' },
            { key: 'Escape', label: 'Leave the editor (then Tab moves focus on)' },
        ],
    },
]

/** The Text Editor's section, on the card of a [[Plain Folder]], the one workspace that has it. */
export const TEXT_EDITOR_SHORTCUTS: ShortcutGroup = {
    title: 'Text Editor',
    note: 'In a Plain Folder, in code and text files, and in a markdown file open in the Text Editor.',
    shortcuts: [
        { key: 'Alt+Drag', label: 'Select a rectangle, with a caret on each line' },
        { key: 'Mod+Click', label: 'Add a caret' },
        { key: 'Mod+Alt+ArrowUp', label: 'Add a caret on the line above' },
        { key: 'Mod+Alt+ArrowDown', label: 'Add a caret on the line below' },
        { key: 'Escape', label: 'Back to one caret' },
        { key: 'Tab', label: 'Indent the lines' },
        { key: 'Shift+Tab', label: 'Outdent the lines' },
        { key: 'Alt+ArrowUp', label: 'Move the line up' },
        { key: 'Alt+ArrowDown', label: 'Move the line down' },
    ],
}
