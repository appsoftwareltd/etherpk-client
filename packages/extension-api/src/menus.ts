/**
 * Rows an extension adds to the Client's menus. A row runs a Command, so every row is reachable
 * from code, keybindings and other menus as well.
 */

/**
 * A document, reached from its tab, a Favourite, Recents or a row of the Library.
 *
 * @public
 */
export interface DocumentMenuTarget {
    /** Where the menu was raised: the document's tab, or a row naming it. */
    kind: 'document-tab' | 'favourite' | 'recent' | 'document-row'
    /** The concept the document is about. */
    concept: string
    /** The panel it is open in, when the target is a tab. */
    panelId?: string
    /** The tab is a row in a vertical list, as a phone draws its open documents. */
    vertical?: boolean
}

/**
 * A tab that is not a document's.
 *
 * @public
 */
export interface TabMenuTarget {
    /** Any tab that is not a document's. */
    kind: 'tab'
    /** The panel the tab belongs to. */
    panelId: string
    /** The tab is a row in a vertical list, as a phone draws its open documents. */
    vertical?: boolean
}

/**
 * A wikilink in an editor.
 *
 * @public
 */
export interface WikilinkMenuTarget {
    /** A wikilink in an editor. */
    kind: 'wikilink'
    /** The concept the link names. */
    concept: string
    /** The editor's panel. */
    panelId?: string
}

/**
 * A thing an extension raises a menu on, of a kind the extension names under its own id
 * (`kanban.card`). Only rows that check for that kind apply to it.
 *
 * @public
 */
export interface ExtensionMenuTarget {
    /** `<extension id>.<name>`. */
    kind: `${string}.${string}`
    /** Whatever the extension's own rows need to know about the thing. */
    [field: string]: unknown
}

/**
 * What a Context Menu can be raised on that an extension may add rows to. The Client also raises
 * menus on things this list does not name, an Asset or a misspelt word, so a row's `when` answers
 * false for any kind it does not check for. Kinds are only ever added to the list: when the Client
 * no longer raises a menu on one, its rows are simply not shown.
 *
 * @public
 */
export type MenuTarget = DocumentMenuTarget | TabMenuTarget | WikilinkMenuTarget | ExtensionMenuTarget

/**
 * A task a Context Menu was raised on, as {@link ExtensionContextMenu.taskOf} names it: where it is,
 * as a task reference names a task.
 *
 * @public
 */
export interface MenuTask {
    /** The concept of the document the task is in. */
    document: string
    /** Its line in the document's body, from 0, frontmatter left out: as the index counts lines. */
    line: number
    /** The task line's text after the checkbox, its tags included. */
    label: string
}

/**
 * One Context Menu row.
 *
 * @public
 */
export interface ContextMenuItem {
    /** Under the extension's id: `graph-view.showConcept`. */
    id: string
    /**
     * The row's text. Text may hold a fact's name in braces, such as the target's `concept`, which
     * is replaced by the fact when the menu opens ({@link ExtensionConditions}). A function reads
     * the target itself, and only an extension that runs in the page may give one.
     */
    label: string | ((target: MenuTarget) => string)
    /** Lower sorts earlier. Rows with equal values keep the order they were added in. */
    order?: number
    /** The Command the row runs, given the target. */
    command: string
    /** An icon drawn left of the label: the extension's own or one of the Client's. */
    icon?: string
    /** A separator above the row: always, or where a declared condition holds. A function only from an extension in the page. */
    separatorBefore?: boolean | string | ((target: MenuTarget) => boolean)
    /** The row deletes or removes something for good, so it is drawn in the danger colour, as the Client's own Delete rows are. */
    danger?: boolean
    /**
     * Whether the row applies to a target. Absent means every target. A row is never offered on a
     * menu raised in the text of a Protected Document (a line, a link, a word, a file link, a table),
     * and none of its functions is called with one.
     *
     * Text is a declared condition over the target's facts and the extension's own
     * ({@link ExtensionConditions}): `kind == 'wikilink' && !garden.hidden`. The target's facts are
     * `kind`, `concept`, `vertical`, `task`, true where the target stands on a task, and `desktop`,
     * true on a desktop or a tablet. A function is
     * asked each time, and only an extension that runs in the page may give one.
     */
    when?: string | ((target: MenuTarget) => boolean)
}

/**
 * What a Command Menu row's `when` may read about the editor it was opened in.
 *
 * @public
 */
export interface CommandMenuContext {
    /** The caret is in a table. */
    inTable: boolean
    /**
     * A table may be inserted at the caret.
     */
    tableInsertable: boolean
    /** The document's body may be written: false in a locked Protected Document. */
    bodyWritable: boolean
    /**
     * The document is a Protected Document, locked or not: where a row whose widget draws no
     * protected content, such as `/map`, is not offered. Absent reads as false.
     */
    protectedDocument?: boolean
    /**
     * The concepts a View about one concept can be opened for from the caret, nearest first: the
     * caret line's links, the links above it in the outline, the document's own concept, then the
     * scopes in its name. Names are as written, an alias as the alias. Worked out only when a row
     * reads it. Absent reads as none. None in a Protected Document, whose links are never told to
     * an extension.
     */
    readonly conceptsAtCaret?: readonly string[]
    /**
     * What the Block at the caret is: `empty` (no words yet), `words`, a `task`, a `heading`, or a
     * line of fenced code (`fence`). A row that makes something of the Block's words, such as Create
     * a Flashcard, reads it. Worked out only when a row reads it. Absent reads as unknown.
     *
     * @beta
     */
    readonly blockAtCaret?: 'empty' | 'words' | 'task' | 'heading' | 'fence'
}

/**
 * One row of the Command Menu, the menu `/` opens in the editor.
 *
 * @public
 */
export interface CommandMenuItem {
    /** Under the extension's id. */
    id: string
    /** The row's text. */
    title: string
    /**
     * A line under the title, or a function that works it out from the editor the menu opened in,
     * each time the menu opens. A function that throws shows no line. Text may hold a fact's name in
     * braces, such as `conceptAtCaret`, and only an extension that runs in the page may give a function.
     */
    detail?: string | ((context: CommandMenuContext) => string | undefined)
    /** An icon drawn before the title: the extension's own or one of the Client's. */
    icon?: string
    /**
     * The heading the row is listed under: `'Insert'` for a row that puts something in the document,
     * `'Go to'` for one that opens a View or a panel or finds something, or `'Settings'` for one that
     * changes how EtherPK behaves. The menu lists the three in that order. Absent, or any other
     * text, the row is listed under Insert when it sets `actsOnText` and under Go to otherwise.
     */
    group?: string
    /**
     * Lower sorts earlier within the group, among the Client's rows and other extensions'. Absent,
     * the row comes after every row of its group that has one.
     */
    order?: number
    /** More words the menu's filter matches. */
    keywords?: string[]
    /**
     * Whether the row is offered here. Absent means everywhere. Text is a declared condition
     * ({@link ExtensionConditions}) over `inTable`, `tableInsertable`, `bodyWritable`,
     * `protectedDocument`, `blockAtCaret`, `conceptAtCaret` (the first link at the caret),
     * `conceptsAtCaret` (how many), `desktop` and the extension's own facts. Only an extension that runs in the
     * page may give a function.
     */
    when?: string | ((context: CommandMenuContext) => boolean)
    /**
     * The row acts on the text at the cursor and nothing else: it inserts or formats text, or copies
     * what the cursor's line holds. Only such rows are offered in an editor that shows part of a
     * document, such as a Kanban task's description, where a row that acts on the tab, the document as
     * a whole, a View or the graph would act on whatever is behind the dialog. Absent means the row
     * is not offered there.
     */
    actsOnText?: boolean
    /** The Command the row runs. */
    command: string
    /**
     * What the Command is given.
     */
    args?: unknown
}

/**
 * A button on the Command Bar, the row of buttons across the bottom of a phone's screen. Pressing
 * it runs `command` and leaves the keyboard where it was, so a Command can tell whether the caret
 * is in the document.
 *
 * @public
 */
export interface CommandBarButton {
    /** Under the extension's id. */
    id: string
    /** The button's name, said to a screen reader and shown as its tooltip: the bar shows icons only. */
    title: string
    /** Its icon: the extension's own or one of the Client's. */
    icon: string
    /**
     * In the bar's pinned group at its right end, which never scrolls away, rather than after the
     * editing buttons that scroll. For an action a person reaches for often.
     */
    pinned?: boolean
    /**
     * The types of file the button works on, by extension (`['pdf']`, or `[]` for none): it is greyed
     * while a tab that shows any other file is in front. Left out, the button takes no notice of what
     * is in front, except that a PDF's tab puts its own tools on the bar, and a button that does not name
     * `pdf` is not shown beside them. A `pinned` button that names a file type also floats at the bottom right of that
     * file's tab in the desktop layout, which has no Command Bar. Only `pdf` files draw it there so far.
     */
    files?: readonly string[]
    /** The Command the button runs. */
    command: string
    /** What the Command is given. */
    args?: unknown
}

/**
 * A shortcut on the Activity Bar, under its Views' icons: a way in to what the extension shows for
 * the whole graph, such as the Graph Map. Pressing it runs `command`. The shortcut is its icon, with
 * `title` as its name and tooltip.
 *
 * @public
 */
export interface GraphSidebarButton {
    /** Under the extension's id. */
    id: string
    /** The shortcut's name, read by a screen reader and shown as its tooltip. */
    title: string
    /**
     * What pressing the button does, such as "Open a map of every place and route in this graph".
     *
     * @deprecated No longer shown, since these buttons left the Explorer: the Activity Bar names a
     * shortcut by its `title`. A shortcut that gives one still works.
     */
    description?: string
    /** The shortcut's icon: the extension's own or one of the Client's. Give one: without it the bar draws a generic icon. */
    icon?: string
    /** Lower lists earlier. A shortcut without one lists after every one that has one. */
    order?: number
    /**
     * Whether the shortcut shows here, asked each time the Activity Bar draws, which it does afresh
     * when the layout changes between desktop and phone. Absent means everywhere. A `when` that
     * throws hides the shortcut. Text is a declared condition over the extension's own facts
     * ({@link ExtensionConditions}), and only an extension that runs in the page may give a function.
     */
    when?: string | (() => boolean)
    /** The Command the shortcut runs. */
    command: string
    /** What the Command is given. */
    args?: unknown
}

/**
 * The facts an extension's declared conditions and words are answered from, beside what the Client
 * knows of the thing a menu was raised on.
 *
 * A condition is text the Client reads once, as a row is added, so nothing of the extension runs
 * when a menu opens: a name is a fact, `'text'`, a number, `true` and `false` are themselves, `==`
 * and `!=` compare them, and `!`, `&&`, `||` and brackets join them. A fact nobody set is not true
 * and equals nothing. Words hold a fact's name in braces, which is replaced by the fact.
 *
 * @public
 */
export interface ExtensionConditions {
    /**
     * Set a fact of the extension's own, named under its id (`garden.hasBeds`), to text, a number,
     * true or false. `null` takes it away.
     */
    set(name: string, value: string | number | boolean | null): void
}

