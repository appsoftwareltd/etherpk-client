<script lang="ts">
    /**
     * The Client's document editor embedded in a resizable box (`components/part-box/EditorPartBox.svelte`,
     * ADR 0170): one `blocks` field of the dialog behind `context.dialogs.form` and
     * `context.dialogs.editBlock` (`FormDialog.svelte`, ADR 0224), and every editor an extension
     * draws through `context.embeddedEditors.mount` (`embedded-editors.svelte.ts`, ADR 0225), the
     * Kanban extension's [[Task Editor]]'s description, comments and additional context among them.
     * One component, so a form's editor and the Task Editor's behave alike.
     *
     * Two sources, one field:
     *
     * - **Held** (a form, a new task's description): a draft held in memory (`held-document.ts`),
     *   which the form answers as markdown when it is submitted. Nothing of it is in a document until
     *   the extension writes it.
     * - **Live** (a Block Editor, an existing task): the document itself, showing one part of the
     *   Block or task on `line` (`block-part-range.ts`, `task-part-range.ts`). Every keystroke is the
     *   document's at once, and an edit reaching outside the part is refused with a notice that offers
     *   the whole document.
     *
     * A field of one Block (`oneBlock`, a Question) shows its draft through the same own-lines range
     * a live Question uses, so a second Block cannot be started in it either way, and Enter moves to
     * the next field (`one-block.ts`). Either way it is drawn as the Block's text alone, with no
     * bullet, and on one line. A live one may hide a link (`hiddenLink`, Flashcards' marker): kept in
     * the document, not shown, and moved to the end of the line when the dialog closes
     * (`hidden-link.ts`, `moveHiddenLinksToEnd`). An empty live nested part (an Unfinished Flashcard's Answer)
     * shows a button in the box: pressing it, or typing a character on it, starts the first Block
     * under the Block, with what was typed in it. A part started that way and still empty when the
     * dialog closes is taken out again (`dropStartedEmptyPart`), so pressing the button and leaving
     * does not leave a Block with nothing in it.
     */
    import { EditorSelection } from "@codemirror/state";
    import type { EditorView } from "@codemirror/view";
    import { onMount, tick, untrack } from "svelte";

    import EditorPartBox from "#lib/components/part-box/EditorPartBox.svelte";
    import { getActiveGraphIndex } from "#lib/document/backlinks/index.js";
    import { todayISO } from "#lib/document/calendar/month-grid-core.js";
    import { conceptPageKey } from "#lib/document/concept-keys.js";
    import type { EditorDocument } from "#lib/document/types.js";
    import type { ViewVisibility } from "#lib/layout/index.js";
    import { openAssetPicker, subscribeAssetPicker } from "#lib/document/view/asset-picker.js";
    import { type BlockPart, blockPartIn, blockPartRange, emptyNestedRemoval, newNestedBlock } from "#lib/document/view/block-part-range.js";
    import DocumentView from "#lib/document/view/DocumentView.svelte";
    import type { ShownPartNames } from "#lib/document/view/edit-refused.js";
    import { hiddenLinksToEnd } from "#lib/document/view/hidden-link.js";
    import { shownRangeIn } from "#lib/document/view/shown-range.js";
    import { type TaskPart, taskPartRange } from "#lib/document/view/task-part-range.js";
    import { typesCharacter } from "#lib/document/view/typed-key.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";

    import { blocksFill } from "./form-dialog";

    let {
        labelId,
        describedBy,
        invalid = false,
        heightKey,
        label,
        minRem,
        hidden = false,
        testId,
        source,
        live,
        names,
        oneBlock = false,
        hiddenLink,
        placeholder,
        panelId,
        visibility,
        oninput,
        onenter,
        onopenintab,
        onemptychange,
    }: {
        /** The label's element id, which names the editor's text to a screen reader. None leaves the text unnamed. */
        labelId?: string;
        describedBy?: string;
        invalid?: boolean;
        /** Under what the box's height is kept on the device (`part-heights.ts`). */
        heightKey: string;
        /** What the box's handle names the part ("Description height"). The part's name in `names`, capitalised, when left out. */
        label?: string;
        /** The box's own height, in rem. 6 for one Block, 10 for more, when left out. */
        minRem?: number;
        /** Draw nothing, keeping the editor mounted. */
        hidden?: boolean;
        testId: string;
        /** A form's draft, held in memory. */
        source?: EditorDocument;
        /** A part of a real document: of the Block on `line` (a Block Editor), or of the task on it (`context.embeddedEditors`). */
        live?: { document: string; line: number; part: BlockPart | TaskPart };
        /** How a refused edit's notice names this part. */
        names: ShownPartNames;
        oneBlock?: boolean;
        /** A live own part's links to this concept (or another name of its page): kept in the document, not shown. */
        hiddenLink?: string;
        /** What an empty live nested part's button says. */
        placeholder?: string;
        /** The panel of the View the editor is drawn in: where a link in it opens. */
        panelId?: string;
        /** Whether the View the editor is drawn in can be seen. */
        visibility?: ViewVisibility;
        /**
         * Each change to the text the editor holds, as it lands in the editor: a key (Backspace, Enter and
         * Tab among them), a paste, a file added or an undo in the box, and a change made elsewhere.
         */
        oninput?: () => void;
        /** Enter in a field of one Block: the dialog's move to its next field. */
        onenter?: () => void;
        /** Open the whole document, where an edit refused here can be made. */
        onopenintab?: () => void;
        /** A live part became empty, or stopped being: the dialog tells the person when its Question has gone. */
        onemptychange?: (empty: boolean) => void;
    } = $props();

    /** A task's part, which has no empty state of its own: its host hides the box while it has no lines. */
    const isTaskPart = (part: BlockPart | TaskPart): part is TaskPart => part !== "own" && part !== "nested";
    // Fixed for the field's life: it is a draft or a part of a document from the start.
    const blockPart = untrack(() => (live && !isTaskPart(live.part) ? live.part : undefined));
    /** The key of the page a link to `concept` opens: its own, or its page's when it is an alias. */
    const pageOf = (concept: string) => conceptPageKey(concept, getActiveGraphIndex()?.candidate(concept));
    /** Whether a link names the concept the field hides, by the page it opens; undefined when it hides none. */
    const hides = untrack(() => {
        const concept = live?.part === "own" ? hiddenLink : undefined;
        return concept === undefined ? undefined : (linked: string) => pageOf(linked) === pageOf(concept);
    });
    const range = untrack(() =>
        live ? (isTaskPart(live.part) ? taskPartRange(live.part) : blockPartRange(live.part, names, hides)) : oneBlock ? blockPartRange("own", names) : undefined,
    );
    const target = untrack(() => live?.document ?? todayISO());
    /** A field of one Block's words, the Question: Enter moves on, and it is drawn as a text box. Fixed for the field's life. */
    const words = untrack(() => oneBlock || live?.part === "own");
    const line = untrack(() => (live ? live.line : oneBlock ? 0 : undefined));

    let view = $state<DocumentView>();
    /** A live part with no lines: an Unfinished Flashcard's Answer, or a Block that is gone. */
    let empty = $state(false);
    let emptyButton = $state<HTMLButtonElement>();
    /** The line a file is being added on, taken out again if the upload dialog closes with nothing. */
    let fileLine: number | null = null;
    /**
     * Whether this field started the live nested part, from its empty state, while the dialog was open:
     * only such a part is taken out on close when it is still empty. One that was there before the
     * dialog opened, empty or not, is the person's and is never touched.
     */
    let startedHere = false;

    function editor(): EditorView | null {
        return view?.editorView() ?? null;
    }

    /** Name the editor's text by the field's label, and describe it by its hint and its error. */
    function labelText(): void {
        const content = editor()?.contentDOM;
        if (!content || labelId === undefined) return;
        content.setAttribute("aria-labelledby", labelId);
        if (describedBy) content.setAttribute("aria-describedby", describedBy);
        else content.removeAttribute("aria-describedby");
        content.setAttribute("aria-invalid", String(invalid));
    }

    $effect(() => {
        void describedBy;
        void invalid;
        labelText();
    });

    /** Read again whether the live part has lines, once the editor has the change. */
    let checkFrame = 0;
    function checkEmpty(): void {
        if (blockPart === undefined) return;
        cancelAnimationFrame(checkFrame);
        checkFrame = requestAnimationFrame(() => {
            const state = editor()?.state;
            // Nothing to read until the document's text has come.
            if (!state || state.doc.length === 0) return;
            const now = blockPartIn(state, blockPart) === null;
            if (now === empty) return;
            const hadFocus = editor()?.hasFocus ?? false;
            empty = now;
            onemptychange?.(now);
            // The keyboard was in the part when its last line went: it moves to the button that starts it again.
            if (now && hadFocus) void tick().then(() => emptyButton?.focus());
        });
    }

    /**
     * The text the editor held when the host was last told of a change. The editor's every update
     * reaches here (`oncaret`), so the host hears of each change to the text however it was made. The
     * box's DOM `input` event alone missed every key the editor's keymap handles (Backspace, Delete,
     * Enter, Tab), a file the upload dialog writes and an undo, and on a synced graph the document's
     * own listeners hear only other devices' changes: a part emptied there stayed on screen.
     */
    let toldOf: unknown = undefined;
    function onEditorUpdate(): void {
        checkEmpty();
        const doc = editor()?.state.doc;
        if (doc === undefined || doc === toldOf) return;
        const first = toldOf === undefined;
        toldOf = doc;
        // The text the editor opened on is no change.
        if (!first) oninput?.();
    }

    /** The caret at the end of what the field shows. */
    function caretAtEnd(cm: EditorView): void {
        const shown = shownRangeIn(cm.state);
        const end = shown ? shown.to : cm.state.doc.length;
        cm.dispatch({ selection: EditorSelection.cursor(end), scrollIntoView: true });
    }

    /**
     * The caret at the end of what a live part shows, and the keyboard in it: false, with nothing
     * changed, while it shows nothing (its lines have not arrived, or have gone). A draft shows all
     * of itself. What `context.embeddedEditors`' `focus` answers.
     */
    export function focusShown(): boolean {
        if (waitingForText()) return false;
        if (empty) {
            emptyButton?.focus();
            return emptyButton !== undefined;
        }
        const cm = editor();
        if (!cm || (range !== undefined && shownRangeIn(cm.state) === null)) return false;
        placing = true;
        cm.focus();
        placing = false;
        caretAtEnd(cm);
        return true;
    }

    /**
     * Whether a live part's document's text is still being read: the editor shows nothing of it yet,
     * and takes no edits until it has (`text-arriving.ts`).
     */
    export function waitingForText(): boolean {
        if (live === undefined) return false;
        // No editor yet: it mounts with the View, and its text comes after.
        return editor() === null ? !couldNotOpen() : (view?.waitingForText() ?? false);
    }

    /** Whether the document could not be opened here: the editor says why, and nothing will arrive. */
    export function couldNotOpen(): boolean {
        return view?.couldNotOpen() ?? false;
    }

    /** The draft's text, or the lines a live part shows now. */
    export function shownText(): string {
        const state = editor()?.state;
        if (!state) return source?.getText() ?? "";
        if (range === undefined) return state.doc.toString();
        const shown = shownRangeIn(state);
        return shown ? state.sliceDoc(shown.from, shown.to) : "";
    }

    /** Where the Block or task the field shows is now, and its line's words, or null for a draft. */
    export function shownLine(): { line: number; text: string } | null {
        return live ? (view?.shownLine() ?? null) : null;
    }

    /** The caret at the end of what the field shows, and the keyboard in it. */
    export function focus(): void {
        if (empty) {
            emptyButton?.focus();
            return;
        }
        const cm = editor();
        if (!cm) return;
        // The keyboard first, then the caret: CodeMirror writes the browser's selection only while it
        // has the keyboard, and a key typed at once goes where the browser's selection is.
        placing = true;
        cm.focus();
        placing = false;
        caretAtEnd(cm);
    }

    /** The field gives itself the keyboard, with the caret where it put it: no place to correct. */
    let placing = false;
    /** When a press in the field last came: the press places the caret where it landed. */
    let pressedAt = 0;

    /**
     * The keyboard came into the field by Tab, or by something giving the text the focus, with no
     * press to place the caret. The browser then puts its caret at the start of the editor's text,
     * which is a hidden line in a field showing part of a document (found by the random UI run,
     * 2026-12-08): the first key typed was refused. The caret goes to the end of what the field shows,
     * as `focus` puts it.
     */
    function onFocusIn(event: FocusEvent): void {
        const cm = editor();
        if (!cm || placing || event.target !== cm.contentDOM || performance.now() - pressedAt < 500) return;
        // At once, for a key typed straight after, and again once CodeMirror has read the browser's
        // selection, if that read put the caret back where nothing has been typed since.
        caretAtEnd(cm);
        const placed = cm.state.selection.main.head;
        const version = cm.state.doc;
        requestAnimationFrame(() => {
            if (cm.hasFocus && cm.state.doc === version && cm.state.selection.main.head !== placed) caretAtEnd(cm);
        });
    }

    /**
     * Words put at the caret, in place of what is selected, or in place of an empty draft's bullet: a
     * field's button. Once the editor takes edits: a live part waiting for its document's text would
     * drop them (`text-arriving.ts`).
     */
    export async function insertWords(words: string): Promise<void> {
        await view?.whenTextArrived();
        const cm = editor();
        if (!cm) return;
        const selection = cm.state.selection.main;
        const change = blocksFill(cm.state.doc.toString(), words, { from: selection.from, to: selection.to });
        cm.dispatch({ changes: { from: change.from, to: change.to, insert: change.insert }, selection: EditorSelection.cursor(change.caret), userEvent: "input.type", scrollIntoView: true });
        placing = true;
        cm.focus();
        placing = false;
    }

    /** Start the first Block under a live Block, with `text` in it, and the keyboard there. */
    async function startNested(text = ""): Promise<EditorView | null> {
        const cm = editor();
        const spec = cm ? newNestedBlock(cm.state, text) : null;
        if (!cm || !spec) return null;
        // Not the person's own edit as the guard judges one (`own-editing.ts`): the part has no lines
        // for an edit of theirs to be inside, and this is the dialog adding the Block they asked for.
        cm.dispatch(spec);
        startedHere = true;
        empty = false;
        onemptychange?.(false);
        await tick();
        placing = true;
        cm.focus();
        placing = false;
        return cm;
    }

    /** The empty part's button: a printable key starts the Block with that character in it. */
    function onEmptyKeydown(event: KeyboardEvent): void {
        if (!typesCharacter(event) || event.key === " ") return;
        event.preventDefault();
        void startNested(event.key);
    }

    /**
     * Start the empty Block a file goes in, at the end of what the field shows, with the caret in
     * it: the editor it is in, or null where there is no line to put it on.
     */
    async function fileBlock(cm: EditorView): Promise<EditorView | null> {
        if (live && isTaskPart(live.part)) {
            // A task's part: its host started the empty Block with a write of its own, and the file
            // goes on the part's last line. A part with no lines yet has no line to put it on.
            if (shownRangeIn(cm.state) === null) return null;
            caretAtEnd(cm);
            return cm;
        }
        if (live) {
            if (empty) return startNested();
            const spec = newNestedBlock(cm.state);
            if (spec) cm.dispatch(spec);
            return cm;
        }
        const text = cm.state.doc.toString();
        // An empty last bullet takes the file; otherwise one is added after everything.
        const reuse = /(^|\n)[ \t]*- ?$/.test(text);
        const insert = reuse ? "" : text.endsWith("\n") || text === "" ? "- " : "\n- ";
        cm.dispatch({ changes: { from: text.length, insert }, selection: EditorSelection.cursor(text.length + insert.length) });
        return cm;
    }

    /**
     * Add a file as a Block of its own at the end of the field, through the Client's upload dialog: an
     * empty Block is started for it (in a task's part, by its host first), and taken out again when the
     * dialog closes with nothing uploaded.
     */
    export async function addFile(): Promise<void> {
        // The Block a file goes in is the host's own write, made once the editor takes edits.
        await view?.whenTextArrived();
        const at = editor();
        const cm = at ? await fileBlock(at) : null;
        if (!cm) return;
        placing = true;
        cm.focus();
        placing = false;
        fileLine = cm.state.doc.lineAt(cm.state.selection.main.head).number;
        openAssetPicker(cm);
    }

    /** The upload dialog closed: a Block it left empty is taken out. */
    function filePickerClosed(): void {
        const cm = editor();
        const number = fileLine;
        fileLine = null;
        if (!cm || number === null || number > cm.state.doc.lines) return;
        const at = cm.state.doc.line(number);
        if (!/^\s*- ?$/.test(at.text) || number === 1) return;
        cm.dispatch({ changes: { from: at.from - 1, to: at.to } });
        checkEmpty();
    }

    /**
     * Move each link the field hides to the end of the Block's first line, as one change: the dialog
     * is closing, and the person could not see where the link stood. Nothing while the text has not
     * arrived, or where it is at the end already.
     */
    export function moveHiddenLinksToEnd(): void {
        const cm = editor();
        if (!cm || hides === undefined || waitingForText()) return;
        const spec = hiddenLinksToEnd(cm.state, hides);
        if (spec) cm.dispatch(spec);
    }

    /**
     * The dialog is closing: a nested part this field started that still holds no words is taken out,
     * in one change, leaving the Block as it was before (`emptyNestedRemoval`). Never while the person
     * types, whose undo it would tangle, and never a part that was there before the dialog opened.
     */
    export function dropStartedEmptyPart(): void {
        const cm = editor();
        if (!cm || !startedHere || blockPart !== "nested" || waitingForText()) return;
        const spec = emptyNestedRemoval(cm.state);
        if (spec) cm.dispatch(spec);
    }

    /** Where the Block is now in the document, 0-based in its body: what Open in document opens. */
    export function blockLine(): number | null {
        return view?.shownLine()?.line ?? null;
    }

    onMount(() => {
        let pickerOpen = false;
        const detachPicker = subscribeAssetPicker((state) => {
            if (pickerOpen && !state.open && fileLine !== null) filePickerClosed();
            pickerOpen = state.open;
        });
        // A live part's lines come and go with every change to the document: this field's typing,
        // another member's, an agent's.
        let detachDocument = () => {};
        if (live && blockPart !== undefined) {
            try {
                detachDocument = workspaceService("store")?.open(live.document).subscribe(checkEmpty) ?? detachDocument;
            } catch {
                // The document cannot be opened here: the editor says so itself.
            }
        }
        // The editor mounts with the View, and its text arrives a moment later.
        let frames = 0;
        const settle = () => {
            labelText();
            checkEmpty();
            if (frames++ < 30 && (!editor() || editor()!.state.doc.length === 0)) requestAnimationFrame(settle);
        };
        requestAnimationFrame(settle);
        return () => {
            cancelAnimationFrame(checkFrame);
            detachPicker();
            detachDocument();
        };
    });
</script>

<!-- The editor, inside whichever box the field is drawn in. -->
{#snippet editorIn()}
    <div class="relative h-full" data-empty={empty || undefined} onfocusin={onFocusIn} onpointerdown={() => (pressedAt = performance.now())} role="presentation">
        <!-- An empty part has nothing to edit: its editor is out of reach, so Tab lands on the button
             over it rather than in text that would refuse every key. -->
        <div class="h-full" inert={empty}>
            <DocumentView
                bind:this={view}
                view={{ kind: "document", target }}
                embedded
                inDialog
                {source}
                {panelId}
                {visibility}
                revealAt={line}
                shownRange={range}
                oneBlock={words ? () => onenter?.() : undefined}
                {onopenintab}
                oncaret={onEditorUpdate}
            />
        </div>
        {#if empty}
            <!-- An empty part: the whole box is the way to start it, by a press or by typing. -->
            <button
                type="button"
                bind:this={emptyButton}
                class="absolute inset-0 flex items-start bg-(--gk-surface-0) px-3 py-2 text-left text-sm text-(--gk-text-muted) hover:bg-(--gk-control-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--gk-accent)"
                aria-labelledby="{labelId} {labelId}-empty"
                aria-describedby={describedBy}
                onclick={() => void startNested()}
                onkeydown={onEmptyKeydown}
                data-testid="{testId}-start"
            >
                <span id="{labelId}-empty">{placeholder ?? "Press here, or type, to add a block"}</span>
            </button>
        {/if}
    </div>
{/snippet}

{#if words}
    <!-- The Question is a text box (2026-12-08): as tall as its words, one line to start with and
         growing as they wrap, with a text box's border and focus ring, and no handle or kept height. -->
    <div
        class={["gk-question-box overflow-hidden rounded-lg border border-(--gk-control-border) bg-(--gk-field-bg)", hidden && "hidden"]}
        data-invalid={invalid || undefined}
        oninput={checkEmpty}
        data-testid={testId}
        data-question-box
    >
        {@render editorIn()}
    </div>
{:else}
    <EditorPartBox
        part={heightKey}
        label={label ?? names.field.charAt(0).toUpperCase() + names.field.slice(1)}
        minRem={minRem ?? 10}
        {hidden}
        oninput={checkEmpty}
        {testId}
    >
        {@render editorIn()}
    </EditorPartBox>
{/if}

<style>
    /* The Question's box is as tall as its text: the View and its scroller follow their content rather
       than fill a box of set height. */
    .gk-question-box :global(.document-view),
    .gk-question-box :global(.document-view__editor),
    .gk-question-box :global(.cm-editor) {
        height: auto;
    }
    .gk-question-box :global(.document-view__editor) {
        overflow: visible;
    }
    /* A refused edit's reason is under the words, in the box's flow, which grows to hold it: laid over
       a box one line tall it would hide the words it is about. */
    .gk-question-box :global(.document-view__refusal) {
        position: static;
        margin: 0 0.5rem 0.5rem;
    }
    /* A text box's focus and error, as `gk-input` draws them (controls.css). */
    .gk-question-box:focus-within {
        border-color: var(--gk-field-focus);
        box-shadow: 0 0 0 1px var(--gk-field-focus);
    }
    .gk-question-box[data-invalid] {
        border-color: var(--gk-text-danger);
    }
</style>
