/**
 * Drawing blocks of the graph's text read-only, as the Backlinks panel quotes a reference: each
 * block's lines as the editor draws them with the caret elsewhere (pictures, drawings, Mermaid
 * diagrams, maps, math, tables and code), nested under the editor's bullets and guide threads.
 * Nothing drawn can be edited, a wikilink opens its concept, and a link to a PDF or an EBook opens
 * the file in its tab.
 */

/**
 * One block to draw.
 *
 * @beta
 */
export interface QuotedBlock {
    /** The block's content: its first line without the bullet marker, then its continuation lines and any fenced code, indentation trimmed. */
    text: string
    /** How deep it sits below the first block given: 0 for a top-level block, 1 for its child. */
    depth: number
    /** For a task, whether it is ticked: drawn as the editor draws its checkbox. Absent for any other block. */
    done?: boolean
}

/**
 * What to draw.
 *
 * @beta
 */
export interface QuoteOptions {
    /** The document the blocks come from, which an extension drawing a fence in them is told. */
    document: string
    /** The blocks, in order. */
    blocks: QuotedBlock[]
    /** Draw each block with a bullet, as an outline. Off draws the blocks as paragraphs. Default on. */
    bullets?: boolean
    /** The panel whose Pane a wikilink in the blocks opens in. */
    panelId?: string
    /**
     * Open every link in the blocks beside `panelId`'s tab rather than in its Pane, so the quote
     * stays in view: a wikilink, and a link to a PDF or an EBook, open in the Pane to its right, as
     * "Open in pane to the right" does. On a phone, where Panes are not side by side, a link opens as
     * it does without this. Needs `panelId`: `mount` and `update` throw without one.
     */
    opensBeside?: boolean
}

/**
 * Blocks drawn into an extension's element.
 *
 * @beta
 */
export interface MountedQuote {
    /** Draw other blocks in the same place. */
    update(options: QuoteOptions): void
    /** Take the drawing out of the element. */
    destroy(): void
}

/**
 * Drawing blocks read-only.
 *
 * @beta
 */
export interface ExtensionQuotes {
    /** Draw `options.blocks` into `element`, which is empty and the extension's alone. */
    mount(element: HTMLElement, options: QuoteOptions): MountedQuote
}
