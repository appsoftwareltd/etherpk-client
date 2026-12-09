<script lang="ts">
    /**
     * The [[Task Editor]] (ADR 0170): a dialog over a [[Kanban Board]], or over whatever is on screen
     * when a task's line or a Tasks View row opens it (`open-task-editor.ts`), that edits one [[Task]]
     * as a title, a [[Lane]], a priority, a due and a scheduled date, [[Free Tag]]s, a description,
     * [[Asset]]s, [[Task Comment]]s and, when the task has lines below its comments, its additional
     * context. It is a way of editing the
     * task's text, never a store: every field is read from the document and written back there
     * (`task-editor-writes.ts`), and the description, comments and additional context are the
     * document's own editor, showing only those lines.
     *
     * It is drawn through the Extension API (ADR 0225, `task-editor-client.ts`): the Client's dialog
     * frame holds the editor's own body and foot (`context.dialogs.frame`), and each part's editor is
     * an Embedded Editor in a resizable box (`context.embeddedEditors`), the one an extension's form
     * draws its fields in. The body and the foot are drawn here, in a hidden holder, and moved into the
     * frame as it opens; the editors are drawn once they are in it.
     *
     * Two modes:
     *
     * - **New** (a lane's "+"): a form. Nothing is written until Create task (or Ctrl/Cmd+Enter); the
     *   description is written in a document held in memory, and creating the task writes the task
     *   line and the description into today's journal entry as one change, and closes the editor:
     *   the board shows the new card, and a comment is added by opening it. A form closed any other
     *   way creates its task when it has a title, and asks first when it has none.
     * - **Editing** (a card): each field is saved as it changes, with an honest "Saving…" and
     *   "Saved". A task line changed elsewhere since it was read is never written over: the editor
     *   says so, keeps what was typed, and offers to read the task again.
     */
    import type { EmbeddedEditorOptions, MountedDialogFrame, MountedEmbeddedEditor, ViewVisibility } from "@appsoftwareltd/etherpk-extension-api";
    import { onDestroy, onMount, tick, untrack } from "svelte";

    import NameFilterBox from "#lib/components/NameFilterBox.svelte";
    import { getActiveGraphIndex } from "#lib/document/backlinks/index.js";
    import { prefersMobileLayout } from "#lib/layout/breakpoint.js";
    import type { NameFilterIndex } from "#lib/extensions/name-filter-box.js";
    import { todayISO } from "#lib/document/calendar/month-grid-core.js";
    import { TASK_COPY_REFERENCE } from "#lib/document/commands/agent-instruction-commands.js";
    import { bulletLabel } from "#lib/document/index-derive.js";
    import { openConceptAtLine } from "#lib/document/open-concept.js";
    import { sameConcept } from "#lib/document/concept-rules.js";
    import { addToJournal, writeInPlaceOrJournal } from "#lib/document/journal-placement.js";
    import type { DocumentStore } from "#lib/document/types.js";
    import { assetReferencesIn, newTaskLines, taskLineWithFreeTag, taskLineWithTitle, titleWords } from "#lib/document/task-structure.js";
    import { type TaskPriority, type TaskStatus } from "#lib/document/task-tags.js";
    import { rewriteTaskLine, taskLineWith } from "#lib/document/task-write.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";

    import {
        type ArchivedTask,
        type CreatedTask,
        type NewTaskStart,
        DATE_FIELDS,
        type DateField,
        EMPTY_DESCRIPTION,
        freeTagProblem,
        tagSuggestions,
        isUntouched,
        PRIORITY_CHOICES,
        readFreeTag,
        type TaskEditorStart,
        LINE_CHANGED,
        PROTECTED_TASK,
        TASK_STATUS_CHOICES,
        taskLoadError,
    } from "./task-editor-model";
    import { taskEditorHost } from "./task-editor-host";
    import { assetShown, viewTaskImages } from "./task-editor-assets";
    import { taskEditorClient } from "./task-editor-client";
    import { pickTaskDate } from "./task-editor-dates";
    import TaskEditorAsset from "./TaskEditorAsset.svelte";
    import { addComment, addDescriptionLine, deleteTask, type ReadTask, readEditedTask, type RemovedTask, removeEmptyComments, saveTaskLine, startComments, type TaskFields } from "./task-editor-writes";

    const {
        concept,
        onBoard = true,
        start,
        panelId,
        visibility,
        onclose,
        onarchived,
        ondeleted,
        oncreated,
    }: {
        /** The board's concept, or null on the Graph Kanban (or outside a board). */
        concept: string | null;
        /**
         * Opened from a board (a card, a lane's "+"), or outside one (a task's line in an editor, a
         * Tasks View row), where the title names the task's document instead of a board.
         */
        onBoard?: boolean;
        start: TaskEditorStart;
        panelId?: string;
        visibility?: ViewVisibility;
        onclose: () => void;
        onarchived: (archived: ArchivedTask) => void;
        ondeleted: (removed: RemovedTask, label: string) => void;
        /** A new task was written: where, and under which concept in today's journal (null in place, or for none). */
        oncreated?: (created: CreatedTask) => void;
    } = $props();

    const uid = $props.id();
    // svelte-ignore state_referenced_locally
    const startedIn: TaskStatus = start.kind === "new" ? start.status : "open";
    /** What a new task's form starts with: a board's lane, or the words, tags and nested lines of the line `/Create a Task` was typed on. */
    // svelte-ignore state_referenced_locally
    const startedWith: NewTaskStart = {
        title: start.kind === "new" ? (start.title ?? "") : "",
        status: startedIn,
        priority: null,
        freeTags: start.kind === "new" ? [...(start.freeTags ?? [])] : [],
        due: null,
        scheduled: null,
        description: start.kind === "new" && start.description ? start.description : EMPTY_DESCRIPTION,
    };
    /** The Block a new task is made from (`/Create a Task`), written over on Create; null for one that goes to today's journal. */
    // svelte-ignore state_referenced_locally
    const madeFrom = start.kind === "new" ? (start.at ?? null) : null;
    /**
     * The concept a new task goes under in today's journal, which the form's Concept field changes:
     * what it was opened with, or the board's. Null for none.
     */
    // svelte-ignore state_referenced_locally
    let chosenConcept = $state<string | null>(start.kind === "new" && start.concept !== undefined ? start.concept : concept);
    /** On a concept's board, a new task given another concept will not show there: the field says so. */
    const leavesBoard = $derived(onBoard && concept !== null && (chosenConcept === null || !sameConcept(concept)(chosenConcept)));

    /** The task as last read or written, which every write starts from; null while it is new. */
    let task = $state.raw<ReadTask | null>(null);
    /** Editing an existing task; false on a new task's form, which closes once its task is created. */
    // svelte-ignore state_referenced_locally
    const editing = start.kind === "edit";
    let loading = $state(editing);
    let loadError = $state<string | null>(null);

    let title = $state(startedWith.title);
    let status = $state<TaskStatus>(startedIn);
    let priority = $state<TaskPriority | null>(null);
    let freeTags = $state<string[]>([...startedWith.freeTags]);
    /** The due and scheduled dates, `YYYY-MM-DD`, as the fields show them. */
    let dates = $state<Record<DateField, string | null>>({ due: null, scheduled: null });
    /** The date field whose calendar is open, for its button's `aria-expanded`. */
    let pickingDate = $state<DateField | null>(null);
    /** Counts calendars opened, so one that closes because another opened leaves `pickingDate` alone. */
    let pickCount = 0;
    type SavedFields = Pick<TaskFields, "title" | "status" | "priority" | "freeTags" | "due" | "scheduled">;
    /** The fields as the document has them, so a field is saved only when it differs. */
    let saved = $state.raw<SavedFields>({ title: "", status: startedIn, priority: null, freeTags: [], due: null, scheduled: null });
    /** The parts of the task the editors show, read again as its text changes. */
    let parts = $state.raw<Pick<TaskFields, "hasDescription" | "hasComments" | "hasAdditionalContext" | "assets">>({
        hasDescription: false,
        hasComments: false,
        hasAdditionalContext: false,
        assets: [],
    });

    type SaveState = "idle" | "saving" | "saved" | "stale" | "missing" | "failed";
    let saveState = $state<SaveState>("idle");
    /** "Saving…" shows only once a write has taken a moment, so it never flashes. */
    let savingShown = $state(false);
    let titleError = $state<string | null>(null);
    let tagInput = $state("");
    /** The graph's Free Tags, read once as the editor opens, which the tag field offers as you type. */
    let graphTags = $state.raw<string[]>([]);
    /** The tag field's list is open: it has the focus and something to offer. Escape closes it. */
    let tagListOpen = $state(false);
    let tagSelected = $state(-1);
    const tagOffers = $derived(tagListOpen ? tagSuggestions(graphTags, tagInput, freeTags) : []);
    let tagError = $state<string | null>(null);
    let commentInput = $state("");
    let commentError = $state<string | null>(null);
    let createError = $state<string | null>(null);
    let creating = $state(false);
    /** A new task with something in it is being closed: the dialog asks first. */
    let discardAsked = $state(false);
    /** A close was refused once because the title could not be saved; the next one closes. */
    let titleUnsaved = false;

    /** The description of a new task, held by its editor until the task is created, read as it changes. */
    let heldText = $state(startedWith.description);

    /** The Client's dialog around the body and the foot below, once they are in it. */
    let frame = $state.raw<MountedDialogFrame | null>(null);
    /** The parts' editors, while each is drawn. */
    let descriptionEditor = $state.raw<MountedEmbeddedEditor | null>(null);
    let commentsEditor = $state.raw<MountedEmbeddedEditor | null>(null);
    let commentInputEl = $state<HTMLInputElement>();
    let addCommentEl = $state<HTMLButtonElement>();
    let addDescriptionEl = $state<HTMLButtonElement>();
    /** The holders the description's and the comments' editors are drawn in, to tell whether either has the keyboard. */
    let descriptionHolderEl = $state<HTMLElement>();
    let commentsHolderEl = $state<HTMLElement>();
    /**
     * The Comments block was started (Add a comment) or emptied (its last comment deleted) in this
     * sitting: if it holds no comment with words when the editor closes, it goes.
     */
    let commentsToTidy = false;
    let additionalContextEl = $state<HTMLElement>();
    let titleEl = $state<HTMLInputElement>();
    let keepEditingEl = $state<HTMLButtonElement>();

    const taskDocument = $derived(task?.concept ?? null);
    /** The dialog's title: the board it was opened from, or, outside one, the task's document. */
    const heading = $derived(
        !onBoard ? `Task in ${task?.concept ?? (start.kind === "edit" ? start.document : (madeFrom?.document ?? "today's journal"))}` : concept === null ? "Graph Kanban" : `Board: ${concept}`,
    );
    const assets = $derived(editing ? parts.assets : [...new Set(assetReferencesIn(heldText))]);

    /** The open graph's names, which the Concept field offers. */
    const graphNames: NameFilterIndex = {
        allConcepts: () => getActiveGraphIndex()?.allConcepts() ?? [],
        onUpdated: (listener) => getActiveGraphIndex()?.onUpdated(listener) ?? (() => {}),
    };

    function store() {
        return workspaceService("store");
    }

    // ── Reading ───────────────────────────────────────────────────────────

    /** The fields as the document has them, kept to tell which a person has changed. */
    function savedOf(fields: TaskFields): SavedFields {
        return { title: fields.title, status: fields.status, priority: fields.priority, freeTags: [...fields.freeTags], due: fields.due, scheduled: fields.scheduled };
    }

    /** Fill the fields from what the document says. */
    function showFields(fields: TaskFields): void {
        title = fields.title;
        status = fields.status;
        priority = fields.priority;
        freeTags = [...fields.freeTags];
        dates = { due: fields.due, scheduled: fields.scheduled };
        saved = savedOf(fields);
        parts = fields;
    }

    /** Where the task is now: the line the description editor follows, else where it was read. */
    function currentTarget(): { document: string; line: number; text: string } | null {
        if (!task) return start.kind === "edit" ? { document: start.document, line: start.line, text: start.text } : null;
        const shown = descriptionEditor?.shownLine();
        return { document: task.concept, line: shown?.line ?? task.line, text: bulletLabel(shown?.text ?? task.expected) };
    }

    /** Read the task afresh, fields and all: on opening, and on Reload after a refused write. */
    async function load(): Promise<void> {
        const target = currentTarget();
        const at = store();
        if (!target || !at) return;
        loading = true;
        const read = await readEditedTask(at, target);
        loading = false;
        if (!read.ok) {
            loadError = taskLoadError(read.reason, target.document, { onBoard, draft: taskEditorClient().isDraft(target.document) });
            return;
        }
        loadError = null;
        task = read.task;
        saveState = "idle";
        showFields(read.fields);
    }

    /**
     * Read the parts the editors show (description, comments, additional context, assets) again, after the text changed:
     * an edit in the description, a comment, an asset, or another member's change. The fields are
     * left as they are; a task line that reads otherwise now than it was read is said at once.
     */
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleRefresh(): void {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void refreshParts(), 150);
    }

    async function refreshParts(): Promise<void> {
        const target = currentTarget();
        const at = store();
        if (!editing || !task || !target || !at) return;
        const read = await readEditedTask(at, target);
        if (!read.ok) return;
        // A part goes when its last line does: the description and the comments are hidden, and the
        // additional context taken away. The keyboard, when it was in that part's editor, moves to
        // the button that starts the part again (the comment field above, for the additional
        // context), never to the page behind the dialog.
        const had = (holder: HTMLElement | undefined) => holder?.contains(document.activeElement) ?? false;
        const focused = { description: had(descriptionHolderEl), comments: had(commentsHolderEl), context: had(additionalContextEl) };
        const before = parts;
        parts = read.fields;
        if (before.hasComments && !parts.hasComments) commentsToTidy = true;
        if (read.task.expected !== task.expected && saveState !== "saving") saveState = "stale";
        const landing =
            focused.description && !parts.hasDescription
                ? () => addDescriptionEl
                : focused.comments && !parts.hasComments
                  ? () => addCommentEl
                  : focused.context && !parts.hasAdditionalContext
                    ? () => commentInputEl ?? addCommentEl
                    : null;
        if (landing) {
            await tick();
            landing()?.focus();
        }
    }

    // ── Saving a field ────────────────────────────────────────────────────

    /** One write at a time, each starting from the task as the last one left it. */
    let queue: Promise<unknown> = Promise.resolve();
    function serially<T>(write: () => Promise<T>): Promise<T> {
        const next = queue.then(write, write);
        queue = next.catch(() => {});
        return next;
    }

    /** Rewrite the task line, or say why not. True when it was written. */
    function save(rewrite: (line: string) => string | null): Promise<boolean> {
        return serially(async () => {
            const at = store();
            if (!task || !at) return false;
            if (saveState === "stale") return false;
            saveState = "saving";
            const slow = setTimeout(() => (savingShown = true), 200);
            try {
                const outcome = await saveTaskLine(at, task, rewrite);
                if (!outcome.ok) {
                    saveState = outcome.reason;
                    return false;
                }
                task = outcome.task;
                saveState = "saved";
                const read = await readEditedTask(at, { document: task.concept, line: task.line, text: bulletLabel(task.expected) });
                if (read.ok) {
                    saved = savedOf(read.fields);
                    freeTags = [...read.fields.freeTags];
                    parts = read.fields;
                }
                return true;
            } catch {
                saveState = "failed";
                return false;
            } finally {
                clearTimeout(slow);
                savingShown = false;
            }
        });
    }

    /**
     * Save the title when it has changed: on leaving the field, Enter, or closing. True when it is saved.
     *
     * A tag typed in the title is the task's tag (`taskLineWithTitle`), so once the title is written
     * the fields show the task as it now reads: the title without the tag, and the tag as a pill, a
     * priority, a lane or a date. Left holding what was typed, the field no longer matched the saved
     * title, and the next save wrote the tag again. A field the person changed while the write was
     * on its way keeps what they chose.
     */
    async function commitTitle(): Promise<boolean> {
        if (!editing || title.trim() === saved.title) return true;
        if (titleWords(title) === "") {
            titleError = "A task needs a title. Type one, or Delete task to remove it.";
            return false;
        }
        titleError = null;
        const typed = title;
        const before = saved;
        const written = await save((line) => taskLineWithTitle(line, typed));
        if (!written) return false;
        if (title === typed) title = saved.title;
        if (status === before.status) status = saved.status;
        if (priority === before.priority) priority = saved.priority;
        if (dates.due === before.due && dates.scheduled === before.scheduled) dates = { due: saved.due, scheduled: saved.scheduled };
        return true;
    }

    function onStatusChange(): void {
        if (editing && status !== saved.status) void save((line) => taskLineWith(line, { status }));
    }

    function onPriorityChange(next: TaskPriority | null): void {
        priority = next;
        if (editing && next !== saved.priority) void save((line) => taskLineWith(line, { priority: next }));
    }

    /**
     * A date field changed, or was cleared: written as its dated task tag in the run's own order, or
     * taken out. A date only partly typed reads as none until it is whole, so nothing is written for it.
     */
    function onDateChange(field: DateField, value: string | null): void {
        dates[field] = value;
        if (editing && value !== saved[field]) void save((line) => taskLineWith(line, field === "due" ? { due: value } : { scheduled: value }));
    }

    /**
     * A date field's button was pressed: the Client's Date Picker opens beside it on the date it
     * shows, and the day picked is written as `onDateChange` writes any. Pressed again while its
     * calendar is open, the button closes it (the Client closes a calendar asked for again by its
     * anchor), and the date stays as it was.
     */
    async function openDatePicker(field: DateField, label: string, anchor: HTMLElement): Promise<void> {
        const opened = ++pickCount;
        pickingDate = field;
        const picked = await pickTaskDate(anchor, label, dates[field]);
        if (opened === pickCount) pickingDate = null;
        if (picked !== undefined) onDateChange(field, picked);
    }

    /** Take a tag the list offers: it is added as typed tags are. */
    function takeTag(tag: string): void {
        tagInput = tag;
        tagSelected = -1;
        void addTag();
    }

    /** The keys of the tag field: the arrows walk the list, Enter takes a tag, Escape closes the list. */
    function onTagKeydown(event: KeyboardEvent): void {
        const open = tagOffers.length > 0;
        if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            // -1 is the field itself: past either end of the list the selection comes back to it.
            const last = tagOffers.length - 1;
            if (event.key === "ArrowDown") tagSelected = tagSelected >= last ? -1 : tagSelected + 1;
            else tagSelected = tagSelected <= -1 ? last : tagSelected - 1;
            return;
        }
        if (open && event.key === "Escape") {
            // The list's own Escape: the dialog under it stays open.
            event.preventDefault();
            event.stopPropagation();
            tagListOpen = false;
            tagSelected = -1;
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            if (open && tagSelected >= 0) takeTag(tagOffers[tagSelected]);
            else void addTag();
        }
    }

    async function addTag(): Promise<void> {
        const tag = readFreeTag(tagInput);
        tagError = freeTagProblem(tag, freeTags);
        if (tagError) return;
        if (!editing) {
            freeTags = [...freeTags, tag];
            tagInput = "";
            return;
        }
        if (await save((line) => taskLineWithFreeTag(line, tag, true))) tagInput = "";
    }

    function removeTag(tag: string): void {
        if (!editing) {
            freeTags = freeTags.filter((written) => written !== tag);
            return;
        }
        void save((line) => taskLineWithFreeTag(line, tag, false));
    }

    // ── Description, assets and comments ──────────────────────────────────

    /**
     * Draw a part's editor into its holder, through the Client's embedded editors, and keep its
     * handle while it is drawn. What it is drawn with is read once: a part's editor is drawn again
     * only when the task's document changes (its `{#key}`), never as the task line is saved.
     */
    function partEditor(options: () => EmbeddedEditorOptions, keep?: (editor: MountedEmbeddedEditor | null) => void) {
        return (holder: HTMLElement) => {
            const editor = taskEditorClient().editors.mount(holder, untrack(options));
            keep?.(editor);
            return () => {
                keep?.(null);
                editor.destroy();
            };
        };
    }

    /** What every part's editor is drawn with: the board's panel, and a keystroke reads the parts again. */
    const partOptions = () => ({ panelId, visibility, onInput: scheduleRefresh });

    /** A part of the task being edited, in the document itself. */
    const taskPart = (part: "description" | "comments" | "additionalContext", label: string, minRem: number, testId: string): EmbeddedEditorOptions => ({
        ...partOptions(),
        source: { kind: "task", document: task!.concept, line: task!.line, part },
        label,
        heightKey: part,
        minRem,
        testId,
        onOpenDocument: () => void openInDocument(),
    });

    const drawDescription = partEditor(
        () =>
            editing
                ? { ...taskPart("description", "Description", 14, "task-editor-description"), hidden: !parts.hasDescription }
                : {
                      ...partOptions(),
                      source: { kind: "draft", text: startedWith.description },
                      label: "Description",
                      heightKey: "description",
                      minRem: 14,
                      testId: "task-editor-description",
                      onDraftChange: (text) => (heldText = text),
                  },
        (editor) => (descriptionEditor = editor),
    );
    const drawComments = partEditor(
        () => ({ ...taskPart("comments", "Comments", 10, "task-editor-comments"), hidden: !parts.hasComments }),
        (editor) => (commentsEditor = editor),
    );
    const drawAdditionalContext = partEditor(() => taskPart("additionalContext", "Additional context", 10, "task-editor-additional-context"));

    // Hidden, not taken away, while a part has no lines, so adding one shows it at once.
    $effect(() => descriptionEditor?.set({ hidden: editing && !parts.hasDescription }));
    $effect(() => commentsEditor?.set({ hidden: !parts.hasComments }));

    /** Start the description with an empty bullet, and put the caret in it. */
    async function addDescription(): Promise<void> {
        const at = store();
        if (!task || !at) return;
        const outcome = await serially(() => addDescriptionLine(at, task!));
        if (!outcome.ok) {
            saveState = outcome.reason;
            return;
        }
        // Shown at once, so it can take the keyboard: a hidden editor cannot. Read again after, since
        // on a synced graph the document tells no one of the dialog's own writes.
        parts = { ...parts, hasDescription: true };
        await tick();
        descriptionEditor?.focus();
        scheduleRefresh();
    }

    /**
     * Add an asset as a bullet of its own at the end of the description, through the Client's upload
     * dialog: an empty bullet is started for it (on a task, by the editor's own write, which refuses a
     * task changed elsewhere), and taken out again when the dialog closes with nothing uploaded.
     */
    async function addAsset(): Promise<void> {
        if (editing) {
            const at = store();
            if (!task || !at) return;
            const outcome = await serially(() => addDescriptionLine(at, task!));
            if (!outcome.ok) {
                saveState = outcome.reason;
                return;
            }
            // The description shows the bullet the file goes on, as after Add a description, and the
            // parts are read again: on a synced graph the document tells no one of the dialog's own
            // write, and the file the upload dialog writes reaches the dialog through the editor.
            parts = { ...parts, hasDescription: true };
            scheduleRefresh();
            await tick();
        }
        await descriptionEditor?.addFile();
    }

    /**
     * Add a comment: start the Comments bullet with an empty comment under it and put the caret in
     * it, in the comments' own editor, as Add a description does for the description. Left empty, it
     * is taken out when the editor closes.
     */
    async function addFirstComment(): Promise<void> {
        const at = store();
        if (!task || !at) return;
        const outcome = await serially(() => startComments(at, task!));
        if (!outcome.ok) {
            saveState = outcome.reason;
            return;
        }
        commentsToTidy = true;
        parts = { ...parts, hasComments: true };
        await tick();
        // The button pressed has gone, so the keyboard must land in the dialog: in the comments'
        // editor once it has the new line (a task created a moment ago may still be loading it),
        // or else in the comment field beside it, never on the page behind.
        let placed = commentsEditor?.focus() ?? false;
        for (let frame = 0; !placed && frame < 30; frame++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            placed = commentsEditor?.focus() ?? false;
        }
        if (!placed) commentInputEl?.focus();
        scheduleRefresh();
    }

    /**
     * Before the editor closes: a Comments block started or emptied here, holding no comment with
     * words, goes, so the task reads as it did before it had comments. Not while lines follow it as
     * additional context: without the Comments line they would read as description.
     */
    async function dropEmptyComments(): Promise<void> {
        const at = store();
        if (!commentsToTidy || !task || !at || parts.hasAdditionalContext) return;
        commentsToTidy = false;
        await serially(() => removeEmptyComments(at, task!));
    }

    async function submitComment(): Promise<void> {
        const text = commentInput.trim();
        const at = store();
        if (text === "") {
            commentError = "Type a comment first.";
            return;
        }
        if (!task || !at) return;
        commentError = null;
        const outcome = await serially(() => addComment(at, task!, text));
        if (!outcome.ok) {
            commentError =
                outcome.reason === "missing"
                    ? "The task's document was renamed or deleted, so the comment was not added."
                    : "This task was changed elsewhere, so the comment was not added. Reload the task, then add it again.";
            if (outcome.reason === "stale") saveState = "stale";
            return;
        }
        commentInput = "";
        scheduleRefresh();
    }

    // ── Creating, archiving, deleting, closing ────────────────────────────

    /**
     * Write a new task's lines where it goes: in place of the Block it was made from, or into today's
     * journal under the concept chosen. A Block changed while the form was open is left as it is, and
     * the task goes to today's journal under the Block's document instead, which the notice says.
     */
    async function writeNewTask(at: DocumentStore, lines: string[]): Promise<CreatedTask> {
        const day = todayISO();
        if (madeFrom) {
            const written = await writeInPlaceOrJournal(at, madeFrom, lines, { day, concept: madeFrom.document, sameConcept: sameConcept(madeFrom.document) });
            if (written.where === "journal") taskEditorHost().notify(LINE_CHANGED);
            else if (taskEditorHost().isProtected(madeFrom.document)) taskEditorHost().notify(PROTECTED_TASK);
            return { ...written, text: lines[0], concept: written.where === "journal" ? madeFrom.document : null };
        }
        const added = await addToJournal(at, { day, concept: chosenConcept, sameConcept: chosenConcept === null ? () => false : sameConcept(chosenConcept), lines });
        return { where: "journal", document: added.document, line: added.line, text: lines[0], concept: chosenConcept };
    }

    /**
     * Write the new task into today's journal entry, then close the editor: the task is done with,
     * and the board behind shows its card. A task that could not be written keeps the editor open
     * with everything typed and says why. True when the task was created.
     */
    async function create(): Promise<boolean> {
        if (editing || creating) return false;
        // A title that is only tags says nothing: the task would have no words.
        if (titleWords(title) === "") {
            titleError = "Give the task a title.";
            titleEl?.focus();
            return false;
        }
        const at = store();
        if (!at) return false;
        titleError = null;
        createError = null;
        creating = true;
        try {
            const lines = newTaskLines({ status, priority, title, freeTags, due: dates.due, scheduled: dates.scheduled }, heldText);
            // Today is read now, not when the board opened: a board is left open for days.
            // Written first: `oncreated?.(…)` would skip its argument, the write, when nobody listens.
            const created = await writeNewTask(at, lines);
            oncreated?.(created);
        } catch (error) {
            // Everything typed stays in the form for another try.
            createError = `The task was not created: ${error instanceof Error ? error.message : "the journal entry could not be written"}. Try again.`;
            return false;
        } finally {
            creating = false;
        }
        onclose();
        return true;
    }

    async function archive(): Promise<void> {
        const at = store();
        if (!task || !at) return;
        const read = task;
        const outcome = await serially(() => rewriteTaskLine(at, read, (line) => taskLineWith(line, { status: "archived" })));
        if (!outcome.ok) {
            saveState = outcome.reason;
            return;
        }
        onarchived({ document: read.concept, label: saved.title, status: saved.status, priority: saved.priority, outcome });
        onclose();
    }

    async function remove(): Promise<void> {
        const at = store();
        if (!task || !at) return;
        const read = task;
        const outcome = await serially(() => deleteTask(at, read));
        if (!outcome.ok) {
            saveState = outcome.reason;
            return;
        }
        ondeleted(outcome.removed, saved.title);
        onclose();
    }

    function copyReference(): void {
        if (!task) return;
        void workspaceService("commands")?.execute(TASK_COPY_REFERENCE, { document: task.concept, line: task.line, label: bulletLabel(task.expected) });
    }

    /**
     * Open in document: the task's document at the line the description editor follows, so the task
     * is read among the lines around it. Opened as a link click opens it (`openConceptAtLine`): its tab
     * is brought to the front in whichever Pane holds it, else a tab opens in the board's Pane, or the
     * Pane in front outside a board; never a Pane of its own. The Flashcard Editor's Open in document
     * goes the same way. It leaves as Done does, saving the title or staying to say it could not: a tab
     * opened behind the dialog could not be seen. The tab opens after the dialog has gone, because the
     * dialog hands the keyboard back as it goes, and the tab's editor is to end up with it.
     */
    async function openInDocument(): Promise<void> {
        const target = currentTarget();
        if (!task || !target || !(await requestClose())) return;
        await tick();
        openConceptAtLine(target.document, target.line, panelId);
    }

    /**
     * Close, saving what there is: a new task with a title is created first, so Escape, the close
     * button or a click outside never loses it. A new task that cannot be saved (no title) asks
     * before it goes, and so does Cancel, which is the way to leave one on purpose. An existing
     * task stays when its title could not be saved. True when it closed.
     */
    async function requestClose(via: "close" | "cancel" = "close"): Promise<boolean> {
        if (!editing) {
            if (discardAsked) {
                discardAsked = false;
                return false;
            }
            if (isUntouched({ title, status, priority, freeTags, due: dates.due, scheduled: dates.scheduled }, startedWith, heldText)) {
                onclose();
                return true;
            }
            // Created: what was typed is in the journal, and the editor has closed. Not created: the
            // form says why, and stays.
            if (via === "close" && titleWords(title) !== "") return create();
            discardAsked = true;
            await tick();
            keepEditingEl?.focus();
            return false;
        }
        if ((await commitTitle()) || titleUnsaved) {
            await dropEmptyComments();
            onclose();
            return true;
        }
        // The title could not be saved. Closing now would lose it, so the first close says so, and
        // a second close lets it go.
        titleUnsaved = true;
        titleError ??= "Your title was not saved. Close again to leave without it.";
        return false;
    }

    /** Ctrl/Cmd+Enter anywhere in a new task's form creates it, the description's editor included. */
    function onKeydownCapture(event: KeyboardEvent): void {
        if (editing || event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        event.stopPropagation();
        void create();
    }

    // Every change to the document may change the parts shown: another member's, an agent's, or an
    // edit in the description, the comments or the additional context.
    $effect(() => {
        const concept = taskDocument;
        if (!editing || concept === null) return;
        try {
            return store()?.open(concept).subscribe(scheduleRefresh);
        } catch {
            return undefined;
        }
    });

    onMount(() => {
        // The graph's tags, for the tag field to offer. A list the index cannot give is no list.
        void getActiveGraphIndex()
            ?.freeTags()
            .then((tags) => (graphTags = tags))
            .catch(() => {});
        // The title takes the keyboard once the task is read: it is disabled until then.
        if (start.kind === "edit") void load().then(() => tick().then(() => titleEl?.focus()));
    });

    /**
     * Open the Client's dialog around the body and the foot, drawn in `holder` below, and close it
     * with the editor. An attachment on the holder runs once both are drawn in it, and before the
     * dialog is asked for, the new task's title is there to take the keyboard.
     */
    function openFrame(holder: HTMLElement) {
        const body = holder.querySelector<HTMLElement>(":scope > [data-task-editor-body]")!;
        const footer = holder.querySelector<HTMLElement>(":scope > [data-task-editor-foot]")!;
        const opened = untrack(() =>
            taskEditorClient().frame({
                title: heading,
                body,
                footer,
                testId: "task-editor",
                busy: creating,
                busyReason: "Creating the task…",
                onClose: () => void requestClose(),
                onSubmit: editing ? undefined : () => void create(),
            }),
        );
        frame = opened;
        return () => {
            frame = null;
            opened.destroy();
        };
    }

    $effect(() => frame?.set({ title: heading, busy: creating }));

    onDestroy(() => clearTimeout(refreshTimer));

    const saveLine = $derived(
        saveState === "saving"
            ? savingShown
                ? "Saving…"
                : ""
            : saveState === "saved"
              ? "Saved"
              : saveState === "failed"
                ? "That change could not be saved. Try again."
                : "",
    );
    const laneLabel = (value: TaskStatus) => TASK_STATUS_CHOICES.find((choice) => choice.status === value)?.label ?? value;
</script>

{#snippet actionIcon(name: string)}
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
    <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">{@html iconSvg(name)}</span>
{/snippet}

<!-- The holder the body and the foot are drawn in, never shown: the Client's dialog frame takes both
     out of it as it opens (`openFrame`). -->
<div hidden {@attach openFrame}>
    <div class="flex flex-col gap-4" onkeydowncapture={onKeydownCapture} data-mode={editing ? "edit" : "new"} data-testid="task-editor-body" data-task-editor-body>
        {#if loadError}
            <p role="alert" class="m-0 rounded-lg bg-(--gk-danger-surface) px-3 py-2 text-sm text-(--gk-text-danger)" data-testid="task-editor-load-error">
                {loadError}
            </p>
        {:else}
            <div class="flex flex-wrap items-end gap-2">
                <div class="flex min-w-40 flex-col gap-1">
                    <label for="{uid}-status" class="gk-label">Status</label>
                    <select id="{uid}-status" class="gk-select" bind:value={status} onchange={onStatusChange} disabled={loading} data-testid="task-editor-status">
                        {#each TASK_STATUS_CHOICES as choice (choice.status)}
                            <option value={choice.status}>{choice.label}</option>
                        {/each}
                    </select>
                </div>
                <span class="flex-1"></span>
                {#if editing}
                    <!-- Each action's icon is the one its row carries in the task's menus; the
                         labels stay, and the row wraps on a narrow screen rather than dropping them. -->
                    <button type="button" class="gk-button" onclick={copyReference} disabled={!task} data-testid="task-editor-copy-reference">
                        {@render actionIcon("task-reference")}
                        Copy agent instruction
                    </button>
                    <button type="button" class="gk-button" onclick={() => void archive()} disabled={!task} data-testid="task-editor-archive">
                        {@render actionIcon("archive")}
                        Archive
                    </button>
                    <button type="button" class="gk-button gk-button--danger" onclick={() => void remove()} disabled={!task} data-testid="task-editor-delete">
                        {@render actionIcon("trash")}
                        Delete task
                    </button>
                {/if}
            </div>

            {#if editing}
                <!-- A link under the actions, since it goes somewhere rather than changing the task. A
                     button, because it saves and closes first, and a new task has no document to go to.
                     `-my-2` keeps the row's 32px hit area without widening the gaps around its text. -->
                <div class="-my-2 flex justify-end">
                    <button
                        type="button"
                        class="gk-link inline-flex min-h-8 items-center rounded focus-visible:outline-2 focus-visible:outline-(--gk-accent)"
                        onclick={() => void openInDocument()}
                        disabled={!task}
                        data-testid="task-editor-open-in-document"
                    >
                        Open in document
                    </button>
                </div>
            {/if}

            {#if saveState === "stale" || saveState === "missing"}
                <div role="alert" class="flex items-center gap-3 rounded-lg bg-(--gk-warning-surface) px-3 py-2 text-sm text-(--gk-text-warning)" data-testid="task-editor-stale">
                    <span class="min-w-0 flex-1">
                        {#if saveState === "missing"}
                            The task's document was renamed or deleted, so nothing more can be saved here.
                        {:else}
                            Changed elsewhere: this task's line was edited since it was opened, so your change was not saved. Reload to see it as it is now.
                        {/if}
                    </span>
                    {#if saveState === "stale"}
                        <button type="button" class="gk-button gk-button--small shrink-0" onclick={() => void load()} data-testid="task-editor-reload">
                            Reload
                        </button>
                    {/if}
                </div>
            {/if}

            <div class="flex flex-col gap-1">
                <label for="{uid}-title" class="gk-label">Title</label>
                <input
                    id="{uid}-title"
                    bind:this={titleEl}
                    bind:value={title}
                    class="gk-input"
                    type="text"
                    autocomplete="off"
                    data-autofocus
                    disabled={loading}
                    aria-invalid={titleError !== null}
                    aria-describedby={titleError ? `${uid}-title-error` : undefined}
                    oninput={() => {
                        if (titleError && titleWords(title) !== "") titleError = null;
                    }}
                    onblur={() => void commitTitle()}
                    onkeydown={(event) => {
                        // Editing: Enter saves the title and leaves the dialog open.
                        if (editing && event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                            event.preventDefault();
                            void commitTitle();
                        }
                    }}
                    data-testid="task-editor-title"
                />
                {#if titleError}
                    <p id="{uid}-title-error" class="gk-error m-0" data-testid="task-editor-title-error">{titleError}</p>
                {/if}
            </div>

            {#if !editing && !madeFrom}
                <!-- Where in today's journal the task goes: under the Block linking this concept. A
                     task made from a line has its place already, and takes its concept from it. -->
                <div class="flex flex-col gap-1" data-testid="task-editor-concept">
                    <label for="{uid}-concept" class="gk-label">Concept</label>
                    <div class="relative">
                        <NameFilterBox
                            id="{uid}-concept"
                            describedby="{uid}-concept-hint"
                            value={chosenConcept}
                            onchoose={(name) => (chosenConcept = name)}
                            label="Concept"
                            clearLabel="Clear the concept"
                            placeholder="No concept"
                            phone={prefersMobileLayout()}
                            index={graphNames}
                            allowNew
                        />
                    </div>
                    <p id="{uid}-concept-hint" class="gk-hint m-0" data-testid="task-editor-concept-hint">
                        {leavesBoard ? "This task won't show on this board." : "The task goes in today's journal, under a block linking this concept."}
                    </p>
                </div>
            {/if}

            <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
                <legend class="gk-label mb-1">Priority</legend>
                <div class="flex flex-wrap gap-2" data-testid="task-editor-priority">
                    {#each PRIORITY_CHOICES as choice (choice.label)}
                        {@const chosen = priority === choice.priority}
                        <!-- The chosen chip is outlined in the text colour, not filled: a fill in the
                             priority's pastel read as one more chip colour. Every chip keeps its dot, so
                             the colour still says which priority it is. The outline is the 1px border
                             every chip has plus a 1px inset ring, so choosing a chip moves nothing. -->
                        <label
                            class={[
                                "inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm font-medium has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--gk-accent)",
                                chosen
                                    ? "border-(--gk-text-strong) text-(--gk-text-strong) shadow-[inset_0_0_0_1px_var(--gk-text-strong)]"
                                    : "border-(--gk-control-border) text-(--gk-text-default) hover:bg-(--gk-control-hover)",
                            ]}
                            data-testid="task-editor-priority-chip"
                            data-priority={choice.priority ?? "none"}
                            data-chosen={chosen || undefined}
                        >
                            <input
                                type="radio"
                                class="sr-only"
                                name="{uid}-priority"
                                checked={chosen}
                                disabled={loading}
                                onchange={() => onPriorityChange(choice.priority)}
                            />
                            <!-- None's dot is an empty ring, so its label lines up with the others'. -->
                            <span
                                class="size-3 shrink-0 rounded-full border border-(--gk-border-strong)"
                                style:background-color={choice.colour ?? undefined}
                                aria-hidden="true"
                                data-testid="task-editor-priority-dot"
                            ></span>
                            {choice.label}
                        </label>
                    {/each}
                </div>
            </fieldset>

            <!-- Due and Scheduled: each shows its date and opens the Client's Date Picker, the
                 calendar the document editor shows, with a Clear that takes its tag out of the
                 task line. -->
            <div class="flex flex-wrap gap-x-4 gap-y-3" data-testid="task-editor-dates">
                {#each DATE_FIELDS as entry (entry.field)}
                    {@const value = dates[entry.field]}
                    <div class="flex min-w-56 flex-1 flex-col gap-1">
                        <label id="{uid}-{entry.field}-label" for="{uid}-{entry.field}" class="gk-label">{entry.label}</label>
                        <div class="flex gap-2">
                            <!-- Named by its label and the date it shows: "Due 2026-11-09", "Due No date". -->
                            <button
                                id="{uid}-{entry.field}"
                                type="button"
                                class="gk-input flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                                aria-haspopup="dialog"
                                aria-expanded={pickingDate === entry.field}
                                aria-labelledby="{uid}-{entry.field}-label {uid}-{entry.field}-value"
                                aria-describedby="{uid}-{entry.field}-hint"
                                disabled={loading}
                                onclick={(event) => openDatePicker(entry.field, entry.label, event.currentTarget)}
                                data-testid="task-editor-{entry.field}"
                                data-value={value ?? ""}
                            >
                                <span id="{uid}-{entry.field}-value" class={value === null ? "text-(--gk-text-muted)" : undefined}>{value ?? "No date"}</span>
                                {@render actionIcon("calendar")}
                            </button>
                            <!-- Disabled while there is no date to clear: the empty field beside it says why. -->
                            <button
                                type="button"
                                class="gk-button"
                                disabled={loading || value === null}
                                aria-label="Clear the {entry.label.toLowerCase()} date"
                                onclick={() => onDateChange(entry.field, null)}
                                data-testid="task-editor-{entry.field}-clear"
                            >
                                Clear
                            </button>
                        </div>
                        <p id="{uid}-{entry.field}-hint" class="gk-hint m-0">Written as {entry.tag}YYYY-MM-DD.</p>
                    </div>
                {/each}
            </div>

            <div class="flex flex-col gap-1">
                <label for="{uid}-tag" class="gk-label">Tags</label>
                {#if freeTags.length > 0}
                    <!-- `my-1`: the pills sit as far below the label as the Priority chips do below
                         theirs, and as far above the field. -->
                    <ul class="mx-0 my-1 flex list-none flex-wrap gap-2 p-0" data-testid="task-editor-tags">
                        {#each freeTags as tag (tag)}
                            <li class="inline-flex items-center gap-1 rounded-full bg-(--gk-surface-2) py-0.5 pr-1 pl-3 text-sm text-(--gk-text-default)" data-testid="task-editor-tag">
                                <span>{tag}</span>
                                <button
                                    type="button"
                                    class="gk-icon-button size-7 rounded-full"
                                    aria-label="Remove the tag {tag}"
                                    onclick={() => removeTag(tag)}
                                    data-testid="task-editor-tag-remove"
                                >
                                    <svg viewBox="0 0 16 16" class="size-3.5" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round" /></svg>
                                </button>
                            </li>
                        {/each}
                    </ul>
                {/if}
                <div class="relative flex gap-2">
                    <!-- A tag is written in lower case, so the field writes what is typed that way,
                         and a phone's keyboard neither capitalises nor corrects it. -->
                    <input
                        id="{uid}-tag"
                        value={tagInput}
                        class="gk-input min-w-0 flex-1"
                        type="text"
                        autocomplete="off"
                        autocapitalize="none"
                        autocorrect="off"
                        spellcheck="false"
                        placeholder="Add another tag…"
                        disabled={loading}
                        role="combobox"
                        aria-expanded={tagOffers.length > 0}
                        aria-controls="{uid}-tag-list"
                        aria-activedescendant={tagSelected >= 0 ? `${uid}-tag-option-${tagSelected}` : undefined}
                        aria-invalid={tagError !== null}
                        aria-describedby={tagError ? `${uid}-tag-error` : `${uid}-tag-hint`}
                        onfocus={() => (tagListOpen = true)}
                        onblur={() => setTimeout(() => (tagListOpen = false), 150)}
                        oninput={(event) => {
                            const typed = event.currentTarget.value.toLowerCase();
                            if (typed !== event.currentTarget.value) {
                                const at = event.currentTarget.selectionStart;
                                event.currentTarget.value = typed;
                                event.currentTarget.setSelectionRange(at, at);
                            }
                            tagInput = typed;
                            tagListOpen = true;
                            tagSelected = -1;
                            if (tagError) tagError = freeTagProblem(readFreeTag(tagInput), freeTags);
                        }}
                        onkeydown={onTagKeydown}
                        data-testid="task-editor-tag-input"
                    />
                    {#if tagOffers.length > 0}
                        <ul
                            id="{uid}-tag-list"
                            role="listbox"
                            aria-label="Tags in this graph"
                            class="absolute top-full left-0 z-(--z-menu) m-0 mt-1 max-h-60 w-full list-none overflow-y-auto rounded-md border border-(--gk-border-soft) bg-(--gk-surface-1) p-0 shadow-lg"
                            data-testid="task-editor-tag-suggestions"
                        >
                            {#each tagOffers as tag, i (tag)}
                                <li>
                                    <!-- A press keeps the field's focus, so the list does not close before the click lands. -->
                                    <button
                                        type="button"
                                        id="{uid}-tag-option-{i}"
                                        role="option"
                                        tabindex={-1}
                                        aria-selected={i === tagSelected}
                                        onpointerdown={(event) => event.preventDefault()}
                                        onclick={() => takeTag(tag)}
                                        onmousemove={() => (tagSelected = i)}
                                        class={["block w-full px-2 py-1.5 text-left text-sm text-(--gk-text-default) pointer-coarse:min-h-11", i === tagSelected && "bg-(--gk-surface-2)"]}
                                        data-testid="task-editor-tag-suggestion"
                                    >
                                        {tag}
                                    </button>
                                </li>
                            {/each}
                        </ul>
                    {/if}
                    <button type="button" class="gk-button" onclick={() => void addTag()} disabled={loading} data-testid="task-editor-tag-add">Add tag</button>
                </div>
                {#if tagError}
                    <p id="{uid}-tag-error" class="gk-error m-0" data-testid="task-editor-tag-error">{tagError}</p>
                {:else}
                    <p id="{uid}-tag-hint" class="gk-hint m-0">Written after the title as #tag. Letters, digits and single hyphens.</p>
                {/if}
            </div>

            <section class="flex flex-col gap-1" aria-labelledby="{uid}-description">
                <h3 id="{uid}-description" class="gk-label m-0">Description</h3>
                <!-- The document's own editor, showing only the description, or a new task's held
                     description. Drawn once the frame is open, into a holder of `display: contents`, so
                     its box is the section's own child. -->
                {#if editing && task}
                    {#key task.concept}
                        <div class="contents" bind:this={descriptionHolderEl} {@attach frame && drawDescription}></div>
                    {/key}
                {:else if !editing}
                    <div class="contents" {@attach frame && drawDescription}></div>
                {/if}
                {#if editing && !parts.hasDescription}
                    <button type="button" bind:this={addDescriptionEl} class="gk-button self-start" onclick={() => void addDescription()} disabled={!task} data-testid="task-editor-add-description">
                        Add a description
                    </button>
                {/if}
            </section>

            <section class="flex flex-col gap-1" aria-labelledby="{uid}-assets">
                <h3 id="{uid}-assets" class="gk-label m-0">Assets</h3>
                {#if assets.length > 0}
                    <!-- Every asset the task shows, in its description, its comments or below them:
                         an image as a picture, any other file as an icon, each with its name. -->
                    <ul class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2 p-0" data-testid="task-editor-assets">
                        {#each assets as ref (ref)}
                            <TaskEditorAsset asset={assetShown(ref)} onview={() => void viewTaskImages(assets, ref)} />
                        {/each}
                    </ul>
                    <p class="gk-hint m-0">Images and files added here go at the end of the description.</p>
                {:else}
                    <p class="gk-hint m-0">No assets. Images and files added here go at the end of the description.</p>
                {/if}
                <button type="button" class="gk-button self-start" onclick={() => void addAsset()} disabled={editing && !task} data-testid="task-editor-add-asset">Add asset</button>
            </section>

            <section class="flex flex-col gap-1" aria-labelledby="{uid}-comments">
                <h3 id="{uid}-comments" class="gk-label m-0">Comments</h3>
                {#if !editing}
                    <p class="gk-hint m-0">Comments can be added once the task is created.</p>
                {:else if task}
                    <!-- The document's own editor, showing only the comments. Hidden, not unmounted,
                         while there are none, so Add a comment shows it at once with the caret in
                         it, as the description's does. -->
                    {#key task.concept}
                        <div class="contents" bind:this={commentsHolderEl} {@attach frame && drawComments}></div>
                    {/key}
                    {#if parts.hasComments}
                        <!-- With the section's `gap-1`, the row sits as far below the comments as one
                             section sits below another (the body's `gap-4`): the comments' resize
                             handle (12px) takes its place above it. -->
                        <div class="flex gap-2" data-testid="task-editor-comment-row">
                            <input
                                bind:this={commentInputEl}
                                bind:value={commentInput}
                                class="gk-input min-w-0 flex-1"
                                type="text"
                                autocomplete="off"
                                placeholder="Add a comment…"
                                aria-label="Add a comment"
                                aria-invalid={commentError !== null}
                                aria-describedby={commentError ? `${uid}-comment-error` : undefined}
                                onkeydown={(event) => {
                                    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                                        event.preventDefault();
                                        void submitComment();
                                    }
                                }}
                                data-testid="task-editor-comment-input"
                            />
                            <button type="button" class="gk-button" onclick={() => void submitComment()} data-testid="task-editor-comment-add">Add comment</button>
                        </div>
                    {:else}
                        <button type="button" bind:this={addCommentEl} class="gk-button self-start" onclick={() => void addFirstComment()} data-testid="task-editor-add-comment">
                            Add a comment
                        </button>
                    {/if}
                    {#if commentError}
                        <p id="{uid}-comment-error" class="gk-error m-0" data-testid="task-editor-comment-error">{commentError}</p>
                    {/if}
                {/if}
            </section>

            <!-- Lines nested under the task below its Comments block. Nothing here writes them
                 (they come from typing in the document, or from an agent), so the part shows only
                 while there are some, and goes, with its editor, when they or the Comments block
                 are taken out. -->
            {#if editing && task && parts.hasAdditionalContext}
                <section bind:this={additionalContextEl} class="flex flex-col gap-1" aria-labelledby="{uid}-additional-context">
                    <h3 id="{uid}-additional-context" class="gk-label m-0">Additional context</h3>
                    {#key task.concept}
                        <div class="contents" {@attach frame && drawAdditionalContext}></div>
                    {/key}
                </section>
            {/if}

            {#if createError}
                <p role="alert" class="gk-error m-0" data-testid="task-editor-create-error">{createError}</p>
            {/if}
        {/if}
    </div>
    <!-- The foot: its children are the frame's row of buttons, as a dialog's own are. -->
    <div class="contents" data-task-editor-foot>
        {#if discardAsked}
            <div role="alert" class="mr-auto flex flex-wrap items-center gap-2 text-sm text-(--gk-text-default)" data-testid="task-editor-discard">
                <span>{titleWords(title) === "" ? "A task needs a title to be saved. Discard this one?" : "Discard this new task? Nothing of it has been saved."}</span>
                <button type="button" bind:this={keepEditingEl} class="gk-button" onclick={() => (discardAsked = false)} data-testid="task-editor-keep-editing">
                    Keep editing
                </button>
                <button type="button" class="gk-button gk-button--danger" onclick={onclose} data-testid="task-editor-discard-confirm">Discard</button>
            </div>
        {:else if editing}
            <p class="m-0 mr-auto self-center text-sm text-(--gk-text-muted)" role="status" data-testid="task-editor-save-state">{saveLine}</p>
            <button type="button" class="gk-button gk-button--primary" onclick={() => void requestClose()} data-testid="task-editor-done">Done</button>
        {:else}
            <p class="m-0 mr-auto self-center text-sm text-(--gk-text-muted)">
                New task in {laneLabel(status)}, in today's journal{concept === null ? "" : ` under ${concept}`}.
            </p>
            <button type="button" class="gk-button" onclick={() => void requestClose("cancel")} data-testid="task-editor-cancel">Cancel</button>
            <button type="submit" class="gk-button gk-button--primary" data-testid="task-editor-create">Create task</button>
        {/if}
    </div>
</div>
