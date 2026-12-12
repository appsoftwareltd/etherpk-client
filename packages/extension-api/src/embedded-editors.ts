/**
 * The Client's document editor drawn into an extension's element: an [[Embedded Editor]], in a box
 * with a handle under it that makes it taller, as the Task Editor's description is. It edits a draft
 * held in memory, or a part of a task in a document, showing only that part's lines.
 */

import type { ViewVisibility } from './views'

/**
 * Which part of a task an editor shows: its `description` (the Blocks nested under it above its
 * Comments Block), its `comments` (the Blocks under that Comments Block), or its
 * `additionalContext` (the Blocks nested under it below its Comments Block).
 *
 * @beta
 */
export type EmbeddedTaskPart = 'description' | 'comments' | 'additionalContext'

/**
 * What an embedded editor edits.
 *
 * - `draft`: markdown held in memory and in no document, such as a new task's description before
 *   the task is written. Files pasted, dropped or added into it are uploaded to the graph's files
 *   straight away. The extension reads its text and writes it where it belongs.
 * - `task`: one part of the task on `line` of `document`, edited in place: every keystroke is the
 *   document's at once. The editor follows the task through lines added above it, and refuses an
 *   edit that would reach outside the part, with a notice that says why.
 *
 * @beta
 */
export type EmbeddedEditorSource =
    | {
          kind: 'draft'
          /** The draft's text when the editor opens: markdown, `- ` bullets two spaces a level. */
          text: string
      }
    | {
          kind: 'task'
          /** The task's document, by its concept. Never a Protected Document: `mount` throws for one. */
          document: string
          /** The task's line in the document's body, from 0, frontmatter left out: as the index counts lines. */
          line: number
          /** Which of the task's parts the editor shows. */
          part: EmbeddedTaskPart
      }

/**
 * What an embedded editor is drawn with.
 *
 * @beta
 */
export interface EmbeddedEditorOptions {
    /** What it edits. Fixed for the editor's life: mount another for another source. */
    source: EmbeddedEditorSource
    /** What the part is called, such as "Description": it names the box's height handle ("Description height"). */
    label: string
    /**
     * The name the box's height is kept under on this device, once the person drags its handle:
     * letters, digits, hyphens and underscores. Every box drawn with one name opens at the height it
     * was last given, in any dialog.
     */
    heightKey: string
    /** The box's own height in rem, the smallest it is drawn at. 10 when left out. */
    minRem?: number
    /** Draw nothing, keeping the editor mounted, so showing it again is instant. False when left out. */
    hidden?: boolean
    /** The panel of the View the editor is drawn in, on a desktop: where a link in it opens. */
    panelId?: string
    /** Whether the View the editor is drawn in can be seen, so a map in the text lets go behind another tab. */
    visibility?: ViewVisibility
    /** The box's `data-testid`, for the extension's own browser tests, with `-resize` on its handle's. */
    testId?: string
    /**
     * Told after each change to the text the editor holds, as it lands in the editor: a key, a paste,
     * a file added or an undo in the box, and, for a task's part, a change to its document made
     * elsewhere (by the extension's own write, or on another device). Read the text again from here.
     */
    onInput?(): void
    /** Told of a draft's text after every change to it: typed, pasted, or a file added. */
    onDraftChange?(text: string): void
    /**
     * Open the whole document, for an edit this editor refuses: with it, a refused edit's notice
     * offers to. The extension opens the document where the task is (`shownLine`).
     */
    onOpenDocument?(): void
}

/**
 * An embedded editor drawn into an element.
 *
 * @beta
 */
export interface MountedEmbeddedEditor {
    /** Hide the box or show it again. A key left out keeps its value. */
    set(changes: { hidden?: boolean }): void
    /**
     * Put the caret at the end of what the editor shows and give it the keyboard. False, with nothing
     * changed, when it shows nothing yet: a part whose lines have not arrived, or have gone.
     */
    focus(): boolean
    /**
     * The draft's text, or the lines a task's part shows now. Empty once destroyed, and for a task
     * whose document has been protected since the editor was drawn.
     */
    text(): string
    /**
     * Where the task is now, for a task's part: its line in the document's body, from 0, and its line's
     * words. Null for a draft, when the line no longer holds the task, or when its document has been
     * protected since.
     */
    shownLine(): { line: number; text: string } | null
    /**
     * Add a file at the end of what the editor shows, as a Block of its own, through the Client's
     * upload dialog, with the keyboard in the editor. In a draft an empty Block is started for it, or
     * an empty last Block taken. In a task's part the file goes on the last line the part shows, so the
     * extension starts an empty Block there first, with a write of its own. An empty Block the upload
     * dialog leaves, when it closes with nothing uploaded, is taken out again (never the first line).
     */
    addFile(): Promise<void>
    /** Take the editor and its box out of the element. Calling it again does nothing. */
    destroy(): void
}

/**
 * Drawing the Client's document editor in an extension's element.
 *
 * @beta
 */
export interface ExtensionEmbeddedEditors {
    /**
     * Draw an embedded editor into `element`, which is empty and the extension's alone. The editor is
     * styled by the Client's own stylesheet, so it draws in the page: in a compiled-in extension, in a
     * loaded one with page isolation, or in a dialog frame. The Client takes it away when the
     * extension stops. Throws for options it cannot draw, and for a task of a Protected Document.
     */
    mount(element: HTMLElement, options: EmbeddedEditorOptions): MountedEmbeddedEditor
}
