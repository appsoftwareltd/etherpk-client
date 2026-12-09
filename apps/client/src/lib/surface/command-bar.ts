/**
 * The **command-bar Contribution Point** that feeds the **Command Bar** (CONTEXT.md →
 * **Command Bar**) — the mobile-only row of buttons fixed to the bottom of the viewport,
 * each invoking a [[Command]] on the active editor. Like the menu-item kind that feeds the
 * Command Menu, each descriptor is a presentation row that resolves to one **Command**:
 * tapping it runs `command` through the Command registry. The descriptor carries the
 * presentation (`icon`/`label`/`order`) and an optional `when` predicate.
 *
 * This is the generic Contribution registry's **third kind** (after `'view'` and
 * `'command-menu'`) — the generalisation in
 * docs/adr/0017-contribution-registry-generalised-early-for-the-command-menu.md absorbing
 * a new kind at no cost, exactly as designed.
 */

import type { ContributionRegistry } from './contribution-registry'

/** The point kind under which Command Bar buttons are registered. */
export const COMMAND_BAR_KIND = 'command-bar'

/** One Command Bar button. `command` is the Command id tapping the button executes. */
export interface CommandBarItem {
    /** Stable, namespaced id (e.g. `editor.indent`). */
    id: string
    /** Icon name resolved to an SVG by the bar (unknown ⇒ a default glyph). */
    icon: string
    /** Accessible label / tooltip (no visible text — the bar is icon-only). */
    label: string
    /** Sort key; lower sorts earlier. Equal values keep registration order. */
    order?: number
    /** Which side of the bar the button sits on. `'start'` (default) scrolls; `'end'` is pinned. */
    align?: 'start' | 'end'
    /**
     * The button writes words at the caret, undoes them, or acts on the editor itself (its font size):
     * it stays on in the Question field, an editor of one Block's words (Editor Content Rules → The
     * Question field). Every other button acts on a line or a Block and is off there, so a button is off
     * in the Question until it says otherwise. Absent reads as false.
     */
    writesWords?: boolean
    /**
     * The types of file this works on (`['pdf']`): disabled while a tab that shows any other file is in
     * front. Left out, it takes no notice of what is in front, except that it is not shown beside a tab's
     * own tools (`command-bar-tools.svelte.ts`) unless it names their file. A pinned button naming a file
     * type also floats over that file's tab in the desktop layout, which has no Command Bar.
     */
    files?: readonly string[]
    /**
     * Disabled (shown greyed) when the caret is not on a bullet of the outline: a form-1 opener
     * counts, a bullet-shaped line in code or in the frontmatter does not (`outlinerBulletAtCaret`).
     */
    outlinerOnly?: boolean
    /** With `outlinerOnly`: the Command acts on any line in the Text Editor, so the button is live there. */
    actsOnTextLines?: boolean
    /** Disabled in the Text Editor, where the Command has nothing to do: it reads or writes markdown. */
    markdownOnly?: boolean
    /**
     * Disabled when the document's body will not take an edit - a locked [[Protected Document]].
     * Every button whose Command writes to the body carries it; the Command itself refuses on
     * the same predicate, so the greyed button and the no-op agree.
     */
    writableOnly?: boolean
    /**
     * Disabled only where a line cannot be indented or converted: headings, fenced code and
     * frontmatter. Prose counts (the button converts it), bullets count, a form-1 opener (the
     * bullet whose fence opens on its line) included. The indent button uses this gate.
     */
    convertibleOnly?: boolean
    /**
     * Disabled when the task toggle has nothing to do — a wider gate than `outlinerOnly`:
     * prose counts (the toggle makes the line a task), headings / code / frontmatter do not.
     */
    taskToggleOnly?: boolean
    /**
     * Disabled where the bullet toggle has nothing to do: a nested bullet, a heading, code,
     * frontmatter, a table row and a block selection. Prose and a blank line count (the toggle makes
     * them a bullet), and so does a bullet at column 0 (it becomes prose).
     */
    bulletToggleOnly?: boolean
    /**
     * A toggle button, shown pressed (`aria-pressed`) while what it toggles is on. `'bullet'`: while
     * the line the bullet toggle acts on is a bullet, greyed or not, so the button says which way a
     * tap goes. Every other button carries no pressed state.
     */
    pressed?: 'bullet'
    /**
     * The Command opens a menu: the bar hands it the button's box as `{ anchor }` (a
     * `MenuAnchor`, `menu-placement.ts`), and the menu rises from the button, above the bar, rather
     * than opening at the caret.
     */
    anchored?: boolean
    /** Disabled where no table can be inserted: fenced code, frontmatter, and inside a table. */
    tableInsertOnly?: boolean
    /** Disabled unless the caret is on a table's body row (the header and separator cannot be removed). */
    tableRowOnly?: boolean
    /** Disabled on a single-column table (its last column cannot be removed). */
    tableMultiColumnOnly?: boolean
    /** Disabled while the active editor's history has nothing to undo. */
    undoOnly?: boolean
    /** Disabled while the active editor's history has nothing to redo. */
    redoOnly?: boolean
    /**
     * A **Contextual Group** (CONTEXT.md → Command Bar): the button is present only while the
     * caret is on the thing the group's Commands act on, and absent otherwise - not greyed, unlike
     * the fixed buttons - because a group that is dead almost all of the time would crowd the
     * strip. `'table'`: shown while the caret is in a table. `'spelling'`: while the caret is in a
     * word Spell Check has underlined. `'task'`: while the caret is on a task line.
     */
    contextualGroup?: 'table' | 'spelling' | 'task'
    /** The Command id to execute on tap. */
    command: string
    /** Optional argument forwarded to the Command. */
    args?: unknown
    /** Applicability predicate; absent ⇒ always shown. */
    when?: () => boolean
}

/** Register a Command Bar button; returns an unregister fn. */
export function registerCommandBarItem(registry: ContributionRegistry, item: CommandBarItem): () => void {
    return registry.register(COMMAND_BAR_KIND, item.id, item)
}

/** Every applicable button, ordered by `order` then registration order. */
export function listCommandBarItems(registry: ContributionRegistry): CommandBarItem[] {
    return registry
        .list(COMMAND_BAR_KIND)
        .map((e) => e.value as CommandBarItem)
        .filter((item) => !item.when || item.when())
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}
