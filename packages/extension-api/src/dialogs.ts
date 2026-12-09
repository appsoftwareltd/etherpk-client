/**
 * Dialogs the Client draws for an extension, so every extension's questions look and behave like the
 * Client's own: the keyboard stays inside while one is open, Enter answers (Ctrl+Enter or Cmd+Enter
 * in a field of several lines), Esc cancels, and the keyboard returns where it was when one closes. Each dialog names the extension that asks, and
 * shows every string it is given as plain text, never as markup. The calendar `pickDate` opens is
 * drawn beside the extension's own element rather than over the page, so it names nobody.
 */

/**
 * A question with text for an answer: one line, or several lines with {@link PromptOptions.multiline}.
 *
 * @public
 */
export interface PromptOptions {
    /** The dialog's heading. */
    title: string
    /** The text field's label. */
    label: string
    /**
     * Help shown under the field, in muted text, and read out with the field by a screen reader:
     * what the answer is for, or how it should be written. Plain text, one or two sentences.
     */
    hint?: string
    /**
     * True for an answer of several lines: the field is a text area, in which Enter adds a line and
     * Ctrl+Enter (Cmd+Enter on a Mac) answers. The answer keeps its line breaks. Left out or false,
     * the field is one line and Enter answers.
     */
    multiline?: boolean
    /** Example text shown in the empty field. */
    placeholder?: string
    /** The field's text when the dialog opens. */
    value?: string
    /** The button that answers. "OK" when left out. */
    submitLabel?: string
    /**
     * Checks the answer when it is given: a message saying what is wrong, shown at the field, or
     * undefined when it is fine. The dialog stays open, with the text kept, until it is fine.
     */
    validate?(value: string): string | undefined
}

/**
 * One of the answers a {@link ChooseOptions} question offers.
 *
 * @public
 */
export interface ChooseChoice {
    /** What `choose` resolves to when this answer is picked. */
    value: string
    /** What the dropdown shows for it. */
    label: string
}

/**
 * A question answered by picking one of a list of answers from a dropdown and confirming it.
 *
 * @public
 */
export interface ChooseOptions {
    /** The dialog's heading. */
    title: string
    /** A sentence above the dropdown saying what confirming will do. */
    message?: string
    /** The dropdown's label. */
    label: string
    /** The answers, in the order the dropdown lists them. At least one. */
    choices: ChooseChoice[]
    /** The value of the answer picked when the dialog opens. The first answer when left out. */
    value?: string
    /**
     * The button that confirms: its words, or a function giving its words for the answer picked,
     * so it can say what it will do ("Move 3 tasks to Done"). "OK" when left out.
     */
    submitLabel?: string | ((value: string) => string)
}

/**
 * A day to pick from the Client's calendar, the one the document editor's Date Picker shows.
 *
 * @public
 */
export interface PickDateOptions {
    /**
     * The element the calendar opens beside: below it, or above it where there is no room below.
     * The keyboard returns to it when a day is picked or the calendar is closed with Esc. The
     * calendar closes when the element leaves the page. Asking again with the same element while
     * its calendar is open closes the calendar, so a button that opens it also closes it.
     */
    anchor: HTMLElement
    /** The day the calendar opens on, `YYYY-MM-DD`. Today when left out, or when it names no day. */
    value?: string
    /** What a screen reader announces for the calendar ("Due date"). "Choose a date" when left out. */
    label?: string
}

/**
 * One field of a {@link FormOptions} form.
 *
 * @beta
 */
export interface FormField {
    /**
     * The field's name in the answer `form` resolves to: letters, digits, hyphens and underscores,
     * and no other field's.
     */
    id: string
    /** The field's label. */
    label: string
    /**
     * What the field is: `text` (when left out), a text field, or `blocks`, an outline of
     * [[Block]]s written in the Client's own document editor, as a task's description is in the
     * Task Editor. A `blocks` field has the editor's formatting, links and their completion,
     * pictures, and files pasted or dropped into it, which are uploaded to the graph's files
     * straight away (and stay there if the form is cancelled). Its text is markdown: `- ` bullets
     * nested two spaces a level. Nothing is written to a document: the form answers the markdown.
     * Or `concept`, a [[Concept]] chosen as a Name Filter chooses one: typing offers the graph's
     * names (pages, journal entries, aliases and concepts with no page), and words that are no name
     * yet are offered as one of their own. Its answer is the name chosen, or empty for none.
     */
    kind?: 'text' | 'blocks' | 'concept'
    /**
     * The field's text when the dialog opens. Empty when left out. For a `blocks` field, markdown:
     * a line that is not a bullet becomes one.
     */
    value?: string
    /**
     * A `blocks` field holding one Block on one line, such as a question, drawn as the Block's text
     * alone, with no bullet: Enter and Shift+Enter move the keyboard to the next field (and submit
     * from the last), and never start a second Block or a line; a line break typed, pasted or put in
     * by `fill` is a space. Ignored for a `text` field.
     */
    oneBlock?: boolean
    /**
     * A `blocks` field with an **Add file** button under it, which uploads a file to the graph's
     * files and puts it in the field as a Block of its own, at its end. Ignored for a `text` field.
     */
    addFile?: boolean
    /**
     * True for text of several lines: the field is a text area, in which Enter adds a line and
     * Ctrl+Enter (Cmd+Enter on a Mac) submits the form. Left out or false, the field is one line
     * and Enter submits. A `blocks` field is always of several lines.
     */
    multiline?: boolean
    /** Help shown under the field, in muted text, and read out with the field by a screen reader. */
    hint?: string
    /** Example text shown in the empty field. */
    placeholder?: string
    /**
     * The message shown at the field when the form is submitted with the field empty, such as
     * "Write the question.". The dialog then stays open with every field's text kept. Left out, the
     * field may be left empty.
     */
    required?: string
    /**
     * A button under the field that puts `value` in the field, such as "Use the selected words": in
     * a `text` field in place of what is there, in a `blocks` field at the caret (in place of
     * nothing, in an empty one). The field stays free text: the person may change what it put there.
     */
    fill?: {
        /** The button's words. */
        label: string
        /** The text the button puts in the field. */
        value: string
    }
}

/**
 * A question answered by filling in several fields: text, or outlines of Blocks.
 *
 * @beta
 */
export interface FormOptions {
    /** The dialog's heading. */
    title: string
    /** A sentence above the fields, such as what the form is about. Plain text. */
    intro?: string
    /** The fields, in the order they are drawn. At least one. The keyboard starts in the first. */
    fields: FormField[]
    /** A sentence under the fields, such as what submitting will do. Plain text. */
    note?: string
    /** The button that submits. "OK" when left out. */
    submitLabel?: string
    /**
     * True to keep what was typed when the dialog is closed any way but Cancel (Esc, its close
     * button, a press outside it), as the Task Editor keeps a new task: the form is submitted when
     * every required field is filled, and otherwise the dialog asks whether to discard what was
     * typed. Cancel asks too, once something was typed. A form nothing was typed into just closes.
     * Left out or false, closing the dialog cancels it.
     */
    keepOnClose?: boolean
    /**
     * The question the dialog asks before discarding what was typed, with `keepOnClose`, such as
     * "Discard this new Flashcard? Nothing of it has been saved.". "Discard what you typed? Nothing of
     * it has been saved." when left out.
     */
    discardQuestion?: string
}

/**
 * One part of a Block that {@link ExtensionDialogs.editBlock} shows, in the Client's document
 * editor on the document itself.
 *
 * @beta
 */
export interface BlockEditorField {
    /** The field's name: letters, digits, hyphens and underscores, and no other field's. */
    id: string
    /** The field's label, such as "Question". A refused edit's notice names the part by it. */
    label: string
    /**
     * Which lines of the Block: `own`, its first line as written and the lines that continue it, drawn
     * as the Block's text alone with no bullet, on one line (Enter and Shift+Enter move to the next
     * field, and a line break typed or pasted is a space; lines that already continue it stay), or
     * `nested`, every Block nested under it.
     */
    part: 'own' | 'nested'
    /**
     * For an `own` field: a concept whose links on the Block's first line the field keeps in the
     * document and does not show, such as a marker the line is read by. A link to another name of the
     * concept's page is hidden too, with the space beside it. No key in the field deletes, changes or
     * moves one off the line, and none is refused because of one. When the dialog closes, each is moved
     * to the end of the line, as written, in one change, since the person could not see where it stood.
     */
    hiddenLink?: string
    /** Help shown under the field, in muted text, and read out with the field by a screen reader. */
    hint?: string
    /**
     * What an empty `nested` field says, such as "Write the answer". Pressing it, or typing into it,
     * starts the first Block under the Block.
     */
    placeholder?: string
    /** An **Add file** button under the field, as {@link FormField.addFile} draws. */
    addFile?: boolean
}

/**
 * A dialog editing one Block of a document in place, its parts each in a field of its own.
 *
 * @beta
 */
export interface BlockEditorOptions {
    /** The dialog's heading. */
    title: string
    /** A sentence above the fields. Plain text. */
    intro?: string
    /** A sentence under the fields. Plain text. */
    note?: string
    /** The document the Block is in, by its concept. */
    document: string
    /**
     * The Block's first line in the document's body, from 0, frontmatter left out: as the index
     * counts lines, and as a link button's target gives it (`LinkActionTarget.line`). The fields follow the Block
     * through edits from then on.
     */
    line: number
    /** The fields, in the order they are drawn. At least one. The keyboard starts in the first. */
    fields: BlockEditorField[]
}

/**
 * How a Block Editor closed: `{ openAt }`, the Block's body line as it is now, when the person
 * pressed **Open in document**, for the extension to open the document there.
 *
 * @beta
 */
export interface BlockEditorClosed {
    openAt: number
}

/**
 * A dialog the extension fills itself, for an editing surface whose controls do not fit in a form:
 * the Client draws the frame and the extension draws what is in it.
 *
 * @beta
 */
export interface DialogFrameOptions {
    /** The dialog's heading. */
    title: string
    /**
     * The extension's own element, drawn as the dialog's body. The Client moves it into the dialog
     * and it stays the extension's: its controls, their state and their keys. Draw it before asking
     * for the frame, so the keyboard can start in it: the dialog gives it to the first control marked
     * `data-autofocus`, else the first field, as the Client's own dialogs do.
     */
    body: HTMLElement
    /**
     * The extension's own element for the dialog's foot, under a rule after the body: its buttons, and
     * a line saying what happened. Its children are laid out in a row at the right, and a child with
     * an automatic left or right margin takes the room left (`margin-right: auto` puts a status line on
     * the left). The foot is left out when this is.
     */
    footer?: HTMLElement
    /**
     * The person asked to close the dialog: Esc, its close button, a press outside it, or Back. The
     * dialog stays open until the extension calls `destroy`, so it can keep it open to say why it
     * cannot close yet.
     */
    onClose(): void
    /**
     * The dialog's primary action, run by Enter in a one-line field and by a button of
     * `type="submit"` in the body or the foot. Every other button must be `type="button"`. Left out,
     * Enter in a field does nothing.
     */
    onSubmit?(): void
    /**
     * Something the dialog started is still running: every control in it is disabled, and it cannot
     * be closed, with `busyReason` shown where its close button was. False when left out.
     */
    busy?: boolean
    /** Why a busy dialog cannot be closed: "Creating the task…". "Finishing this first…" when left out. */
    busyReason?: string
    /** The dialog's `data-testid`, for the extension's own browser tests. */
    testId?: string
}

/**
 * What {@link MountedDialogFrame.set} changes. A key left out keeps its value.
 *
 * @beta
 */
export interface DialogFrameChanges {
    /** A new heading. */
    title?: string
    /** Whether something the dialog started is still running. */
    busy?: boolean
    /** Why the busy dialog cannot be closed. */
    busyReason?: string
}

/**
 * A dialog frame on screen.
 *
 * @beta
 */
export interface MountedDialogFrame {
    /** Show a new title, or a busy dialog, or end one. */
    set(changes: DialogFrameChanges): void
    /**
     * Close the dialog and take it, with the extension's elements, out of the page. The keyboard goes
     * back to what had it when the dialog opened. Calling it again does nothing.
     */
    destroy(): void
}

/**
 * Dialogs.
 *
 * @public
 */
export interface ExtensionDialogs {
    /**
     * Ask for text: one line, or several lines with `multiline`. Resolves to the text, trimmed at
     * its ends with the line breaks inside it kept, or undefined when it was cancelled.
     */
    prompt(options: PromptOptions): Promise<string | undefined>
    /** Ask for one of a list of answers. Resolves to the value picked, or undefined when it was cancelled. */
    choose(options: ChooseOptions): Promise<string | undefined>
    /**
     * Ask for a day from the Client's calendar, opened beside `options.anchor`. Arrow keys move a
     * day or a week, Page Up and Page Down a month, Enter or a click picks, and Esc, Tab or a click
     * elsewhere closes it. Resolves to the day as `YYYY-MM-DD`, or undefined when it was closed
     * without one. One calendar is open at a time: asking for another closes the first.
     */
    pickDate(options: PickDateOptions): Promise<string | undefined>
    /**
     * Ask for text in several fields at once. Resolves to each field's text by the field's `id`,
     * trimmed at its ends with the line breaks inside it kept, or undefined when it was cancelled.
     * A field with `required` left empty keeps the dialog open, with the message at that field.
     * Rejects when the options hold no field, or two fields with one id.
     *
     * @beta
     */
    form(options: FormOptions): Promise<Record<string, string> | undefined>
    /**
     * Edit one Block of a document in place: a dialog drawn as {@link ExtensionDialogs.form}'s with
     * `blocks` fields is, each field the Client's document editor on the document itself, showing
     * one part of the Block. Every edit is written as it is typed, as in a tab, and one that would
     * reach outside its part is refused with a notice. The dialog has no submit button: Done, Esc,
     * its close button and a press outside it close it. Resolves once it has closed, to where the
     * Block is when the person pressed **Open in document**, or to undefined. Rejects when the options
     * hold no field, or two fields with one id. A line that holds no bullet says so in the dialog.
     *
     * @beta
     */
    editBlock(options: BlockEditorOptions): Promise<BlockEditorClosed | undefined>
    /**
     * Draw the Client's dialog around the extension's own elements, in the frame of a dialog of
     * editors: wide, at the top of the window, and the whole screen on a phone. The dialog keeps the
     * keyboard inside while it is open, and Esc, its close button, a press outside and Back ask the
     * extension to close it (`onClose`). Unlike the other dialogs it waits for no other and names no
     * extension: the extension draws everything in it. Embedded editors
     * ({@link ExtensionContext.embeddedEditors}) can be drawn in its body. The Client takes it away
     * when the extension stops. Throws for options it cannot draw: no title, no body, one element for
     * the body and the foot, or no `onClose`.
     *
     * @beta
     */
    frame(options: DialogFrameOptions): MountedDialogFrame
}
