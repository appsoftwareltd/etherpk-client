/**
 * The **context-menu Contribution Point** that feeds the [[Context Menu]] (CONTEXT.md) — the
 * menu raised by right-click or long-press on a specific thing. Like the menu-item kind that
 * feeds the [[Command Menu]] and the command-bar kind that feeds the [[Command Bar]], each
 * descriptor is a presentation row resolving to one [[Command]]; this is a presentation
 * surface, not a new kind of command.
 *
 * The registry's **fourth kind**, absorbed at no cost exactly as
 * docs/adr/0017-contribution-registry-generalised-early-for-the-command-menu.md intended.
 *
 * What sets it apart from the other two surfaces: a Context Menu always acts on a **target**
 * rather than on whatever is focused. The target travels to the Command as its argument
 * (`execute(id, target)`), and `when` receives it so a row can decide whether it applies —
 * which is how one registration provides both "Add to favourites" and "Remove from
 * favourites" without two near-identical entries fighting over the same slot.
 */

import type { ViewFavourite } from '#lib/document/favourite-entry.js'

import type { ContributionRegistry } from './contribution-registry'

/** The point kind under which Context Menu rows are registered. */
export const CONTEXT_MENU_KIND = 'context-menu'

/**
 * What a Context Menu was raised on. `kind` lets a row apply to some surfaces and not
 * others — a document tab and a Favourites row are both documents, but only the latter
 * offers "Remove from favourites" as its primary action.
 *
 * A union rather than one shape because the menu now acts on two genuinely different things.
 * A row declares which by narrowing on `kind` in its `when`; {@link isDocumentTarget} and
 * {@link isAssetTarget} are the narrowings, so no row has to know the whole union.
 */
export type ContextMenuTarget =
    | DocumentContextMenuTarget
    | AssetContextMenuTarget
    | TabContextMenuTarget
    | WikilinkContextMenuTarget
    | BacklinkContextMenuTarget
    | MisspellingContextMenuTarget
    | LineContextMenuTarget
    | BlockContextMenuTarget
    | TaskContextMenuTarget
    | BookmarkContextMenuTarget
    | BookmarkGroupContextMenuTarget
    | ViewFavouriteContextMenuTarget
    | ExtensionContextMenuTarget
    | PlainEntryContextMenuTarget
    | PlainEditorContextMenuTarget
    | SidebarViewContextMenuTarget
    | ActivityBarContextMenuTarget
    | TableContextMenuTarget

/**
 * A row or a column of a Table Grid, from its handle on the grid (ADR 0205). The rows act on the
 * table at the caret, which the handle's press has put in that row and column, so the target says
 * only what the rows are offered and labelled by.
 */
export interface TableContextMenuTarget {
    kind: 'table-row' | 'table-column'
    /** The document's concept, and the editor's panel. */
    concept: string
    panelId?: string
    /** The row is the header, which a table always has: it is not removed, and nothing goes above it. */
    header: boolean
    /** How many columns the table has: its last one is not removed. */
    columns: number
    /** The column's alignment, which its menu ticks. */
    align: 'left' | 'center' | 'right' | null
    /** How many body rows and columns its removal takes: those of the block of cells selected, or one. */
    selectedRows: number
    selectedColumns: number
}

/**
 * An icon of the [[Activity Bar]]: a View of the Primary Sidebar that the person arranges
 * (ADR 0198). Its rows hide it, reorder it and move it to the Secondary Sidebar.
 */
export interface SidebarViewContextMenuTarget {
    kind: 'sidebar-view'
    /** The View's kind, which is what a [[Sidebar Arrangement]] names it by. */
    viewKind: string
    panelId: string
}

/** The [[Activity Bar]] itself, from the button at its foot: the hidden Views, the workspace's settings, Keyboard shortcuts, its side, Reset workspace. */
export interface ActivityBarContextMenuTarget {
    kind: 'activity-bar'
}

/**
 * An entry of a [[Plain Folder]]'s file tree, named by its path from the folder's root, or the
 * tree's own background (`entry: 'root'`, with the empty path): where a new file would go.
 */
export interface PlainEntryContextMenuTarget {
    kind: 'plain-entry'
    path: string
    entry: 'file' | 'directory' | 'root'
    /**
     * The entry is, or is inside, a directory that holds an EtherPK graph of its own. Its files
     * are that graph's to change, so the tree offers to open the graph and nothing that writes.
     */
    inGraph?: boolean
    /** A deleted file, listed for its change: the folder holds nothing to act on. */
    gone?: boolean
}

/**
 * The editor a file of a [[Plain Folder]] is open in, from the button that names it above the file:
 * the editors it can open in, and the default for its kind (ADR 0204).
 */
export interface PlainEditorContextMenuTarget {
    kind: 'plain-editor'
    path: string
}

/**
 * A line of a document in an editor: what a right-click on text raises when nothing claims it
 * first, and what the wikilink and misspelling menus carry as `line` so their rows can act on the
 * line too ([[Bookmark]], ADR 0159).
 */
export interface EditorLine {
    /** The document's concept. */
    concept: string
    /** The editor's panel, so a row acts in the editor that raised the menu. */
    panelId?: string
    /** 1-based. */
    line: number
    /**
     * The line's text when the menu opened, so a row that rewrites the line (a task's status) can
     * tell it still holds the same line: a peer's edit or a reload may move another one there.
     */
    text: string
}

export interface LineContextMenuTarget extends EditorLine {
    kind: 'line'
    /**
     * Only the rows whose id starts with this, such as `task.setPriority.`: what the Command Bar's
     * Priority and Status buttons open. Absent, every row that applies.
     */
    rows?: string
    /**
     * The buttons extensions draw after the line's links that are about the whole line
     * (`editor.registerLinkActions` with `forLine`, Flashcards'), as the menu's rows, as a link's own
     * menu carries its buttons. Read when the menu opened; absent where the line has none.
     */
    actions?: readonly WikilinkMenuAction[]
}

/**
 * A bullet [[Block]] in an editor, with every Block nested under it: what a right-click or long
 * press on a bullet's dot raises. Its rows act on the Block, where the line menu's act on the line.
 */
export interface BlockContextMenuTarget extends EditorLine {
    kind: 'block'
    /** Whether a touch opened it (a long press): the rows that place the caret are offered only then. */
    touch?: boolean
}

/** A [[Task]] a list shows, such as a row of the [[Tasks View]], by its document, line and label. */
export interface TaskContextMenuTarget {
    kind: 'task'
    /** The document's concept. */
    document: string
    /** 0-based, counted from the body as the index counts lines. */
    line: number
    /** The text after the checkbox, tag run included. */
    label: string
    /** Whether its checkbox is ticked, which with the label's tags gives its [[Task Status]]. */
    done: boolean
    /**
     * Called once a row has written the task, with whether it is now ticked, so the list showing
     * it can hold the row in that state until the index catches up, as it holds a tick.
     */
    written?: (done: boolean) => void
}

/** A [[Bookmark]]'s row in the Sidebar. */
export interface BookmarkContextMenuTarget {
    kind: 'bookmark'
    id: string
}

/** The Sidebar's group of [[Bookmark]]s in one document. */
export interface BookmarkGroupContextMenuTarget {
    kind: 'bookmark-group'
    concept: string
}

/**
 * A thing an extension raised the menu on, of a kind it names under its own id, such as a card on
 * a [[Kanban Board]] (`kanban.card`, ADR 0121). Only the extension's own rows check for its kind,
 * and the Client's rows never apply to it.
 */
export interface ExtensionContextMenuTarget {
    /** `<extension id>.<name>`. */
    kind: `${string}.${string}`
    /** Whatever the extension's own rows need to know about the thing. */
    [field: string]: unknown
}

/**
 * A [[Wikilink]] someone right-clicked or long-pressed in an editor (ADR 0065). Deliberately
 * not a document target: a link names a [[Concept]] that may have no page, and the rows that act
 * on a document's own file (Publish…, Delete…) need one. What applies page or pageless are the
 * rows that act on the concept: Rename…, and the favourite pair (ADR 0158), which favourite the
 * page an alias names rather than the alias.
 */
export interface WikilinkContextMenuTarget {
    kind: 'wikilink'
    /** The innermost link under the pointer, as a click resolves it. */
    concept: string
    /** The editor's panel, so a row can act in the right Pane. */
    panelId?: string
    /** The line the link is on, for the rows that act on a line. */
    line?: EditorLine
    /**
     * The document the link is written in: an editor's, or the one a quoted line is from (a
     * Backlink's reference). What keeps a [[Protected Document]]'s links from an extension's rows
     * (`extensions/protected-reach.ts`), which are not offered on a link that names neither this
     * nor its line.
     */
    document?: string
    /**
     * The buttons extensions draw after the link in the editor (`editor.registerLinkActions`), as
     * the menu's rows: the way to them from the keyboard. Read when the menu opened; absent where
     * the link has none.
     */
    actions?: readonly WikilinkMenuAction[]
}

/** One button after a [[Wikilink]], as a row of the link's Context Menu, or of its line's. */
export interface WikilinkMenuAction {
    /** The button's id, under its extension's. */
    id: string
    /** Its icon's name in the icon table. */
    icon: string
    /** What the button does, as its tooltip says. */
    label: string
    /** Do what a press on the button does, on the link as it stands when the row is pressed. */
    run(): void
}

/**
 * A [[Backlink]] in a backlinks list (the Backlinks panel, or the section beneath a document):
 * the source document's heading, or one reference in it. Its rows open the source beside the
 * Pane `panelId` is in, at the reference's line when there is one (ADR 0155).
 */
export interface BacklinkContextMenuTarget {
    kind: 'backlink'
    /** The document the reference is written in. */
    concept: string
    /**
     * The panel to open beside: the document the list sits beneath, or for the panel, the front
     * View of the main Pane a click in it opens into.
     */
    panelId: string
    /** The 0-based body line the reference is on, as the index counts it; absent on a heading. */
    line?: number
}

/**
 * A word [[Spell Check]] underlined, right-clicked or reached with Shift+F10 in an editor. It
 * carries its suggestions, fetched before the menu opened, so each suggestion row is a label and
 * nothing more; and its range, which the replacing Command checks still holds the same word
 * before it edits.
 */
export interface MisspellingContextMenuTarget {
    kind: 'misspelling'
    word: string
    from: number
    to: number
    /** Up to five corrections, best first. */
    suggestions: string[]
    /** The line the word is on, for the rows that act on a line. */
    line?: EditorLine
}

/** A [[Document]], reached from its tab, a [[Favourite]], [[Recents]], or a row of the Library. */
export interface DocumentContextMenuTarget {
    kind: 'document-tab' | 'favourite' | 'recent' | 'document-row'
    /** The [[Concept]] the row acts on. */
    concept: string
    /** The panel it is open as, when the target IS a tab — what the close rows act on. */
    panelId?: string
    /** See {@link TabContextMenuTarget.vertical}; meaningful only when the target is a tab. */
    vertical?: boolean
}

/**
 * A [[Pane]] tab that is not a [[Document]] — an [[Asset]] tab, the Library, anything else
 * openable into the main region. It carries no concept, so the document rows do not apply; the
 * tab-management rows (close others, close to the right) do, and those are the whole reason a
 * non-document tab has a menu at all.
 */
export interface TabContextMenuTarget {
    kind: 'tab'
    panelId: string
    /** The View the tab shows: what "Add to favourites" names when its kind can be a [[Favourite]] (ADR 0169). */
    view?: { kind: string; target: string }
    /** The tab's title as it reads: a PDF's or an EBook's file name, which its favourite keeps. */
    title?: string
    /**
     * The tab is drawn as a row of a vertical list, as the phone draws its open documents, rather
     * than in a strip: the rows that close tabs by position say below and above, not right and left.
     */
    vertical?: boolean
}

/**
 * A View [[Favourite]]'s row in the Explorer: a Kanban board, a Map View (ADR 0169). Not a
 * document, so the document rows do not apply; the favourite pair does.
 */
export interface ViewFavouriteContextMenuTarget {
    kind: 'view-favourite'
    favourite: ViewFavourite
}

/** The panel a tab-management row acts on, or `null` when the target is not a tab. */
export function tabPanelIdOf(target: ContextMenuTarget): string | null {
    if (target.kind === 'tab') return target.panelId
    return target.kind === 'document-tab' ? (target.panelId ?? null) : null
}

/** Whether the target is a tab drawn in a vertical list (see {@link TabContextMenuTarget.vertical}). */
export function isVerticalTab(target: ContextMenuTarget): boolean {
    return (target.kind === 'tab' || target.kind === 'document-tab') && target.vertical === true
}

/**
 * An [[Asset Reference]] someone acted on. Downloading it or opening its tab needs nothing but
 * the reference; **editing** it needs to know where it sits, because one line can hold the same
 * asset twice and removing the wrong occurrence looks like nothing happened.
 *
 * So the position is optional, and its absence is the honest answer for a surface that only
 * *shows* a reference — the references [[View]] renders lines out of *other* documents, and the
 * edit would land in the active editor. `asset.delete` is therefore not offered there; see
 * {@link isEditableAssetTarget}. Where a position is given it is resolved when the menu opens,
 * and a command re-finds the reference on that line rather than trusting a stored character
 * offset, which an edit above would have invalidated.
 */
export interface AssetContextMenuTarget {
    kind: 'asset'
    /** The reference exactly as the document writes it, e.g. `../assets/q3.a1b2c3d4.pdf`. */
    ref: string
    /** 1-based line number holding it, at the moment the user acted. */
    line?: number
    /** Which occurrence of `ref` on that line, 0-based. */
    occurrence?: number
    /** The document holding it, from its own editor rather than whichever document is active. */
    concept?: string
    /**
     * The panel to open the file beside, in the Pane to its right (ADR 0155), so what holds the link
     * stays in view: a link in an extension's quote that asks for it (`context.quotes`, `opensBeside`).
     * Absent, the file opens where the Layout places it.
     */
    beside?: string
    /**
     * The editor line it stands on, when the menu was opened from the keyboard at the caret: the
     * menu then carries the line's rows too (ADR 0159), as Shift+F10 elsewhere on a line does.
     */
    editorLine?: EditorLine
    /**
     * The menu was raised on a row of the [[Library]]'s Files tab, for the file with this identity.
     * The menu then has the rows that act on the file itself and on no reference: Copy link,
     * Rename and Delete.
     */
    library?: { fileId: string }
}

/** An asset target that carries the position an edit needs. */
export type EditableAssetTarget = AssetContextMenuTarget & { line: number; occurrence: number }

/**
 * The document kinds, named rather than inferred from what is left: a guard that excluded the
 * other kinds took every kind added after it for a document.
 */
export function isDocumentTarget(target: ContextMenuTarget): target is DocumentContextMenuTarget {
    return target.kind === 'document-tab' || target.kind === 'favourite' || target.kind === 'recent' || target.kind === 'document-row'
}

/** The editor line a target stands on: a line target itself, or the line under a link or word. */
export function editorLineOf(target: ContextMenuTarget): EditorLine | null {
    if (isLineTarget(target)) {
        const { concept, panelId, line, text } = target
        return { concept, panelId, line, text }
    }
    if (isWikilinkTarget(target) || isMisspellingTarget(target)) return target.line ?? null
    if (target.kind === 'asset') return target.editorLine ?? null
    return null
}

export function isTaskTarget(target: ContextMenuTarget): target is TaskContextMenuTarget {
    return target.kind === 'task'
}

export function isBlockTarget(target: ContextMenuTarget): target is BlockContextMenuTarget {
    return target.kind === 'block'
}

export function isTableTarget(target: ContextMenuTarget): target is TableContextMenuTarget {
    return target.kind === 'table-row' || target.kind === 'table-column'
}

export function isLineTarget(target: ContextMenuTarget): target is LineContextMenuTarget {
    return target.kind === 'line'
}

/** Narrowing for a row that acts on a [[Bookmark]]'s Sidebar row. */
export function isBookmarkTarget(target: ContextMenuTarget): target is BookmarkContextMenuTarget {
    return target.kind === 'bookmark'
}

/** Narrowing for a row that acts on the Sidebar's group of one document's [[Bookmark]]s. */
export function isBookmarkGroupTarget(target: ContextMenuTarget): target is BookmarkGroupContextMenuTarget {
    return target.kind === 'bookmark-group'
}

/** Narrowing for a row that acts on a misspelt word. */
export function isMisspellingTarget(target: ContextMenuTarget): target is MisspellingContextMenuTarget {
    return target.kind === 'misspelling'
}

/** Narrowing for a row that acts on a [[Wikilink]]'s concept. */
export function isWikilinkTarget(target: ContextMenuTarget): target is WikilinkContextMenuTarget {
    return target.kind === 'wikilink'
}

/** Narrowing for a row that acts on a [[Backlink]]. */
export function isBacklinkTarget(target: ContextMenuTarget): target is BacklinkContextMenuTarget {
    return target.kind === 'backlink'
}

/** Narrowing for a row that acts on an [[Asset Reference]]. */
export function isAssetTarget(target: ContextMenuTarget): target is AssetContextMenuTarget {
    return target.kind === 'asset'
}

/**
 * Narrowing for a row that *edits* an [[Asset Reference]] — it needs the position, which only a
 * surface showing the open document can supply.
 */
export function isEditableAssetTarget(target: ContextMenuTarget): target is EditableAssetTarget {
    return isAssetTarget(target) && target.line !== undefined && target.occurrence !== undefined
}

/** What every Context Menu row has, whatever is drawn left of its label. */
interface ContextMenuRow {
    /** Stable, namespaced id (e.g. `favourites.add`). */
    id: string
    /** Visible text. A function so it can read the target ("Remove from favourites"). */
    label: string | ((target: ContextMenuTarget) => string)
    /** Sort key; lower sorts earlier. Equal values keep registration order. */
    order?: number
    /** The Command id this row executes, with the target as its argument. */
    command: string
    /**
     * Rendered with a separator above it — groups destructive or unrelated actions. A function
     * when which row heads its group depends on the target, as with a Kanban card's "Move to"
     * rows, which leave out the lane the card is in.
     */
    separatorBefore?: boolean | ((target: ContextMenuTarget) => boolean)
    /** The row deletes or removes something for good: drawn in the danger colour (`gk-menu-item--danger`). */
    danger?: boolean
    /**
     * Applicability; absent ⇒ shown for every target. `context` says where the menu was raised, for a
     * row that applies to a target there and not elsewhere.
     */
    when?: (target: ContextMenuTarget, context: ContextMenuContext) => boolean
    /**
     * The row works in an editor inside a dialog (Editor Content Rules → Editors inside a dialog): it
     * acts on the words, the selection, or the file or link under the pointer where it is, and opens
     * nothing behind the dialog. Only such rows are listed there, so a row is left out of a dialog's
     * menu until it says otherwise. Absent reads as false.
     */
    inDialog?: boolean
}

/** Where a Context Menu was raised. */
export interface ContextMenuContext {
    /**
     * In an editor inside a dialog: a modal dialog was open, and everything behind it is out of reach,
     * so only the rows marked {@link ContextMenuRow.inDialog} are listed.
     */
    inDialog: boolean
}

/** A menu raised outside any dialog. */
const ON_THE_PAGE: ContextMenuContext = { inDialog: false }

/** A row that does something, with the picture of what it does. */
interface IconRow extends ContextMenuRow {
    /**
     * An icon from the app's table (`icons.ts`), drawn left of the label. A function when the
     * picture follows the target, as the label can: the row that moves the Primary Sidebar shows
     * the side it would move to.
     */
    icon: string | ((target: ContextMenuTarget) => string | undefined)
    checked?: undefined
    noIcon?: undefined
}

/** A row that is one choice of several: its picture is the tick on the choice in force. */
interface ChoiceRow extends ContextMenuRow {
    /**
     * Whether this choice is the one in force: drawn with a tick, and a `menuitemradio` to a
     * screen reader.
     */
    checked: (target: ContextMenuTarget) => boolean
    icon?: undefined
    noIcon?: undefined
}

/** A row with nothing left of its label, and why: its label is the thing itself, as a spelling suggestion is. */
interface PlainRow extends ContextMenuRow {
    /** The reason no picture fits, for whoever reads the registration. */
    noIcon: string
    icon?: undefined
    checked?: undefined
}

/**
 * One Context Menu row. Every row the Client registers says what is drawn left of its label: an
 * icon for an action, a tick for a choice, or the reason it has neither. A menu keeps the icon's
 * column on every row, so the labels stay in line.
 */
export type ContextMenuItem = IconRow | ChoiceRow | PlainRow

/** Register a Context Menu row; returns an unregister fn. */
export function registerContextMenuItem(registry: ContributionRegistry, item: ContextMenuItem): () => void {
    return registry.register(CONTEXT_MENU_KIND, item.id, item)
}

/** A row's icon, and for a row that is a choice, whether it is the one in force, which its tick shows. */
function rowIcon(item: ContextMenuItem, target: ContextMenuTarget): { icon?: string; checked?: boolean } {
    if (!item.checked) {
        const icon = typeof item.icon === 'function' ? item.icon(target) : item.icon
        return icon === undefined ? {} : { icon }
    }
    const checked = item.checked(target)
    return checked ? { icon: 'check', checked } : { checked }
}

/** The applicable rows for `target`, ordered by `order` then registration order; in a dialog, only those that work there. */
export function listContextMenuItems(
    registry: ContributionRegistry,
    target: ContextMenuTarget,
    context: ContextMenuContext = ON_THE_PAGE,
): { id: string; label: string; command: string; icon?: string; checked?: boolean; separatorBefore: boolean; danger: boolean }[] {
    return registry
        .list(CONTEXT_MENU_KIND)
        .map((e) => e.value as ContextMenuItem)
        .filter((item) => !context.inDialog || item.inDialog === true)
        .filter((item) => !item.when || item.when(target, context))
        .filter((item) => !(isLineTarget(target) && target.rows) || item.id.startsWith(target.rows))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((item) => ({
            id: item.id,
            label: typeof item.label === 'function' ? item.label(target) : item.label,
            command: item.command,
            ...rowIcon(item, target),
            separatorBefore: typeof item.separatorBefore === 'function' ? item.separatorBefore(target) : (item.separatorBefore ?? false),
            danger: item.danger === true,
        }))
}
