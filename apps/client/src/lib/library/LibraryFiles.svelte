<script lang="ts">
    /**
     * The [[Library]]'s Files tab: every file the graph holds, as a flat list. There are no folders
     * and no filing. A file is found by its name, its kind, its size, the day it was added and
     * where it is used, and a file that nothing uses is listed like any other (ADR 0225).
     *
     * Each row says how many documents use the file. Choosing a row shows the file beside the list
     * (`LibraryFileDetail.svelte`), with those documents as links. Ticked rows are downloaded or
     * deleted together, and a delete keeps every file something uses (`library-files.ts`).
     *
     * Where files are used comes from the index, so it is not known while a graph is still being
     * read. The list is shown at once and says so, the Not used filter waits, and a delete is
     * refused until the index can answer.
     *
     * The files show as a list or as a grid of thumbnails (`thumbnails.ts`), whichever was chosen
     * last on this device. The list is a table, so a screen reader hears each column's name and
     * which one orders the list. The arrow keys move between rows, or between the pictures of the grid, Space previews the file in the [[Lightbox]], where
     * Previous and Next step through the list as it is shown, Enter opens the file in a tab, and
     * Delete asks about the row in front, or the ticked rows.
     */
    import { conceptView } from "#lib/document/open-concept.js";
    import { onMount, tick as nextDraw } from "svelte";

    import FilterInput from "#lib/components/FilterInput.svelte";
    import { openLightbox } from "#lib/components/lightbox/lightbox.js";
    import { tryGetActiveAssetStore } from "#lib/document/active-asset-store.js";
    import { todayISO } from "#lib/document/calendar/month-grid-core.js";
    import { saveBlob, saveFailureReason } from "#lib/native/save-file.js";
    import { getActiveGraphIndex } from "#lib/document/backlinks/active-index.js";
    import { canCopyImageAsset, canOpenAsset } from "#lib/document/asset-affordances.js";
    import { ASSET_COPY_IMAGE, ASSET_DELETE_FILE, ASSET_DOWNLOAD, ASSET_OPEN, type DeletedFile, assetViewTarget } from "#lib/document/commands/asset-commands.js";
    import { openLibraryUpload } from "#lib/document/view/asset-picker.js";
    import { getActiveLayoutController } from "#lib/layout/index.js";
    import type { ViewVisibility } from "#lib/layout/view-visibility.js";
    import { buildAssetMarkdown, isImageExt, splitNameExt } from "#lib/storage/fs/asset-store.js";
    import type { SavedAsset } from "#lib/storage/fs/asset-store.js";
    import type { FileKind, GraphFile } from "#lib/storage/graph-files.js";
    import { FileListRefused } from "#lib/storage/synced/server-files.js";
    import { FILE_KINDS } from "#lib/storage/graph-files.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { openContextMenu, tryGetActiveCommandRegistry } from "#lib/surface/index.js";
    import { deleteOutcomeSentence, keptDaysOf } from "#lib/sync/version-history/kept-copy.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";
    import { formatBytes } from "@appsoftwareltd/etherpk-shared";

    import LibraryFileDetail from "./LibraryFileDetail.svelte";
    import { closeFileRename, openFileRename } from "./open-file-rename.js";
    import LibraryFileThumbnail from "./LibraryFileThumbnail.svelte";
    import { PREVIEW_EDGE, filePictureBlob } from "./file-picture.js";
    import { libraryPreview } from "./library-preview.js";
    import { FileNotRead, MAX_ZIP_BYTES, zipFiles } from "./library-zip.js";
    import { type FileUsage, usedInLabel } from "./file-usage.js";
    import { PANEL_SHARE, oneOf, panelShareOf, readLibraryChoices, rememberLibraryChoice } from "./library-choices.js";
    import { type LibraryFileAction, onLibraryFileAction } from "./library-file-actions.js";
    import { type LibraryStorage, storageSentences } from "./library-storage.js";
    import { onLibraryFileRequest, takeLibraryFileRequest } from "./library-file-request.js";
    import {
        FILE_KIND_ICONS,
        FILE_KIND_LABELS,
        FILE_SORTS,
        type FileSort,
        fileLabel,
        kindCounts,
        kindOfFile,
        listFiles,
        totalSize,
        unusedCount,
    } from "./library-file-list.js";
    import { type LibraryFiles, deleteQuestion, deletedFilesMessage } from "./library-files.js";

    let { files: service, visibility }: { files: LibraryFiles; visibility?: ViewVisibility } = $props();

    type Listing = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready" };

    let shown = $state.raw<Listing>({ kind: "loading" });
    let slow = $state(false);
    let all = $state.raw<GraphFile[]>([]);
    /** Where each file is used, or null while the index is being built (or has not answered yet). */
    let usage = $state.raw<FileUsage | null>(null);
    /** What the name filter holds, as typed. */
    let typed = $state("");
    /** The name the list is narrowed by: what was typed, once typing has paused (`FILTER_PAUSE_MS`). */
    let filter = $state("");
    let kinds = $state.raw<ReadonlySet<FileKind>>(new Set());
    let unusedOnly = $state(false);
    let sort = $state<FileSort>(
        oneOf(
            readLibraryChoices().fileSort,
            FILE_SORTS.map((entry) => entry.id),
            "newest",
        ),
    );
    /** The ids of the ticked rows. Reassigned, never mutated, so a tick redraws. */
    let selected = $state.raw<ReadonlySet<string>>(new Set());
    /** The file shown beside the list. */
    let current = $state<string | null>(null);
    /** The rename dialog is open. Not drawn from, so it is not state. */
    let renaming = false;
    /** The delete being asked about, and whether it is running. */
    /** A delete is being asked about or done: a second one waits for it. */
    let deleting = $state(false);
    /** What the last action came to, said above the list. */
    let outcome = $state.raw<{ tone: "done" | "error"; text: string; undo?: readonly DeletedFile[] } | null>(null);
    /** Whether this device keeps the file in front whatever its size. Null where that does not apply. */
    let kept = $state<boolean | null>(null);
    let dragOver = $state(false);
    /** Several files are being read into one .zip. */
    let zipping = $state(false);
    /** The tab's own element, whose width decides whether the panel sits beside the list. */
    let root = $state<HTMLElement>();
    /** The table or the grid, whichever shows: where the rows' buttons are found. */
    let listing = $state<HTMLElement>();
    /** The list's scrolling box, taken back to the top when what it shows changes. */
    let scroller = $state<HTMLElement>();
    /** The row that holds the list and the panel: the width the panel's share is of. */
    let split = $state<HTMLElement>();
    /** The share of the tab the file's panel takes beside the list, in percent, remembered on this device. */
    let panelShare = $state(panelShareOf(readLibraryChoices().filePanelShare));
    let layout = $state<"list" | "grid">(oneOf(readLibraryChoices().fileLayout, ["list", "grid"], "list"));
    const thumbnails = workspaceService("thumbnails");
    /** What the graph takes on the Sync Server, said under the files. Null on a folder graph, and until it is read. */
    let storage = $state.raw<LibraryStorage | null>(null);

    const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
    const versions = workspaceService("versions");

    const rows = $derived(listFiles(all, usage, { filter, kinds, unusedOnly, sort }));
    const counts = $derived(kindCounts(all));
    const unused = $derived(unusedCount(all, usage));
    /** The ticked rows the list shows now: what a bulk action acts on, so nothing the filter hides is touched. */
    const chosen = $derived(rows.filter((file) => selected.has(file.id)));
    const everyShownTicked = $derived(rows.length > 0 && chosen.length === rows.length);
    const currentFile = $derived(all.find((file) => file.id === current) ?? null);

    /** The asset tab's target for a file, and what the asset Commands take: its reference. */
    const targetOf = (file: GraphFile) => assetViewTarget(file.id, file.ref);
    const menuOf = (file: GraphFile) => ({ kind: "asset" as const, ref: file.ref, library: { fileId: file.id } });

    let loads = 0;
    /** Read the files again, then where they are used. What is on screen stays until the new answer is in. */
    async function load(): Promise<void> {
        const load = ++loads;
        slow = false;
        const timer = setTimeout(() => (slow = true), 300);
        try {
            const listed = await service.list();
            if (load !== loads) return;
            all = listed;
            shown = { kind: "ready" };
            // A file that has gone is no longer ticked or in front.
            const ids = new Set(listed.map((file) => file.id));
            selected = new Set([...selected].filter((id) => ids.has(id)));
            if (current !== null && !ids.has(current)) current = null;
            showAsked();
            void readStorage();
            const found = await service.usage(listed);
            if (load === loads) usage = found;
        } catch (error) {
            console.warn("[library] could not list the graph's files", error);
            // A list already on screen stays: a refresh that failed is not a graph with no files.
            if (load === loads && shown.kind !== "ready") shown = { kind: "error", message: listFailure(error) };
        } finally {
            clearTimeout(timer);
        }
    }

    /** Read with each listing, so the figure follows an upload and a delete. The files show without it. */
    async function readStorage(): Promise<void> {
        try {
            storage = (await workspaceService("libraryStorage")?.()) ?? null;
        } catch (error) {
            console.warn("[library] the graph's storage could not be read", error);
        }
    }

    /**
     * Put the file something outside asked for in front (`library-file-request.ts`): Search opens
     * the Library on a file no viewer can show. Whatever narrows the list is cleared, so the file
     * is among the rows. Left for the next listing when the files are not in yet.
     */
    function showAsked() {
        if (shown.kind !== "ready") return;
        const ref = takeLibraryFileRequest();
        const file = ref === null ? undefined : all.find((candidate) => candidate.ref === ref);
        if (!file) return;
        clearTimeout(filterTimer);
        typed = "";
        filter = "";
        kinds = new Set();
        unusedOnly = false;
        show(file);
        void nextDraw().then(() => listing?.querySelector<HTMLElement>(`[data-file-row="${CSS.escape(file.id)}"] [data-row-button]`)?.focus());
    }

    /** Why the files could not be listed: the Sync Server answered and refused, or could not be reached. */
    function listFailure(error: unknown): string {
        if (error instanceof FileListRefused) return "The Sync Server could not list the files of this graph. Try again in a moment. If the files still do not show, the server needs attention.";
        if (workspaceService("backend") === "server") return "The files of this graph could not be listed, because the Sync Server could not be reached. Check the connection and try again.";
        return "The files of this graph could not be read from its folder. Check that the folder is still there, and try again.";
    }

    // The index hears of every edit. Where files are used is read again a few seconds after one, at
    // most, and only while the tab is on screen: the desktop keeps a tab mounted behind the others.
    const REFRESH_THROTTLE_MS = 5000;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleRefresh() {
        if (refreshTimer || visibility?.onScreen === false) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = undefined;
            void load();
        }, REFRESH_THROTTLE_MS);
    }

    /**
     * How long typing in the name filter pauses before the list is narrowed. A graph of thousands of
     * files is sorted and drawn again for each narrowing, so it waits for a pause rather than
     * following every key.
     */
    const FILTER_PAUSE_MS = 350;
    let filterTimer: ReturnType<typeof setTimeout> | undefined;
    function typeFilter(text: string) {
        typed = text;
        clearTimeout(filterTimer);
        filterTimer = setTimeout(() => {
            filter = typed;
            toTop();
        }, FILTER_PAUSE_MS);
    }
    function clearFilter() {
        clearTimeout(filterTimer);
        typed = "";
        filter = "";
        toTop();
    }

    /** What the list shows has changed: its first rows are what the change brought, so it starts from them. */
    function toTop() {
        if (scroller) scroller.scrollTop = 0;
    }

    function chooseSort(next: string) {
        sort = oneOf(
            next,
            FILE_SORTS.map((entry) => entry.id),
            "newest",
        );
        rememberLibraryChoice("fileSort", sort);
        toTop();
    }

    /** The panel's share, kept within its bounds and remembered on this device. */
    function sharePanel(share: number) {
        panelShare = panelShareOf(String(share));
        rememberLibraryChoice("filePanelShare", String(panelShare));
    }

    /** A drag on the line between the list and the panel: the panel ends at the tab's right edge, so it takes what lies right of the pointer. */
    function resizePanel(event: PointerEvent) {
        if (event.button !== 0 || !split) return;
        event.preventDefault();
        const handle = event.currentTarget as HTMLElement;
        handle.setPointerCapture(event.pointerId);
        const box = split.getBoundingClientRect();
        const follow = (moved: PointerEvent) => {
            panelShare = panelShareOf(String(((box.right - moved.clientX) / box.width) * 100));
        };
        const end = () => {
            handle.removeEventListener("pointermove", follow);
            sharePanel(panelShare);
        };
        handle.addEventListener("pointermove", follow);
        handle.addEventListener("pointerup", end, { once: true });
        handle.addEventListener("pointercancel", end, { once: true });
    }

    /** The arrow keys move the line, as a drag does: left widens the panel, right narrows it. */
    function resizePanelByKey(event: KeyboardEvent) {
        const step = event.shiftKey ? 10 : 2;
        if (event.key === "ArrowLeft") sharePanel(panelShare + step);
        else if (event.key === "ArrowRight") sharePanel(panelShare - step);
        else if (event.key === "Home") sharePanel(PANEL_SHARE.min);
        else if (event.key === "End") sharePanel(PANEL_SHARE.max);
        else return;
        event.preventDefault();
    }

    /** A column heading orders the list by its column. Added goes newest first, then oldest first. */
    function sortBy(column: "name" | "used" | "size" | "added") {
        chooseSort(column === "name" ? "name" : column === "used" ? "most-used" : column === "size" ? "largest" : sort === "newest" ? "oldest" : "newest");
    }
    const ariaSort = (column: "name" | "used" | "size" | "added") => {
        if (column === "name") return sort === "name" ? "ascending" : "none";
        if (column === "used") return sort === "most-used" ? "descending" : "none";
        if (column === "size") return sort === "largest" ? "descending" : "none";
        return sort === "newest" ? "descending" : sort === "oldest" ? "ascending" : "none";
    };

    function chooseLayout(next: "list" | "grid") {
        layout = next;
        rememberLibraryChoice("fileLayout", next);
    }

    function toggleKind(kind: FileKind) {
        const next = new Set(kinds);
        if (next.has(kind)) next.delete(kind);
        else next.add(kind);
        kinds = next;
        toTop();
    }

    function tick(id: string, on: boolean) {
        const next = new Set(selected);
        if (on) next.add(id);
        else next.delete(id);
        selected = next;
    }

    function tickEveryShown(on: boolean) {
        const next = new Set(selected);
        for (const file of rows) {
            if (on) next.add(file.id);
            else next.delete(file.id);
        }
        selected = next;
    }

    function show(file: GraphFile) {
        if (current === file.id) return;
        current = file.id;
        void refreshKept(file);
    }

    const run = (command: string, file: GraphFile) => void tryGetActiveCommandRegistry()?.execute(command, { kind: "asset", ref: file.ref });

    async function copyLink(file: GraphFile) {
        const { stem, ext } = splitNameExt(fileLabel(file));
        const markdown = buildAssetMarkdown({ ref: file.ref, stem, isImage: isImageExt(ext) });
        try {
            await navigator.clipboard.writeText(markdown);
            outcome = { tone: "done", text: "Copied. Paste the link into a document." };
        } catch {
            outcome = { tone: "error", text: "The link could not be copied, because this browser did not allow it. Allow the clipboard for this site and try again." };
        }
    }

    /**
     * Delete files (ADR 0227). One file asks through the asset Command, the same question its tab and
     * the readers ask, which names the documents that link to it. Several are asked about together,
     * with the ones documents link to left out unless the box is ticked. Both in the one dialog.
     */
    function ask(files: readonly GraphFile[]) {
        // One question at a time: not while a delete is being asked about, nor over the rename dialog.
        if (files.length === 0 || deleting || renaming) return;
        if (files.length === 1) void deleteOne(files[0]);
        else void deleteSeveral(files);
    }

    async function deleteOne(file: GraphFile) {
        deleting = true;
        try {
            await tryGetActiveCommandRegistry()?.execute(ASSET_DELETE_FILE, {
                kind: "asset",
                ref: file.ref,
                name: fileLabel(file),
                onDeleted: (gone: readonly DeletedFile[]) => (outcome = { tone: "done", text: `Deleted ${gone[0]?.name ?? fileLabel(file)}.`, undo: undoable(gone) }),
            });
            await load();
        } finally {
            deleting = false;
        }
    }

    async function deleteSeveral(files: readonly GraphFile[]) {
        const askFileDelete = workspaceService("askFileDelete");
        if (!askFileDelete) return;
        deleting = true;
        try {
            // What a person keeps on a file is read for the question: a failure to read it is not a reason to refuse one.
            const [keptDays, holdings] = await Promise.all([
                keptDaysOf(versions),
                service.holdings(files).catch((error) => {
                    console.warn("[library] what the files hold could not be read", error);
                    return new Map();
                }),
            ]);
            const question = deleteQuestion(files, usage, (many) => deleteOutcomeSentence(keptDays, many), holdings);
            const answer = await askFileDelete(question);
            if (answer.action !== "delete") return;
            const chosenFiles = answer.include ? [...question.deletes, ...question.linked] : question.deletes;
            const result = await service.delete(chosenFiles, { linked: answer.include ? "delete" : "keep" });
            outcome = {
                tone: result.kept.length > 0 ? "error" : "done",
                text: deletedFilesMessage(result),
                undo: undoable(result.deleted.map((file) => ({ assetId: file.id, name: fileLabel(file) }))),
            };
            await load();
        } catch (error) {
            console.warn("[library] a delete failed", error);
            outcome = { tone: "error", text: "The files could not be deleted. Check the connection and try again." };
        } finally {
            deleting = false;
        }
    }

    /** The files an Undo brings back: none on a graph whose deletes cannot be undone. */
    function undoable(files: readonly DeletedFile[]): readonly DeletedFile[] | undefined {
        return versions && files.length > 0 ? files : undefined;
    }

    /** Undo a delete from the Library: each file back from the Sync Server, as the Deleted tab restores one. */
    async function undoDelete(files: readonly DeletedFile[]) {
        const history = workspaceService("versions");
        if (!history) return;
        outcome = null;
        const outcomes = await Promise.all(files.map((file) => history.restoreAsset(file.assetId).catch(() => "gone" as const)));
        const failed = outcomes.filter((restored) => restored === "gone").length;
        if (failed > 0) {
            outcome = {
                tone: "error",
                text: failed === files.length ? "The delete could not be undone. Restore the files from the Deleted tab." : `${failed} of the files could not be restored. Restore them from the Deleted tab.`,
            };
        } else outcome = { tone: "done", text: files.length === 1 ? `Restored ${files[0].name}.` : `Restored ${files.length} files.` };
        await load();
    }

    async function rename(file: GraphFile, name: string) {
        const pdf = workspaceService("pdf");
        if (!pdf) throw new Error("This graph cannot rename files just now");
        const renamed = await pdf.renameAsset(targetOf(file), name, fileLabel(file));
        outcome = { tone: "done", text: `Renamed to ${renamed.name}.` };
        await load();
        // On a folder graph the name is the file's identity, so the file in front has a new one.
        const now = all.find((candidate) => targetOf(candidate) === renamed.target || candidate.id === renamed.target);
        if (now) show(now);
    }

    /** How many documents link to a file, as its panel counts them: each document once, and Quick notes as one more. Null while that is not known. */
    function linksTo(file: GraphFile): number | null {
        if (usage === null) return null;
        return (usage.documents.get(file.id)?.length ?? 0) + ((usage.quickNotes.get(file.id) ?? 0) > 0 ? 1 : 0);
    }

    /**
     * Ask for a file's new name, in the rename dialog (`open-file-rename.ts`). Not while a delete is
     * being asked about: a delete reads what the files hold before its question is on screen, and a
     * rename asked for in that gap would end up under the question, about a file the answer may
     * delete. `from` is where it was asked for, to give the keyboard back to.
     */
    function askRename(file: GraphFile, from: "panel" | "menu") {
        if (deleting || renaming) return;
        renaming = true;
        void openFileRename({ label: fileLabel(file), used: linksTo(file), onrename: (name) => rename(file, name) }).then(() => {
            renaming = false;
            return keyboardAfterRename(from);
        });
    }

    /** `element` when it is on screen, where the keyboard can go, and null otherwise. */
    const onScreen = (element: HTMLElement | null | undefined) => (element && element.getClientRects().length > 0 ? element : null);

    /**
     * Where a rename was asked for, to give the keyboard back: the panel's Rename button, or the
     * file's row. Each stands in for the other where only one is on screen, as on a phone.
     */
    function renameAskedAt(from: "panel" | "menu"): HTMLElement | null {
        const row = onScreen(current === null ? null : listing?.querySelector<HTMLElement>(`[data-file-row="${CSS.escape(current)}"] [data-row-button]`));
        const button = onScreen(root?.querySelector<HTMLElement>("[data-file-rename]"));
        return from === "panel" ? (button ?? row) : (row ?? button);
    }

    /**
     * The rename dialog has closed. The dialog puts the keyboard back on what opened it. Where that
     * is gone (a row's menu, or a row and a panel that a rename drew again under the new name), the
     * keyboard goes to where the rename was asked for.
     */
    async function keyboardAfterRename(from: "panel" | "menu") {
        await nextDraw();
        if (document.activeElement === null || document.activeElement === document.body) renameAskedAt(from)?.focus();
    }

    /** Files were added from the upload dialog: list them, tick them, and say which the graph already held. */
    async function uploaded(saved: readonly SavedAsset[]) {
        await load();
        const ids = new Set(saved.map((asset) => all.find((file) => file.ref === asset.ref || sameFile(file, asset))?.id).filter((id): id is string => id !== undefined));
        if (ids.size > 0) {
            selected = ids;
            // Beside the list, the first of them is put in front. Where the panel would take the
            // list's place, the list stays: the person sees what was added, ticked.
            const first = all.find((file) => ids.has(file.id));
            if (first && roomForPanel()) show(first);
        }
        const held = saved.filter((asset) => asset.reused).map((asset) => all.find((file) => sameFile(file, asset)));
        const names = held.filter((file): file is GraphFile => file !== undefined).map(fileLabel);
        if (names.length === 1) outcome = { tone: "done", text: `Already in the graph as ${names[0]}.` };
        else if (names.length > 1) outcome = { tone: "done", text: `${names.length} of those files were already in the graph.` };
    }

    /** Whether a stored asset is this file: by the name on a folder graph, by the id in the reference on a synced one. */
    function sameFile(file: GraphFile, asset: SavedAsset): boolean {
        return asset.name === file.id || asset.ref.includes(`.${file.id}.`) || asset.ref.endsWith(`/${file.id}`);
    }

    /** Whether the pane is wide enough for the list and the panel side by side: the `@2xl/files` breakpoint, 42rem. */
    function roomForPanel(): boolean {
        if (!root) return false;
        return root.clientWidth >= 42 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    }

    /** Open the upload dialog. With `files`, the ones a person dropped on the tab, it adds them as it opens. */
    function upload(files?: readonly File[]) {
        openLibraryUpload((saved) => void uploaded(saved), files);
    }

    function onDrop(event: DragEvent) {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        dragOver = false;
        // Through the dialog, which reports the upload and says why when a file is refused.
        upload(Array.from(event.dataTransfer.files));
    }

    async function refreshKept(file: GraphFile | null) {
        kept = null;
        const pdf = workspaceService("pdf");
        if (!file || pdf?.backend !== "synced") return;
        const target = targetOf(file);
        const now = await pdf.keptOnDevice(target).catch(() => null);
        if (current === file.id) kept = now;
    }

    async function keep(file: GraphFile, on: boolean) {
        const pdf = workspaceService("pdf");
        if (!pdf) return;
        try {
            await pdf.setKeptOnDevice(targetOf(file), on);
            kept = on;
        } catch (error) {
            kept = !on;
            outcome = { tone: "error", text: `${fileLabel(file)} could not be kept on this device: ${(error as Error).message.replace(/[.\s]+$/, "")}.` };
        }
    }

    function openMenu(event: MouseEvent, file: GraphFile) {
        event.preventDefault();
        show(file);
        if (event.type === "contextmenu") {
            openContextMenu(menuOf(file), event.clientX, event.clientY);
            return;
        }
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(menuOf(file), box.left, box.bottom + 4);
    }

    /** A row of the menu that acts on the file itself (`library-file-actions.ts`). */
    function onMenuAction(action: LibraryFileAction, fileId: string) {
        const file = all.find((candidate) => candidate.id === fileId);
        if (!file) return;
        show(file);
        if (action === "copy-link") void copyLink(file);
        else if (action === "rename") askRename(file, "menu");
        else ask([file]);
    }

    /** How many pictures the grid shows in a row now, read from where the browser put them. */
    function gridColumns(): number {
        const cells = [...(listing?.querySelectorAll<HTMLElement>("[data-file-row]") ?? [])];
        const top = cells[0]?.offsetTop;
        const wrapped = cells.findIndex((cell) => cell.offsetTop !== top);
        return wrapped === -1 ? Math.max(1, cells.length) : wrapped;
    }

    /** How far an arrow key moves: a row in the list, a picture or a row of pictures in the grid. Zero for any other key. */
    function arrowStep(key: string): number {
        if (layout === "list") return key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
        if (key === "ArrowRight") return 1;
        if (key === "ArrowLeft") return -1;
        return key === "ArrowDown" ? gridColumns() : key === "ArrowUp" ? -gridColumns() : 0;
    }

    /** The keys of a row, on its own button, where the keyboard is: the arrows move, Enter opens, Delete asks. */
    function onRowKeydown(event: KeyboardEvent, file: GraphFile) {
        if (event.key === "Enter") {
            event.preventDefault();
            openFile(file);
        } else if (event.key === " ") {
            // Space previews, on the key coming up: a press that opened the Lightbox going down
            // would come up on a button inside it.
            event.preventDefault();
        } else if (event.key === "Delete") {
            event.preventDefault();
            ask(chosen.length > 0 ? chosen : [file]);
        } else {
            const step = arrowStep(event.key);
            const next = step === 0 ? undefined : rows[rows.findIndex((row) => row.id === file.id) + step];
            if (!next) return;
            event.preventDefault();
            show(next);
            listing?.querySelector<HTMLElement>(`[data-file-row="${CSS.escape(next.id)}"] [data-row-button]`)?.focus();
        }
    }

    function onRowKeyup(event: KeyboardEvent, file: GraphFile) {
        if (event.key !== " ") return;
        event.preventDefault();
        preview(file);
    }

    /** Each file's name and bytes, in order. Throws {@link FileNotRead} for the first the graph cannot give. */
    async function readEach(files: readonly GraphFile[]): Promise<{ name: string; bytes: Uint8Array }[]> {
        const read: { name: string; bytes: Uint8Array }[] = [];
        for (const file of files) {
            const held = await tryGetActiveAssetStore()?.readBytes(file.ref);
            if (!held) throw new FileNotRead(fileLabel(file));
            read.push({ name: fileLabel(file), bytes: held.bytes });
        }
        return read;
    }

    /**
     * Download the ticked files: one as itself, several as one .zip built here (`library-zip.ts`).
     * Every file is read before anything is saved, so a file that cannot be read stops the
     * download and is named, and no zip goes out with a file missing.
     */
    async function downloadChosen() {
        const files = chosen;
        if (zipping || files.length === 0) return;
        if (files.length === 1) return run(ASSET_DOWNLOAD, files[0]);
        if (totalSize(files) > MAX_ZIP_BYTES) {
            outcome = { tone: "error", text: `These files are more than ${formatBytes(MAX_ZIP_BYTES)} together, which is the most one download holds. Select fewer files and download again.` };
            return;
        }
        zipping = true;
        outcome = null;
        try {
            const saved = await saveBlob(zipFiles(await readEach(files)), `files-${todayISO()}.zip`);
            if (saved !== "cancelled") outcome = { tone: "done", text: `Downloaded ${files.length} files as one .zip file.` };
        } catch (error) {
            console.warn("[library] a download of several files failed", error);
            outcome = {
                tone: "error",
                text:
                    error instanceof FileNotRead
                        ? `${error.file} could not be read, so nothing was downloaded. Check the connection and try again.`
                        : `The files could not be downloaded: ${saveFailureReason(error)}`,
            };
        } finally {
            zipping = false;
        }
    }

    function openFile(file: GraphFile) {
        if (canOpenAsset(file.ref)) run(ASSET_OPEN, file);
        else run(ASSET_DOWNLOAD, file);
    }

    /**
     * Show `file` in the Lightbox, with the rest of the list as it is shown now to step through.
     * The row in front follows the steps where the panel sits beside the list, so closing the
     * Lightbox leaves the list on the file last seen.
     */
    function preview(file: GraphFile) {
        const listed = rows;
        const made = libraryPreview(listed, {
            resolve: async (wanted) => (await tryGetActiveAssetStore()?.resolve(wanted.ref))?.url ?? null,
            picture: (kind, url) => filePictureBlob(kind, url, PREVIEW_EDGE),
            canOpen: (wanted) => canOpenAsset(wanted.ref),
            open: (wanted) => run(ASSET_OPEN, wanted),
            download: (wanted) => run(ASSET_DOWNLOAD, wanted),
        });
        // Where the panel would take the list's place, a preview from the list leaves the list as
        // it was: closing the preview returns to the rows, not to a panel nobody opened.
        const follows = current !== null || roomForPanel();
        if (follows) show(file);
        void openLightbox(
            made.items,
            listed.findIndex((row) => row.id === file.id),
            { noun: "file", onstep: (index) => follows && listed[index] && show(listed[index]) },
        ).then(made.dispose);
    }

    onMount(() => {
        void load();
        const stops = [
            onLibraryFileAction(onMenuAction),
            onLibraryFileRequest(showAsked),
            visibility?.subscribe((onScreen) => onScreen && void load()),
            getActiveGraphIndex()?.onUpdated(scheduleRefresh),
        ];
        return () => {
            closeFileRename();
            clearTimeout(refreshTimer);
            clearTimeout(filterTimer);
            stops.forEach((stop) => stop?.());
        };
    });

    const buttonClass = "gk-button gk-button--small";
</script>

<!-- A drop target for files. The Upload files button is the keyboard's way to the same dialog. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
    bind:this={root}
    class="@container/files flex h-full flex-col overflow-hidden"
    data-testid="library-files"
    data-drag-over={dragOver || undefined}
    ondragover={(event) => {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        dragOver = true;
    }}
    ondragleave={() => (dragOver = false)}
    ondrop={onDrop}
>
    <!-- The controls, ended by a line: the selection's buttons act on the ticked rows, not the file in the panel under the line. -->
    <div class="shrink-0 border-b border-(--gk-border-soft) pb-3" data-testid="library-files-controls">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4">
        <FilterInput
            value={typed}
            ontext={typeFilter}
            onclear={clearFilter}
            clearTestid="library-files-filter-clear"
            class="min-w-40 flex-1"
            placeholder="Filter by name…"
            aria-label="Filter files by name"
            data-testid="library-files-filter"
        />
        <div class="flex flex-wrap gap-1" role="group" aria-label="Kind">
            {#each FILE_KINDS as kind (kind)}
                <button type="button" class={buttonClass} aria-pressed={kinds.has(kind)} onclick={() => toggleKind(kind)} data-testid="library-files-kind-{kind}">
                    {FILE_KIND_LABELS[kind].many} <span class="font-normal tabular-nums">{counts[kind]}</span>
                </button>
            {/each}
            <button
                type="button"
                class="{buttonClass} ml-2"
                aria-pressed={unusedOnly}
                disabled={unused === null}
                onclick={() => {
                    unusedOnly = !unusedOnly;
                    toTop();
                }}
                data-testid="library-files-unused"
            >
                Not used {#if unused !== null}<span class="font-normal tabular-nums">{unused}</span>{/if}
            </button>
        </div>
        <label class="flex shrink-0 items-center gap-2 text-sm text-(--gk-text-muted)">
            Sort
            <select class="gk-select gk-select--small" value={sort} onchange={(event) => chooseSort(event.currentTarget.value)} data-testid="library-files-sort">
                {#each FILE_SORTS as entry (entry.id)}
                    <option value={entry.id}>{entry.label}</option>
                {/each}
            </select>
        </label>
        <div class="flex shrink-0 gap-1" role="group" aria-label="Layout">
            <button type="button" class="gk-icon-button" aria-label="List" data-tooltip="List" aria-pressed={layout === "list"} onclick={() => chooseLayout("list")} data-testid="library-files-layout-list">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                {@html iconSvg("list")}
            </button>
            <button type="button" class="gk-icon-button" aria-label="Grid" data-tooltip="Grid" aria-pressed={layout === "grid"} onclick={() => chooseLayout("grid")} data-testid="library-files-layout-grid">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                {@html iconSvg("grid")}
            </button>
        </div>
        <button type="button" class="{buttonClass} gk-button--primary" onclick={() => upload()} data-testid="library-files-upload">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("import")}Upload files
        </button>
    </div>

    {#if shown.kind === "ready"}
        <div class="space-y-2 px-4 pt-3">
            {#if usage === null && all.length > 0}
                <p class="text-sm text-(--gk-text-muted)" data-testid="library-files-usage-unknown">Where files are used is not known yet, because this graph is still being read.</p>
            {:else if usage && usage.unchecked > 0}
                <p class="text-sm text-(--gk-text-muted)" data-testid="library-files-unchecked">
                    {usage.unchecked} protected {usage.unchecked === 1 ? "document was" : "documents were"} not checked.
                </p>
            {/if}

            <!-- One line that is either the count or what the ticked rows can do: the same place, so nothing moves when a row is ticked. -->
            <div class="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <label class="flex items-center gap-2 text-(--gk-text-muted)">
                    <input
                        type="checkbox"
                        class="gk-checkbox"
                        checked={everyShownTicked}
                        indeterminate={chosen.length > 0 && !everyShownTicked}
                        disabled={rows.length === 0}
                        onchange={(event) => tickEveryShown(event.currentTarget.checked)}
                        data-testid="library-files-select-all"
                    />
                    {#if chosen.length === 0}
                        <span class="tabular-nums" data-testid="library-count">{rows.length} of {all.length} · {formatBytes(totalSize(rows))}</span>
                    {:else}
                        <span class="font-medium text-(--gk-text-strong) tabular-nums" data-testid="library-files-selected">{chosen.length} selected · {formatBytes(totalSize(chosen))}</span>
                    {/if}
                </label>
                {#if chosen.length > 0}
                    <div class="ml-auto flex flex-wrap items-center gap-2">
                        <button type="button" class={buttonClass} aria-disabled={zipping} onclick={() => void downloadChosen()} data-testid="library-files-download-selected">
                            {zipping ? "Preparing…" : "Download"}
                        </button>
                        <button type="button" class="{buttonClass} gk-button--danger" onclick={() => ask(chosen)} data-testid="library-files-delete-selected">Delete…</button>
                        <button type="button" class="{buttonClass} gk-button--quiet" onclick={() => (selected = new Set())}>Clear selection</button>
                    </div>
                {/if}
            </div>

            {#if outcome}
                {@const said = outcome}
                <!-- A notice: a box of its own, as a message is (Style Guide, Messages), so it is not read as a row. -->
                <div
                    class={[
                        "flex items-center gap-x-3 gap-y-1 rounded-lg border py-1.5 pr-1.5 pl-3",
                        said.tone === "error" ? "border-(--gk-danger-border) bg-(--gk-danger-surface)" : "border-(--gk-border-soft) bg-(--gk-surface-1)",
                    ]}
                    data-testid="library-files-notice"
                >
                    <p class={["min-w-0 flex-1 text-sm", said.tone === "error" ? "text-(--gk-text-danger)" : "text-(--gk-text-default)"]} role={said.tone === "error" ? "alert" : "status"} data-testid="library-files-outcome">
                        {said.text}
                    </p>
                    {#if said.undo}
                        {@const files = said.undo}
                        <button type="button" class="gk-button gk-button--small" onclick={() => void undoDelete(files)} data-testid="library-files-undo">Undo</button>
                    {/if}
                    <button type="button" class="gk-icon-button size-7 shrink-0 pointer-coarse:size-11" aria-label="Dismiss" data-tooltip="Dismiss" onclick={() => (outcome = null)} data-testid="library-files-notice-close">
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                        {@html iconSvg("close")}
                    </button>
                </div>
            {/if}
        </div>
    {/if}
    </div>

    {#if shown.kind === "loading"}
        <p class="px-4 pt-3 text-sm text-(--gk-text-muted)" aria-live="polite">{slow ? "Loading the files…" : ""}</p>
    {:else if shown.kind === "error"}
        <div class="space-y-2 px-4 pt-3">
            <p class="text-sm text-(--gk-text-danger)" role="alert" data-testid="library-files-error">{shown.message}</p>
            <button type="button" class="gk-button" onclick={() => void load()} data-testid="library-files-retry">Try again</button>
        </div>
    {:else}

        <div bind:this={split} class="flex min-h-0 flex-1">
            <!-- Its own container: the columns show by the list's width, which the panel beside it takes from. -->
            <div bind:this={scroller} class={["@container/list min-w-0 flex-1 overflow-y-auto px-2 pt-2 pb-3", currentFile && "hidden @2xl/files:block"]} data-testid="library-files-list">
                {#if rows.length === 0}
                    <p class="px-2 py-3 text-sm text-(--gk-text-muted)" data-testid="library-files-empty">
                        {#if all.length === 0}
                            This graph has no files yet. Select <b class="font-medium text-(--gk-text-default)">Upload files</b>, or drop files here.
                        {:else if filter.trim() !== ""}
                            Nothing matches "{filter}".
                        {:else}
                            No file matches these choices.
                        {/if}
                    </p>
                {:else if layout === "grid"}
                    <!-- A picture for each file. The same names, ticks and menus as the list, so everything that acts on a row acts here. -->
                    <ul bind:this={listing} class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 px-2 pt-1 text-sm" data-testid="library-files-grid">
                        {#each rows as file (file.id)}
                            {@const kind = kindOfFile(file)}
                            <li
                                class={["group relative rounded-lg", current === file.id ? "bg-(--gk-surface-2)" : "hover:bg-(--gk-menu-hover)"]}
                                aria-current={current === file.id ? "true" : undefined}
                                data-testid="library-file-row"
                                data-file-row={file.id}
                                oncontextmenu={(event) => openMenu(event, file)}
                                ondblclick={() => openFile(file)}
                            >
                                <button
                                    type="button"
                                    class="block w-full touch-manipulation rounded-lg p-2 text-left select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent)"
                                    data-own-button-style="a picture of the Library's grid"
                                    data-row-button
                                    onclick={() => show(file)}
                                    onkeydown={(event) => onRowKeydown(event, file)}
                                    onkeyup={(event) => onRowKeyup(event, file)}
                                    data-testid="library-file-name-button"
                                >
                                    <span class="block aspect-4/3 overflow-hidden rounded-md bg-(--gk-surface-2) group-aria-current:bg-(--gk-surface-0)">
                                        <LibraryFileThumbnail {file} {thumbnails} />
                                    </span>
                                    <span class="mt-2 block truncate font-medium text-(--gk-text-default) group-aria-current:text-(--gk-text-strong)" data-file-name>{fileLabel(file)}</span>
                                    <span class="block truncate text-(--gk-text-muted)" data-testid="library-file-used">
                                        {usage ? usedInLabel(usage, file.id) : FILE_KIND_LABELS[kind].one}{file.size === undefined ? "" : ` · ${formatBytes(file.size)}`}
                                    </span>
                                </button>
                                <!-- Over the picture's corners, each on a surface of its own so it reads on any picture. -->
                                <label class="absolute top-3.5 left-3.5 flex rounded bg-(--gk-surface-0) p-1 pointer-coarse:p-2.5">
                                    <input type="checkbox" class="gk-checkbox" checked={selected.has(file.id)} aria-label="Select {fileLabel(file)}" onchange={(event) => tick(file.id, event.currentTarget.checked)} data-testid="library-file-select" />
                                </label>
                                <button
                                    type="button"
                                    class="gk-icon-button gk-button--raised absolute top-3.5 right-3.5 size-7 pointer-coarse:size-11"
                                    aria-label="Actions for {fileLabel(file)}"
                                    aria-haspopup="menu"
                                    data-tooltip="Actions for {fileLabel(file)}"
                                    onclick={(event) => openMenu(event, file)}
                                    data-testid="library-file-menu"
                                >
                                    <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                    {@html iconSvg("more")}
                                </button>
                            </li>
                        {/each}
                    </ul>
                {:else}
                    <table bind:this={listing} class="w-full border-separate border-spacing-0 text-sm">
                        <thead class="hidden @xl/list:table-header-group">
                            <tr class="text-(--gk-text-muted)">
                                <th class="w-8"></th>
                                <th class="w-7"></th>
                                {#each [["name", "Name", "text-left"], ["used", "Used in", "text-left"], ["size", "Size", "text-right"], ["added", "Added", "text-right"]] as const as [column, label, align] (column)}
                                    <th scope="col" aria-sort={ariaSort(column)} class="sticky top-0 border-b border-(--gk-border-soft) px-2 py-1.5 font-medium {align}">
                                        <button
                                            type="button"
                                            class="inline-flex items-center gap-1 rounded hover:text-(--gk-text-strong) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent)"
                                            data-own-button-style="a column heading that orders the Library's list"
                                            onclick={() => sortBy(column)}
                                            data-testid="library-files-sort-{column}">{label}{ariaSort(column) === "ascending" ? " ↑" : ariaSort(column) === "descending" ? " ↓" : ""}</button
                                        >
                                    </th>
                                {/each}
                                <th class="w-9"></th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each rows as file (file.id)}
                                {@const kind = kindOfFile(file)}
                                <tr
                                    class={["group", current === file.id ? "bg-(--gk-surface-2)" : "hover:bg-(--gk-menu-hover)"]}
                                    aria-current={current === file.id ? "true" : undefined}
                                    data-testid="library-file-row"
                                    data-file-row={file.id}
                                    oncontextmenu={(event) => openMenu(event, file)}
                                    ondblclick={() => openFile(file)}
                                >
                                    <td class="w-8 rounded-l-md py-1 pl-2 align-middle">
                                        <label class="flex pointer-coarse:-m-2 pointer-coarse:p-3.5">
                                            <input type="checkbox" class="gk-checkbox" checked={selected.has(file.id)} aria-label="Select {fileLabel(file)}" onchange={(event) => tick(file.id, event.currentTarget.checked)} data-testid="library-file-select" />
                                        </label>
                                    </td>
                                    <td class="w-7 py-1 align-middle text-(--gk-text-subtle)">
                                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                        <span class="inline-flex" aria-hidden="true">{@html iconSvg(FILE_KIND_ICONS[kind], { size: 20 })}</span>
                                    </td>
                                    <td class="max-w-0 py-1 align-middle">
                                        <button
                                            type="button"
                                            class="block w-full touch-manipulation rounded-md px-2 py-1 text-left select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent) pointer-coarse:min-h-11"
                                            data-own-button-style="a row of the Library's list"
                                            data-row-button
                                            onclick={() => show(file)}
                                            onkeydown={(event) => onRowKeydown(event, file)}
                                            onkeyup={(event) => onRowKeyup(event, file)}
                                            data-testid="library-file-name-button"
                                        >
                                            <span class="block truncate font-medium text-(--gk-text-default) group-aria-current:text-(--gk-text-strong)" data-file-name>{fileLabel(file)}</span>
                                            <span class="block truncate text-(--gk-text-muted)">
                                                {FILE_KIND_LABELS[kind].one}<span class="@xl/list:hidden">{file.size === undefined ? "" : ` · ${formatBytes(file.size)}`}{usage ? ` · ${usedInLabel(usage, file.id)}` : ""}</span>
                                            </span>
                                        </button>
                                    </td>
                                    <td class="hidden px-2 py-1 align-middle whitespace-nowrap @xl/list:table-cell" data-testid="library-file-used">
                                        {#if usage}
                                            <span class={usedInLabel(usage, file.id) === "Not used" ? "rounded bg-(--gk-surface-2) px-1.5 py-0.5 text-(--gk-text-muted) group-aria-current:bg-(--gk-surface-0)" : "text-(--gk-text-default)"}>{usedInLabel(usage, file.id)}</span>
                                        {/if}
                                    </td>
                                    <td class="hidden px-2 py-1 text-right align-middle whitespace-nowrap text-(--gk-text-muted) tabular-nums @xl/list:table-cell">{file.size === undefined ? "" : formatBytes(file.size)}</td>
                                    <td class="hidden px-2 py-1 text-right align-middle whitespace-nowrap text-(--gk-text-muted) tabular-nums @xl/list:table-cell">{file.added === undefined ? "" : dayFormat.format(new Date(file.added))}</td>
                                    <td class="w-9 rounded-r-md py-1 pr-1 align-middle">
                                        <button
                                            type="button"
                                            class="gk-icon-button size-7 pointer-coarse:size-11"
                                            aria-label="Actions for {fileLabel(file)}"
                                            aria-haspopup="menu"
                                            data-tooltip="Actions for {fileLabel(file)}"
                                            onclick={(event) => openMenu(event, file)}
                                            data-testid="library-file-menu"
                                        >
                                            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                            {@html iconSvg("more")}
                                        </button>
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                {/if}
            </div>

            {#if currentFile}
                {@const file = currentFile}
                <!-- The line between the list and the panel, which a drag or the arrow keys move. Only where they sit side by side.
                     A focusable separator is the ARIA window splitter: it takes the keyboard and says its value. -->
                <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
                <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Width of the file's panel"
                    aria-valuenow={panelShare}
                    aria-valuemin={PANEL_SHARE.min}
                    aria-valuemax={PANEL_SHARE.max}
                    aria-valuetext="{panelShare}% of the tab"
                    tabindex="0"
                    class="group/resize relative hidden w-2 shrink-0 cursor-col-resize touch-none outline-none @2xl/files:block"
                    onpointerdown={resizePanel}
                    onkeydown={resizePanelByKey}
                    data-testid="library-files-panel-resize"
                >
                    <span class="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-(--gk-border-soft) group-hover/resize:w-0.5 group-hover/resize:bg-(--gk-accent) group-focus-visible/resize:w-0.5 group-focus-visible/resize:bg-(--gk-accent)"></span>
                </div>
                <div class="min-w-0 flex-1 @2xl/files:w-(--panel-share) @2xl/files:min-w-64 @2xl/files:flex-none" style:--panel-share="{panelShare}%" data-testid="library-file-panel">
                    <LibraryFileDetail
                        {file}
                        {thumbnails}
                        uses={usage?.documents.get(file.id) ?? []}
                        quickNotes={usage?.quickNotes.get(file.id) ?? 0}
                        usageKnown={usage !== null}
                        unchecked={usage?.unchecked ?? 0}
                        canOpen={canOpenAsset(file.ref)}
                        canCopyImage={canCopyImageAsset(file.ref)}
                        {kept}
                        onclose={() => (current = null)}
                        onopen={() => run(ASSET_OPEN, file)}
                        onpreview={() => preview(file)}
                        ondownload={() => run(ASSET_DOWNLOAD, file)}
                        oncopylink={() => void copyLink(file)}
                        oncopyimage={() => run(ASSET_COPY_IMAGE, file)}
                        ondelete={() => ask([file])}
                        onrename={() => askRename(file, "panel")}
                        onkeep={(on) => void keep(file, on)}
                        onopendocument={(concept) => getActiveLayoutController().openView(conceptView(concept))}
                    />
                </div>
            {/if}
        </div>
        {#if storage}
            <p class="shrink-0 border-t border-(--gk-border-soft) px-4 py-2 text-sm text-(--gk-text-muted)" data-testid="library-storage">{storageSentences(storage).join(" ")}</p>
        {/if}
    {/if}
</div>
