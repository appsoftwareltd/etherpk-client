/**
 * The [[Journal Panel]]: a strip an extension draws beneath a Journal Entry's text and above its
 * Backlinks, about the entry's day, such as that day's events from a calendar. It is outside the
 * document: nothing in it is part of the entry's text, so it is never synced with the graph,
 * searched, exported or published.
 */
import type { ViewVisibility } from './views'

/**
 * What a Journal Panel is mounted with.
 *
 * @public
 */
export interface JournalPanelProps {
    /** The Journal Entry's day, `YYYY-MM-DD`. */
    day: string
    /**
     * The id of the panel the entry's tab is open in, on a desktop: what a Layout call names to open
     * something in the same Pane or beside it. A phone passes none. It is fixed for the panel's
     * life: a tab moved to another Pane is drawn afresh there.
     */
    panelId?: string
    /**
     * Whether the entry's tab can be seen right now, and when that changes. A panel that loads
     * anything waits until it can be seen.
     */
    visibility: ViewVisibility
}

/**
 * A Journal Panel the extension has drawn, as the Client drives it.
 *
 * @public
 */
export interface MountedJournalPanel {
    /** The tab closed, the graph closed, or the extension was switched off. */
    destroy(): void
}

/**
 * A Journal Panel an extension registers.
 *
 * @public
 */
export interface JournalPanel {
    /** Under the extension's id. */
    id: string
    /**
     * Draw the panel into `element`, which is empty and is the extension's alone. For a loaded
     * extension it sits inside a shadow root that holds the extension's own stylesheets, as a View
     * does, and it is as tall as what the extension draws in it: a panel that draws nothing takes no
     * space. The Client calls it once for each journal tab, the tab's own entry only, a Draft
     * included, and never for the older entries of the Journal Roll. A file dropped on the panel is
     * added to the end of the entry, as one dropped below the text is, unless the panel's own drop
     * handler calls `preventDefault`.
     */
    mount(element: HTMLElement, props: JournalPanelProps): MountedJournalPanel
}

/**
 * Adding Journal Panels.
 *
 * @public
 */
export interface ExtensionJournalPanels {
    /**
     * Add a panel beneath every journal tab's entry, those open already included. Panels from
     * several extensions stack in the order they were added.
     */
    register(panel: JournalPanel): () => void
}

/**
 * What to add to today's Journal Entry.
 *
 * @beta
 */
export interface JournalAddOptions {
    /**
     * The blocks, each without its "- ", in the shape an annotation action's `lines` answers: two
     * spaces before a block for each level it is nested, and a block's lines after its first, after
     * a line feed, its Continuation Lines.
     */
    blocks: string[]
    /**
     * The concept the blocks go under: the first top-level block of the entry that links that
     * concept and holds nothing else takes them as its last children, or a new `- [[concept]]` block
     * is started at the end of the entry for them, so they answer to the concept as a Task made from
     * a Kanban Board does. Null, left out, or today's entry itself: at the end of the entry.
     */
    concept?: string | null
}

/**
 * Where blocks were added.
 *
 * @beta
 */
export interface JournalAdded {
    /** The entry written to, `YYYY-MM-DD`: today's when the blocks were written. */
    day: string
}

/**
 * Writing to today's Journal Entry, which is created when the day has none.
 *
 * @beta
 */
export interface ExtensionJournal {
    /** Add blocks to today's entry, under a concept or at its end. Rejects when the blocks are not in the shape asked for, or cannot be written. */
    add(options: JournalAddOptions): Promise<JournalAdded>
}
