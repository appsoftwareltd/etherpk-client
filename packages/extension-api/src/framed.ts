/**
 * The Extension API as an extension that runs in frames gets it (`"isolation": "frames"` in its
 * manifest): the same context, with the members that differ there typed as they are there.
 *
 * An extension in frames runs in frames that have no origin and reaches the Client only by message.
 * Three things follow, and these types say them:
 *
 * - **What the Client has to do answers a promise** where the page answers at once: a block written,
 *   a fence changed, a concept's canonical name, every concept of the index.
 * - **What the Client would have to ask and be answered at once is declared as text**: when a menu
 *   row shows and what it says ({@link ExtensionConditions}).
 * - **What hands over an element of the page is left out**: a part of the Client drawn in the
 *   extension's own element, and the members only the extensions that run in the page may use.
 *
 * An extension written to run either way types its context as
 * `ExtensionContext | FramedExtensionContext` and awaits what may be a promise.
 */
import type { ExtensionCommands, ExtensionConcepts, ExtensionContext, ExtensionLayout } from './context'
import type { ExtensionAuth } from './auth'
import type { ChooseOptions, ExtensionDialogs, PromptOptions } from './dialogs'
import type { ExtensionDocuments } from './documents'
import type { FenceContext, FenceInfo, FenceOptions, InlinePanelCloseReason, MountedFence } from './editor'
import type { ConceptCandidate, ExtensionIndex } from './graph-index'
import type { CommandMenuItem, ContextMenuItem, GraphSidebarButton } from './menus'

/**
 * A fence as its widget is told of it in a frame: a member that answers true or false in the page
 * answers a promise of it.
 *
 * @public
 */
export interface FramedFenceContext extends Omit<FenceContext, 'edit' | 'remove' | 'takeFocus' | 'setEditing' | 'undo' | 'redo'> {
    /** Make the changes, in order, as one undoable step. Resolves to false when they were refused, and then nothing changed. */
    edit(change: Parameters<FenceContext['edit']>[0]): Promise<boolean>
    /**
     * Delete the fence, as one undoable change. Resolves to false when it was refused. When the
     * fence is deleted the widget's frame goes with it, so nothing after this call runs there:
     * `notice` is what the person is then told, such as how to bring the block back.
     */
    remove(options?: { notice?: string }): Promise<boolean>
    /** Resolves to true once, when the widget is to take the keyboard. */
    takeFocus(): Promise<boolean>
    /**
     * Show a video player above the widget's frame, in place of any player already there. The
     * Client builds the player and holds it to one video at a player it frames
     * (`context.embeds.frameHosts`): a frame of an extension cannot hold a player itself. The
     * widget keeps drawing what goes under the player, and counts the player's height in the
     * height it reports. Rejects for any other address.
     */
    showPlayer(player: FramedPlayer): Promise<void>
    /** Take the player away. */
    hidePlayer(): Promise<void>
}

/**
 * A video player the Client shows above a fence's widget ({@link FramedFenceContext.showPlayer}).
 *
 * @public
 */
export interface FramedPlayer {
    /** One video's address at a player the Client frames. */
    src: string
    /** What a screen reader reads out for the player. */
    title: string
    /** The player's height in pixels. */
    height: number
    /** The widest the player is drawn, in pixels. As wide as the document's column without it. */
    maxWidth?: number
}

/**
 * What a window of an extension in frames holds ({@link FramedExtensionContext.windows}). It is
 * drawn in a frame of its own, on that frame's `<body>`, inside a window the Client draws: a
 * heading, a close button, and the frame filling the rest.
 *
 * @public
 */
export interface FramedWindow {
    mount(host: HTMLElement, props: FramedWindowProps): { destroy(): void }
}

/**
 * What a window's content is drawn with.
 *
 * @public
 */
export interface FramedWindowProps {
    /** What whoever opened the window handed it. Data only: the opener runs in another frame. */
    data: unknown
    /** Close the window. `result`, data only, is what the opener's `closed` resolves with. */
    close(result?: unknown): void
    /**
     * Be asked before the person closes the window with the Client's close button, Escape, Back or
     * a click outside it, as an editor with changes asks first. `handler` then decides, and calls
     * `close` when the window may go. A handler that does not answer in a few seconds is passed over:
     * the person's next press closes the window.
     */
    onCloseRequest(handler: () => void): void
}

/**
 * What an inline panel of an extension in frames holds ({@link FramedExtensionContext.inlinePanels}).
 * It is drawn in a frame of its own, on that frame's `<body>`, in a panel the Client places beneath
 * a line of the document (ADR 0147). Nothing of it is part of the document's text.
 *
 * @public
 */
export interface FramedInlinePanel {
    mount(host: HTMLElement, props: FramedInlinePanelProps): { destroy(): void }
}

/**
 * What an inline panel's content is drawn with. The panel's line is in the page, so what reads or
 * changes the document answers later.
 *
 * @public
 */
export interface FramedInlinePanelProps {
    /** What whoever opened the panel handed it. Data only: the opener runs in another frame. */
    data: unknown
    /** The document the panel is in, by its concept. */
    document: string | null
    /**
     * Put a block at the panel's line, by the rule `InlinePanel.insertBlock` follows. Resolves to
     * false where nothing was put in. Needs the permission `documents.write`.
     */
    insertBlock(text: string): Promise<boolean>
    /** Bring the panel into view. */
    focus(): void
    /** Give the panel a new height in CSS pixels, which its content scrolls inside. */
    resize(height: number): void
    /** The outline around the panel's line, as `InlinePanel.outline` answers it. Needs the permission `documents.read`. */
    outline(): Promise<string | null>
    /**
     * The text of the outline block the panel opened on, as `InlinePanel.lineText` answers it. Needs
     * the permission `documents.read`.
     *
     * @beta
     */
    lineText(): Promise<string | null>
    /** Close the panel. The opener's `closed` resolves with `closed`. */
    close(): void
}

/**
 * An inline panel an extension in frames asks for ({@link FramedExtensionContext.editor}).
 *
 * @public
 */
export interface FramedInlinePanelOptions {
    /** The name the panel's content was registered under (`context.inlinePanels.register`), starting with the extension's id. */
    panel: string
    /** The panel's height in CSS pixels, which its content scrolls inside. */
    height?: number
    /** Where the panel opens: at the caret's line (the default), under the document's last line, or at the caret where there is one and the end otherwise. */
    at?: 'caret' | 'end' | 'caret-or-end'
    /** Handed to the panel's content as `props.data`. Data only. */
    data?: unknown
}

/**
 * A window an extension in frames asks for ({@link FramedExtensionContext.layout}).
 *
 * @public
 */
export interface FramedWindowOptions {
    /** The heading the Client draws beside the close button. */
    title: string
    /** `whole` (the default) fills the EtherPK window. `dialog` is a smaller box in its middle, the app dimmed behind it. */
    size?: 'whole' | 'dialog'
    /** The name the window's content was registered under (`context.windows.register`), starting with the extension's id. */
    window: string
    /** Handed to the window's content as `props.data`. Data only. */
    data?: unknown
    /** For a `dialog`: whether a click outside it closes it. */
    closesOnOutsideClick?: boolean
}

/**
 * A fence's widget in a frame. It is drawn in a frame of its own wherever a block with its info
 * word is on screen, on that frame's `<body>`. `height` is asked in that frame and its answer kept
 * by the Client, which the editor reads at each redraw.
 *
 * @public
 */
export interface FramedFenceWidget {
    height(info: FenceInfo): number
    mount(host: HTMLElement, context: FramedFenceContext): Omit<MountedFence, 'update'> & { update(context: FramedFenceContext): void }
}

/**
 * What a fence of an extension in frames may be registered with: what the Client asks with nothing
 * drawn. A paste is decided at once, so the links the fence takes are declared (`fromPaste.links`)
 * and no function is asked. `identify` is left out.
 *
 * @public
 */
export interface FramedFenceOptions extends Pick<FenceOptions, 'title' | 'publish' | 'quote'> {
    /**
     * The links that become this fence when one is pasted on a line of its own, each an https
     * address read as a site and the start of a path: `"https://video.example.com/watch"` takes
     * `https://video.example.com/watch?v=…`. A path may hold `{digits}` where a number goes:
     * `"https://clip.example/{digits}"` takes `https://clip.example/9` and leaves
     * `https://clip.example/about`. The link is the fence's one body line. The extension is told
     * of no paste.
     */
    fromPaste?: { links: string[] }
}

/**
 * A Context Menu row of an extension in frames: its condition and words are declared as text.
 *
 * @public
 */
export interface FramedContextMenuItem extends Omit<ContextMenuItem, 'label' | 'when' | 'separatorBefore'> {
    label: string
    when?: string
    separatorBefore?: boolean | string
}

/**
 * A Command Menu row of an extension in frames: its condition and second line are declared as text.
 *
 * @public
 */
export interface FramedCommandMenuItem extends Omit<CommandMenuItem, 'detail' | 'when'> {
    detail?: string
    when?: string
}

/**
 * An Activity Bar shortcut of an extension in frames: its condition is declared as text.
 *
 * @public
 */
export interface FramedGraphSidebarButton extends Omit<GraphSidebarButton, 'when'> {
    when?: string
}

/**
 * The context an extension that runs in frames is started with, in each of its frames.
 *
 * @public
 */
export interface FramedExtensionContext
    extends Omit<
        ExtensionContext,
        | 'concepts'
        | 'index'
        | 'documents'
        | 'editor'
        | 'layout'
        | 'commands'
        | 'contextMenu'
        | 'commandMenu'
        | 'graphSidebar'
        | 'auth'
        | 'dialogs'
        | 'contributions'
        | 'personalRecords'
        | 'quotes'
        | 'nameFilters'
        | 'embeddedEditors'
        | 'annotations'
        | 'journal'
        | 'assets'
        | 'embeds'
    > {
    readonly concepts: Pick<ExtensionConcepts, 'key'> & {
        /** The name a concept resolves to: an alias's page, a page's own title, or the name itself. */
        canonicalName(name: string): Promise<string>
    }
    readonly index: Omit<ExtensionIndex, 'allConcepts'> & {
        /** Every name the index knows, aliases and Pageless Concepts included. */
        allConcepts(): Promise<readonly ConceptCandidate[]>
    }
    readonly documents: Omit<ExtensionDocuments, 'formatGuide'> & {
        /** How EtherPK's documents are written, for a language model to read. */
        formatGuide(): Promise<string>
    }
    readonly editor: {
        registerFence(info: string, widget: FramedFenceWidget, options?: FramedFenceOptions): () => void
        /** Put a block at the caret. Resolves to false where nothing was put in. */
        insertBlock(text: string, options?: { focus?: boolean }): Promise<boolean>
        /**
         * Open a panel beneath a line of the editor the person last used, holding the content
         * registered under `options.panel`. `closed` resolves with why the panel closed:
         * `unavailable` when the document can hold no panel, as when it never opened, and
         * `closed` otherwise. It rejects when the Client refused the request.
         */
        openPanel(options: FramedInlinePanelOptions): { close(): void; closed: Promise<InlinePanelCloseReason> }
    }
    /**
     * The inline panels the extension can open, each by a name starting with its id. A panel's
     * content is registered in `activate`, as a window's is, and drawn in a frame of its own when
     * `editor.openPanel` names it.
     */
    readonly inlinePanels: { register(name: string, panel: FramedInlinePanel): () => void }
    /**
     * The windows the extension can open, each by a name starting with its id. A window's content
     * is registered in `activate`, as a fence's widget is, and drawn in a frame of its own when
     * `layout.openWindow` names it.
     */
    readonly windows: { register(name: string, window: FramedWindow): () => void }
    readonly layout: Omit<ExtensionLayout, 'openWindow' | 'isDraft' | 'activeFile'> & {
        /**
         * Open a window the Client draws over the page, holding the content registered under
         * `options.window`. Only straight after a person pressed something. One at a time: opening
         * another closes the one before. `closed` resolves with what the content closed with, or
         * with nothing when the person closed it, and rejects when the Client refused to open it.
         */
        openWindow(options: FramedWindowOptions): { close(): void; closed: Promise<unknown> }
        /**
         * Open a page in a new browser tab, at an https address of one of the hosts the manifest
         * names, when a person has just pressed something. A link in a frame (`<a href>`) to such
         * an address opens this way by itself. Rejects for any other address, and with no press.
         */
        openLink(href: string): Promise<void>
    }
    readonly commands: ExtensionCommands
    readonly contextMenu: { register(item: FramedContextMenuItem): () => void }
    readonly commandMenu: { register(item: FramedCommandMenuItem): () => void }
    readonly graphSidebar: { register(button: FramedGraphSidebarButton): () => void }
    readonly auth: Pick<ExtensionAuth, 'redirectUri'> & {
        /** Open a sign-in window at `url`. Needs the `sign-in` permission. A sign-in is given up by closing its window. */
        authorize(url: string): Promise<Record<string, string>>
    }
    readonly dialogs: {
        /**
         * Ask for one line or a few. The Client checks an answer at each key, so a frame's prompt
         * declares what a right answer is: one link under an address `links` names, as a fence's
         * `fromPaste.links` does, with `message` said under the field for anything else.
         */
        prompt(options: Omit<PromptOptions, 'validate'> & { validate?: { links: string[]; message: string } }): ReturnType<ExtensionDialogs['prompt']>
        choose(options: Omit<ChooseOptions, 'submitLabel'> & { submitLabel?: string }): ReturnType<ExtensionDialogs['choose']>
    }
    /** The hosts whose video players a fence may answer. */
    readonly embeds: { readonly frameHosts: readonly string[] }
    /**
     * The person's clipboard. A frame cannot write to it itself. Needs the `clipboard.write`
     * permission, and works only straight after a person pressed something, as a Copy button is.
     */
    readonly clipboard: { writeText(text: string): Promise<void> }
}
