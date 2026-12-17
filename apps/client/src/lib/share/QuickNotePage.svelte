<script lang="ts" module>
    /** What the share sheet handed over on the address (`/share`'s load), or nothing (`/quick-note`). */
    export interface ArrivedFields {
        title: string | null;
        text: string | null;
        url: string | null;
        files: string | null;
        leftOut: number;
    }
</script>

<script lang="ts">
    /**
     * The Quick Note page (CONTEXT.md; ADR 0230): a [[Quick Note]] put down outside the workspace, at
     * `/quick-note` (the installed app's Quick note shortcut, ChromeOS's note taking, the Graphs
     * page), and the [[Share Target]]'s page at `/share` (ADR 0087, amended 2026-09-21 and
     * 2026-10-13), which starts with what arrived from the share sheet in the box. Both have the box,
     * an "Add as task" checkbox, an optional Concept with the Favourites as chips, the graph to put
     * the note in, and Add. Nothing lands until Add is pressed; leaving the page keeps nothing, as
     * cancelling a share sheet does.
     *
     * Add writes the note into the journal entry of the day it was written, at its end or under the
     * block linking the concept, and says where at the top of the page, with Open in journal; the
     * box empties for the next note. A synced graph is written over a short engine session (share-landing.ts). When the
     * journal cannot be reached in that session the note is held on this device, and the list under
     * the form shows it until the workspace moves it.
     *
     * The page holds still while it loads. The heading never changes. The server renders it and
     * the text box; the controls appear once, below the box, when the graph registry has been
     * read, so nothing already on screen moves. As soon as a graph is selected its route is worked
     * out (`routeShare`): for a synced graph that reads the held keyring, a network call, so Add
     * saves at once, and a graph that will hand over is known before the press.
     *
     * After Add, a synced graph whose keys this device holds takes the note from here over a short
     * engine session (share-landing.ts), and the panel at the top of the page says how far it
     * got: saved on this device, then synced once the relay acknowledges it. Nothing else opens,
     * so on a phone the user is back in the app they shared from in a moment. Otherwise - a folder
     * graph, a locked vault, no sync configured, any failure before the note is saved - the text
     * is stashed and the page navigates to `/graph/<where>/<name>`, replacing this entry so Back leaves the app
     * rather than re-running the share; the workspace adds the note once the graph is open, with
     * its unlock prompt, folder permission button and every open notice reused.
     *
     * With no graphs the text stays on screen with Copy and a link to the Dashboard: a share is
     * never dropped on the floor. Reached with no query and a share still waiting (a graph that
     * would not open sent the user back here), the form is shown over that share again.
     */
    import { THE_ASKER, THIS_PLACE } from "#lib/native/place.js";
    import { onMount, tick } from "svelte";

    import { afterNavigate, goto } from "$app/navigation";
    import { isDemoGraph } from "#lib/demo/demo-graph.js";
    import { graphUrl } from "#lib/navigation/document-url.js";
    import { graphAddressOf } from "#lib/navigation/graph-address.js";
    import { chosenGraphState } from "#lib/workspace/chosen-graph.js";
    import { NoteFileError, storeNoteFiles } from "#lib/document/quick-note-file-store.js";
    import { MAX_QUICK_NOTE_LENGTH } from "#lib/document/quick-notes.js";
    import { landShareDirectly, routeShare, shareFileStore, shareNamesFor, type ShareRoute } from "#lib/document/share-landing.js";
    import {
        composeSharedNote,
        orderShareTargets,
        peekPendingShare,
        shareNoteText,
        shareNoteTextWithFiles,
        stashPendingShare,
    } from "#lib/document/share-target.js";
    import QuickNoteBox from "#lib/document/view/QuickNoteBox.svelte";
    import { PendingNoteFiles } from "#lib/document/view/quick-note-pending-files.js";
    import { leftOutMessage } from "#lib/share/share-limits.js";
    import { SHARE_FILES_DROPPED } from "#lib/share/share-post.js";
    import { forgetSharedFiles, keepSharedFiles, readSharedFiles } from "#lib/share/shared-files.js";
    import { createIdbGraphRegistry, getLastGraphId, type GraphRecord } from "#lib/storage/index.js";
    import type { QueuedUploads } from "#lib/storage/synced/server-asset-store.js";
    import { NO_SHARE_NAMES, type ShareNames } from "#lib/sync/share-names.js";
    import { readGraphShared } from "#lib/sync/graph-shared.js";
    import { graphGroups } from "#lib/workspace/graph-order-state.js";

    import { documentUrl } from "#lib/navigation/document-url.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { noteAddress } from "#lib/navigation/launch-shortcuts.js";
    import type { NameFilterIndex } from "#lib/extensions/name-filter-box.js";
    import type { PlacedQuickNote } from "#lib/document/quick-note-place.js";
    import { addedWords } from "#lib/document/note-in-progress.js";
    import QuickNoteConcept from "#lib/document/view/QuickNoteConcept.svelte";
    import QuickNotePending from "#lib/document/view/QuickNotePending.svelte";

    let { data, mode = "share" }: { data: ArrivedFields; mode?: "share" | "quick-note" } = $props();

    interface Share {
        text: string;
        truncated: boolean;
        /**
         * The instant it was shared: taken on arrival, kept however long it waits. Null for a note
         * typed here, which is written the moment Add is pressed.
         */
        createdAt: number | null;
        /** Where the files it arrived with are kept on this device, when it arrived with any. */
        filesId?: string;
        /** It arrived with files that could not be kept: the page says so. */
        filesDropped?: boolean;
        /** How many of its files were left out, because one share may carry so many. */
        filesLeftOut?: number;
    }

    /**
     * A save that has not finished by now says "Adding to <graph>…". A direct write from the
     * Local Cache usually finishes well inside it, so the panel goes straight to "Added".
     */
    const ADDING_NOTICE_DELAY_MS = 300;

    /**
     * What is on the URL, composed from the first render, so the server-rendered page already
     * shows the share rather than a flash of "nothing" before hydration.
     */
    function arrivedShare(): Share | null {
        const arrived = composeSharedNote(data);
        const files = arrivedFiles(data.files, data.leftOut);
        // A share of files alone has no text, and is still a share. The Quick Note page starts empty.
        if (!arrived && !files) return mode === "quick-note" ? blankNote() : null;
        return { text: arrived?.text ?? "", truncated: arrived?.truncated ?? false, createdAt: Date.now(), ...files };
    }

    /** An empty box for a note typed here. */
    function blankNote(): Share {
        return { text: "", truncated: false, createdAt: null };
    }

    /** What the address says about the share's files: where they are kept, or that they were dropped or left out. */
    function arrivedFiles(files: string | null, leftOut: number): Pick<Share, "filesId" | "filesDropped" | "filesLeftOut"> | null {
        if (!files && leftOut === 0) return null;
        const missing = leftOut > 0 ? { filesLeftOut: leftOut } : {};
        if (!files) return missing;
        return { ...missing, ...(files === SHARE_FILES_DROPPED ? { filesDropped: true } : { filesId: files }) };
    }

    const initialShare = arrivedShare();
    let share = $state<Share | null>(initialShare);
    /** The text as it stands in the box: the share as composed, until the user edits it. */
    let text = $state(initialShare?.text ?? "");
    let asTask = $state(false);
    /** Set by Add with nothing to add; cleared as soon as the box has text again. */
    let textError = $state("");
    let box = $state<QuickNoteBox | undefined>();
    /** The share's files, and any attached here: stored when Add is pressed, never before. */
    const pending = new PendingNoteFiles();
    /** The share's files are being read from where the service worker kept them. */
    let filesLoading = $state(initialShare?.filesId !== undefined);
    /** The share named files this device no longer holds (it was added already, or a day has passed). */
    let filesMissing = $state(false);
    /** The concept the note goes under, or none. Empty for every note: nothing remembers the last. */
    let under = $state<string | null>(null);
    /**
     * What each graph lets the page show before anything is pressed: its page names and the
     * concepts to file under (`shareNamesFor`). Read from this device with the registry, so they
     * are on screen with the rest of the controls and nothing moves afterwards.
     */
    const namesByGraph = new Map<string, ShareNames>();
    /**
     * The browser has looked for a waiting share (sessionStorage, which the server cannot see).
     * "Nothing was shared" is said only after that, or a share sent back here by a graph that
     * would not open would flash as nothing before hydration found it.
     */
    let settled = $state(false);
    /** Null until the registry has been read, so "no graphs" is never said too early. */
    let graphs = $state.raw<GraphRecord[] | null>(null);
    let registryError = $state("");
    let selectedId = $state<string | null>(null);
    const selected = $derived(graphs?.find((g) => g.id === selectedId) ?? null);
    const names = $derived.by(() => {
        void refreshNames;
        return (selectedId && namesByGraph.get(selectedId)) || NO_SHARE_NAMES;
    });

    /**
     * What Add started, for the panel under the form. `adding` until the engine has the note in its
     * durable outbox, `saved` from then until the relay acknowledges it, `synced` after, or
     * `unsynced` when the relay could not be reached or went quiet: the note is on this device
     * either way and ships the next time the graph opens here. `placed` says where in the journal
     * it went, and is null while it is held. `opening` is the hand-off, on its way to the workspace.
     */
    type LandingState = "adding" | "saved" | "synced" | "unsynced" | "opening";
    let landing = $state<{ graph: GraphRecord; state: LandingState; refusal?: string; placed?: PlacedQuickNote | null } | null>(null);
    /** The panel that says where the last note went, at the top of the page. */
    let landingPanel = $state<HTMLElement>();
    /** Add, which keeps the keyboard once its note is in. */
    let addControl = $state<HTMLButtonElement>();
    /** The line under Add that says an Add failed. */
    let addErrorLine = $state<HTMLElement>();
    /** The save has run past the notice delay, so the panel says it is still adding. */
    let slow = $state(false);
    /** An Add that failed in a way the hand-off could not catch; the form is back, text kept. */
    let addError = $state("");
    /** While Add is writing, or the graph is opening, the box shows what was added and cannot change it. */
    const readOnly = $derived(landing?.state === "adding" || landing?.state === "opening");
    /** The selected graph's names, for the Concept field: this device's copy of the graph's. */
    const pageNames: NameFilterIndex = { allConcepts: () => names.concepts, onUpdated: () => () => {} };
    /** The notes waiting in the selected graph, as this device's copy of it holds them. */
    const held = $derived([...(names.held ?? [])].sort((a, b) => b.createdAt - a.createdAt));
    const describedBy = $derived(
        [textError ? "share-text-error" : "", share?.truncated ? "share-truncated" : ""].filter(Boolean).join(" ") ||
            undefined,
    );
    /**
     * Counts Adds and new shares. A write still running for a share the window has since
     * replaced must not write over the panel of the one now shown.
     */
    let attempt = 0;
    /** Ends the direct write's wait for the relay early, when the user opens the graph instead. */
    let cancelSyncWait: AbortController | null = null;
    /**
     * The direct write in flight. Open graph awaits it so its engine is disposed before the
     * workspace's is built, and a second Add awaits it so one graph never has two engines here.
     */
    let landingDone: Promise<void> = Promise.resolve();
    /** Each graph's route, worked out when it is first selected. */
    const routes = new Map<string, Promise<ShareRoute>>();
    /**
     * Whether other people can read each synced graph's journal, as the Sync Server says once the
     * graph's route is worked out (`readGraphShared`). Until then, what this device's copy says.
     */
    let sharedByGraph = $state.raw<Record<string, boolean>>({});
    const shared = $derived((selectedId !== null ? sharedByGraph[selectedId] : undefined) ?? names.shared ?? false);

    /** A copied clipboard is invisible, so Copy confirms itself in words beside the button. */
    let copied = $state(false);
    let copyError = $state("");

    const backendTag = (graph: GraphRecord) =>
        isDemoGraph(graph.id) ? "Demo" : graph.backend === "server" ? "Synced" : "Folder";

    const panelHeading = $derived.by(() => {
        if (!landing) return "";
        const name = landing.graph.name;
        switch (landing.state) {
            case "adding":
                return slow ? `Adding to ${name}…` : "";
            case "opening":
                return `Opening ${name}…`;
            default:
                return landing.placed ? addedWords(landing.placed) : "Kept on this device";
        }
    });

    const statusLine = $derived.by(() => {
        // Held: the journal could not be reached in time, so the workspace moves the note later.
        if (landing && landing.state !== "adding" && landing.state !== "opening" && !landing.placed) {
            return `The note goes into the journal the next time ${landing.graph.name} opens on this device.`;
        }
        switch (landing?.state) {
            case "saved":
                return "Saved on this device. Syncing…";
            case "synced":
                return "Synced. Your other devices get it when they next connect.";
            case "unsynced":
                // A refusal is the Sync Server's own words about a file (too large, no storage left).
                return landing.refusal
                    ? `Saved on this device. The file was not uploaded: ${landing.refusal}`
                    : "Saved on this device. It syncs the next time this graph opens here.";
            default:
                return "";
        }
    });

    /**
     * A share arriving on the URL replaces whatever this page was showing; with nothing on the
     * URL, a share still waiting from an earlier choice is shown again. `afterNavigate` rather
     * than mount because a second share can arrive while the form is up: the same route with
     * new params, and the component stays mounted.
     */
    afterNavigate((navigation) => {
        // A shallow entry is not a page change (it runs the navigation hooks since SvelteKit 3).
        if (navigation.shallow && navigation.type === "goto") return;
        const arrived = arrivedShare();
        if (arrived && navigation.type === "enter") {
            // Hydration: the server already rendered this share, and the box may hold an edit
            // made before the page was interactive, which starting over would throw away.
            if (selected) warm(selected);
            void loadFiles(share);
        } else if (arrived) {
            adopt(arrived);
        } else {
            adopt(waitingShare());
        }
        settled = true;
    });

    onMount(() => {
        let cancelled = false;
        (async () => {
            try {
                const listed = await createIdbGraphRegistry().listGraphs();
                if (cancelled) return;
                const ordered = orderShareTargets(graphGroups(listed).flatMap((group) => group.graphs), { lastGraphId: getLastGraphId(), isDemo: isDemoGraph });
                const read = await Promise.all(ordered.map((graph) => shareNamesFor(graph)));
                if (cancelled) return;
                ordered.forEach((graph, index) => namesByGraph.set(graph.id, read[index]));
                graphs = ordered;
                selectedId = graphs[0]?.id ?? null;
                if (selected) warm(selected);
                // A note typed here starts in the box: the page was opened to write one.
                if (mode === "quick-note") requestAnimationFrame(() => box?.focus());
            } catch (err) {
                if (cancelled) return;
                // Read failed is not "none": the copy must not send someone to make a new graph
                // when theirs are all still there.
                console.error("Could not read the graph list:", err);
                registryError = `Your graphs could not be read from ${THIS_PLACE}'s storage. Nothing has been deleted.`;
            }
        })();
        return () => {
            cancelled = true;
        };
    });

    /** A share still waiting from an earlier choice; otherwise an empty box on `/quick-note`, and nothing on `/share`. */
    function waitingShare(): Share | null {
        const waiting = peekPendingShare();
        if (!waiting) return mode === "quick-note" ? blankNote() : null;
        return {
            text: waiting.text,
            truncated: waiting.truncated,
            createdAt: waiting.createdAt,
            ...(waiting.filesId ? { filesId: waiting.filesId } : {}),
        };
    }

    /** Show `next` as a fresh form, ending the wait of any write still running for the last share. */
    function adopt(next: Share | null) {
        attempt += 1;
        cancelSyncWait?.abort();
        share = next;
        text = next?.text ?? "";
        asTask = false;
        under = null;
        pending.clear();
        filesMissing = false;
        // The share as the page holds it: what was handed in is not the object `share` is now.
        void loadFiles(share);
        textError = "";
        addError = "";
        landing = null;
        slow = false;
        if (selected) warm(selected);
    }

    /**
     * Start working out how a share to `graph` would land, once per graph. Only with a share on
     * screen: reading a synced graph's keys is a network call that "Nothing was shared" does not need.
     */
    function warm(graph: GraphRecord): Promise<ShareRoute> | undefined {
        if (!share) return undefined;
        let route = routes.get(graph.id);
        if (!route) {
            route = routeShare(graph);
            routes.set(graph.id, route);
            void route.then((resolved) => askShared(graph, resolved));
        }
        return route;
    }

    /** Ask the Sync Server whether anyone else reads `graph`'s journal, once its route can. */
    async function askShared(graph: GraphRecord, route: ShareRoute) {
        if (route.kind !== "direct") return;
        const answer = await readGraphShared(route.connection.api, graph.id, namesByGraph.get(graph.id)?.shared ?? false);
        sharedByGraph = { ...sharedByGraph, [graph.id]: answer };
    }

    /** The route for Add. One that failed is worked out again: the network may be back. */
    async function routeFor(graph: GraphRecord): Promise<ShareRoute> {
        const route = await (routes.get(graph.id) ?? routeShare(graph));
        if (route.kind === "handoff" && route.reason === "failed") {
            routes.delete(graph.id);
            const again = routeShare(graph);
            routes.set(graph.id, again);
            return again;
        }
        return route;
    }

    /**
     * Read the share's files from where the service worker kept them. They show in the box when
     * they are read; a share whose files are gone says so and keeps its text.
     */
    async function loadFiles(of: Share | null) {
        filesLoading = of?.filesId !== undefined;
        if (!of?.filesId) return;
        const files = await readSharedFiles(of.filesId).catch(() => []);
        if (share !== of) return;
        filesLoading = false;
        filesMissing = files.length === 0;
        pending.add(files);
    }

    function onTextInput() {
        // Once Add has said the box is empty, the message goes the moment it is not.
        if (textError && text.trim() !== "") textError = "";
    }

    /** Ctrl/Cmd+Enter adds. Plain Enter is a line break: the box holds a share, often several lines. */
    function onTextKey(event: KeyboardEvent): boolean {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return false;
        add();
        return true;
    }

    /**
     * Add what is in the box to the selected graph. Guarded here as well as by the controls
     * leaving the page: a second press, or Ctrl+Enter after the panel appeared, does nothing.
     */
    function add() {
        if (!share || readOnly || !selected || filesLoading) return;
        const files = pending.files;
        // A note of files alone is a note. With neither text nor a file there is nothing to add.
        if (shareNoteText(text, asTask) === null && files.length === 0) {
            textError = "Write something to add.";
            box?.focus();
            return;
        }
        const graph = selected;
        // A note typed here is written now; a share keeps the moment it arrived.
        const arrived = { ...share, createdAt: share.createdAt ?? Date.now() };
        const typed = text;
        const filed = under;
        const task = asTask;
        const mine = ++attempt;
        addError = "";
        // The box shows what was added, checkbox included, from here on.
        text = shareNoteText(typed, task) ?? typed;
        landing = { graph, state: "adding" };
        slow = false;
        void bringOntoScreen(() => landingPanel);
        const notice = setTimeout(() => {
            if (mine === attempt) slow = true;
        }, ADDING_NOTICE_DELAY_MS);
        landingDone = landingDone
            .then(() => land(graph, arrived, { typed, task, filed, files }, mine))
            .catch((err: unknown) => {
                // Every expected failure hands over inside `land`; this is the unexpected one, or
                // a file that could not be stored. The form comes back with the text and the files
                // as the user left them, and the chain stays usable for the next Add.
                console.error("[share] add failed", err);
                if (mine !== attempt) return;
                landing = null;
                text = typed;
                under = filed;
                asTask = task;
                addError = err instanceof NoteFileError ? `${err.message} Nothing was added.` : "Could not add the note. Try again.";
                // The press took the page to its top for the panel, which is gone again. The
                // failure is said beside Add, so the page goes back to where it can be read and
                // Add pressed again.
                void bringOntoScreen(() => addErrorLine);
            })
            .finally(() => clearTimeout(notice));
    }

    /** What the user had on the form when they pressed Add. */
    interface Submitted {
        typed: string;
        task: boolean;
        filed: string | null;
        files: File[];
    }

    /**
     * Write directly when the route allows it; hand over to the workspace when it does not.
     *
     * Files (ADR 0186) are stored before the note is written, so the note never names a file the
     * device does not hold. On a direct route each is sealed and kept on this device with no
     * network call, and uploaded while the panel reports. On a hand-off they are kept where the
     * workspace reads them, and it stores them once the graph is open.
     */
    /** A share or a typed note as Add took it: with the moment it was written. */
    type Taken = Share & { createdAt: number };

    async function land(graph: GraphRecord, arrived: Taken, submitted: Submitted, mine: number) {
        const route = await routeFor(graph);
        let stored: { noteText: string } | undefined;
        if (route.kind === "direct") {
            const outcome = await landDirect(route, graph, arrived, submitted, mine);
            if (outcome === "added") return;
            stored = outcome;
        } else if (route.reason === "failed") {
            console.warn("[share] direct write unavailable; opening the graph instead", route.error);
        }
        if (mine === attempt) await handOver(graph, arrived, submitted, stored?.noteText);
    }

    const NOTHING_TO_SEND: QueuedUploads = { sent: 0, waiting: 0 };

    /**
     * The direct write. The note's id is minted here, so a retry after a failure cannot add it
     * twice through the same session. Resolves "added", or with the note's text when the write
     * was declined after its files were stored: the hand-off then carries that text, whose
     * references name files this device already holds.
     */
    async function landDirect(
        route: Extract<ShareRoute, { kind: "direct" }>,
        graph: GraphRecord,
        arrived: Taken,
        { typed, task, filed, files }: Submitted,
        mine: number,
    ): Promise<"added" | { noteText: string }> {
        const current = () => mine === attempt;
        const store = files.length > 0 ? shareFileStore(route) : null;
        const saved = store ? await storeNoteFiles(files, store) : [];
        const noteText = shareNoteTextWithFiles(typed, saved, task, names.imageSize);
        const uploads = sendStored(store, files.length);
        cancelSyncWait = new AbortController();
        const note = { id: crypto.randomUUID(), text: noteText, createdAt: arrived.createdAt, ...(filed ? { under: filed } : {}) };
        const outcome = await landShareDirectly(route, note, undefined, {
            signal: cancelSyncWait.signal,
            onSaved: () => {
                if (current()) landing = { graph, state: "saved" };
            },
        });
        cancelSyncWait = null;
        if (outcome.kind !== "added") {
            store?.dispose();
            console.warn("[share] direct write declined; opening the graph instead", outcome.error);
            return { noteText };
        }
        const sent = await uploads;
        store?.dispose();
        forgetArrivedFiles(arrived);
        if (current()) {
            landing = { graph, ...reached(outcome.synced, sent), placed: outcome.placed };
            ready(graph);
        }
        return "added";
    }

    /**
     * Send the files just kept on this device. A refusal is heard when the note is in, never
     * thrown: the note is saved either way.
     */
    function sendStored(store: ReturnType<typeof shareFileStore> | null, count: number): Promise<QueuedUploads> {
        if (!store) return Promise.resolve(NOTHING_TO_SEND);
        return store.uploadQueued().catch((error: unknown): QueuedUploads => ({ sent: 0, waiting: count, refusal: error as Error }));
    }

    /** How far the share got: "synced" is said only when its files are on the server too. */
    function reached(noteSynced: boolean, sent: QueuedUploads): { state: LandingState; refusal?: string } {
        const state = noteSynced && sent.waiting === 0 ? "synced" : "unsynced";
        return { state, ...(sent.refusal ? { refusal: sent.refusal.message } : {}) };
    }

    /**
     * Stash the share for the workspace and open the graph. Files not stored yet go where the
     * workspace reads them, with the text as typed: the checkbox is put in front once their
     * references are known. With `storedText` the files are stored already and are references
     * in it, which the workspace takes as plain text.
     */
    async function handOver(graph: GraphRecord, arrived: Taken, { typed, task, filed, files }: Submitted, storedText?: string) {
        landing = { graph, state: "opening" };
        const filesId = storedText === undefined && files.length > 0 ? await keepSharedFiles(files) : undefined;
        stashPendingShare({
            graphId: graph.id,
            text: filesId ? typed.trim() : (storedText ?? shareNoteText(typed, task) ?? ""),
            createdAt: arrived.createdAt,
            truncated: arrived.truncated,
            ...(filed ? { under: filed } : {}),
            ...(filesId ? { filesId, ...(task ? { task } : {}) } : {}),
        });
        forgetArrivedFiles(arrived);
        void goto(graphUrl(graphAddressOf(graph)), { replace: true, state: chosenGraphState(graph) });
    }

    /**
     * Bring what says how an Add went onto the screen, once it is drawn. Add is at the foot of the
     * form and the panel that says where the note went is at the top of the page, so on a phone the
     * press that added the note is below what the panel needs of the screen. The page moves once, at
     * the press, and back to the line under Add if the Add then fails.
     */
    async function bringOntoScreen(what: () => HTMLElement | undefined) {
        await tick();
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        // Centred as far as the page allows: for the panel at the top of the page, that is the top of the page.
        what()?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    }

    /**
     * The note is in: the box empties, with no concept and no tick, for the next note, which is
     * written when its own Add is pressed. The box is not given the keyboard: on a phone the
     * keyboard would cover where the note went. The keyboard stays where it was. Add is disabled
     * while it writes, which drops the keyboard to the page, so Add takes it back. The graph's held
     * notes are read again, since the session may have moved the ones that were waiting.
     */
    function ready(graph: GraphRecord) {
        share = blankNote();
        text = "";
        pending.clear();
        filesMissing = false;
        asTask = false;
        under = null;
        textError = "";
        void shareNamesFor(graph).then((read) => {
            namesByGraph.set(graph.id, read);
            refreshNames += 1;
        });
        void tick().then(() => {
            if (document.activeElement === null || document.activeElement === document.body) addControl?.focus({ preventScroll: true });
        });
    }

    /** Raised when a graph's names are read again, so what shows them reads them again. */
    let refreshNames = $state(0);

    /** Open the graph at the note's day, with the note's line in view (`launch=note`). */
    async function openInJournal(graph: GraphRecord, placed: PlacedQuickNote) {
        cancelSyncWait?.abort();
        await landingDone;
        await goto(noteAddress(documentUrl(graphAddressOf(graph), placed.document), placed), { state: chosenGraphState(graph) });
    }

    /** The share's files are stored, or kept again for the workspace: the copy they arrived as can go. */
    function forgetArrivedFiles(arrived: Pick<Share, "filesId">) {
        if (arrived.filesId) void forgetSharedFiles(arrived.filesId).catch(() => {});
    }

    async function copy() {
        copyError = "";
        copied = false;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
        } catch {
            copyError = `Could not copy: ${THE_ASKER} refused clipboard access. Select the text above and copy it by hand.`;
        }
    }

    /**
     * Open the graph the note went to. The direct write's session is ended first - the wait for
     * the relay is cancelled and its engine disposed - so the workspace never builds a second
     * engine over the same cache while the first is still up. A note already saved is in the
     * outbox either way, and the workspace's engine ships it.
     */
    async function openGraph(graph: GraphRecord) {
        cancelSyncWait?.abort();
        await landingDone;
        await goto(graphUrl(graphAddressOf(graph)), { state: chosenGraphState(graph) });
    }

</script>

<svelte:head><title>{share || !settled ? "Quick note" : "Nothing was shared"} - EtherPK</title></svelte:head>

<div class="mx-auto max-w-xl space-y-5 sm:py-2" data-testid="share-target" data-mode={mode}>
    {#if !share}
        {#if settled}
            <header>
                <h1 class="text-2xl font-semibold text-(--gk-text-strong)">Nothing was shared</h1>
                <p class="mt-2 text-sm text-(--gk-text-muted)" data-testid="share-nothing">
                    Share text or a link to EtherPK from another app and it lands here, ready to go
                    into a graph's journal. There is nothing waiting at the moment.
                </p>
            </header>
            <div class="flex flex-wrap gap-2">
                <a href="/quick-note" class="gk-button">Create a quick note</a>
                <a href="/dashboard" class="gk-button">Go to Dashboard</a>
            </div>
        {/if}
    {:else}
        <h1 class="text-2xl font-semibold text-(--gk-text-strong)">Quick note</h1>

        {#if landing}
            <!-- Where the last note went, at the top of the page: a phone shows it there with the
                 keyboard down, whatever the form's height. The heading and the line under it keep
                 their height while empty, so the panel does not grow as the write reports progress. -->
            <section
                bind:this={landingPanel}
                class="space-y-3 rounded-xl border border-(--gk-border-strong) px-4 py-3"
                data-testid="share-landing"
                data-state={landing.state}
                data-placed={landing.placed ? "journal" : landing.state === "adding" || landing.state === "opening" ? undefined : "held"}
            >
                <div role="status" class="space-y-1">
                    <h2 class="flex min-h-6 items-start gap-2 text-base font-semibold text-(--gk-text-strong)">
                        {#if landing.placed}
                            <!-- A tick: the note is in the journal. A note held on this device is not there yet, and has none. -->
                            <span class="mt-0.5 inline-flex shrink-0 text-(--gk-text-success)" aria-hidden="true" data-testid="share-landing-tick">
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                {@html iconSvg("check", { size: 20 })}
                            </span>
                        {/if}
                        <span class="min-w-0 wrap-anywhere" data-testid="share-landing-heading">{panelHeading}</span>
                    </h2>
                    {#if landing.state !== "opening"}
                        <p class="min-h-5 text-sm text-(--gk-text-muted)" data-testid="share-landing-status">{statusLine}</p>
                    {/if}
                </div>
                {#if landing.state !== "opening" && landing.state !== "adding"}
                    <!-- Buttons rather than links: each ends the write's session before the
                         workspace opens over the same cache. -->
                    {#if landing.placed}
                        {@const placed = landing.placed}
                        <button type="button" data-testid="share-open-journal" onclick={() => void openInJournal(landing!.graph, placed)} class="gk-button">Open in journal</button>
                    {:else}
                        <button type="button" data-testid="share-open-graph" onclick={() => void openGraph(landing!.graph)} class="gk-button">Open graph</button>
                    {/if}
                {/if}
            </section>
        {/if}

        <div class="space-y-2">
            {#if share.truncated}
                <p
                    id="share-truncated"
                    class="text-sm text-(--gk-text-warning)"
                    data-testid="share-truncated"
                    role="status"
                >
                    Cut to the first {MAX_QUICK_NOTE_LENGTH.toLocaleString()} characters.
                </p>
            {/if}
            <!-- Grows with its text up to a screenful, then scrolls, so a shared article does not
                 push the controls off the bottom. A share's box is not focused on load: on a phone
                 the keyboard would cover Add. A note typed here starts in the box. -->
            <QuickNoteBox
                bind:this={box}
                bind:value={text}
                testid="share-text"
                label={mode === "quick-note" ? "New quick note" : "Text to add"}
                roomy
                readonly={readOnly}
                invalid={textError !== ""}
                {describedBy}
                maxlength={MAX_QUICK_NOTE_LENGTH}
                placeholder={pending.count > 0 || filesLoading ? "Add a caption (optional)" : "Create a quick note…"}
                concepts={names.concepts.length > 0 ? () => names.concepts : undefined}
                namesHint="Page names show once this graph is open."
                files={pending.shown}
                {filesLoading}
                onaddfiles={(files) => pending.add(files)}
                onremovefile={(id) => pending.remove(id)}
                oninput={onTextInput}
                onkey={onTextKey}
            />
            {#if share.filesLeftOut}
                <p class="text-sm text-(--gk-text-warning)" role="status" data-testid="share-files-left-out">
                    {leftOutMessage(share.filesLeftOut)}
                </p>
            {/if}
            {#if share.filesDropped}
                <p class="text-sm text-(--gk-text-warning)" role="status" data-testid="share-files-dropped">
                    The file did not arrive. Share it to EtherPK again.
                </p>
            {:else if filesMissing}
                <p class="text-sm text-(--gk-text-warning)" role="status" data-testid="share-files-missing">
                    The file is no longer waiting on this device. Share it to EtherPK again.
                </p>
            {/if}
            {#if textError}
                <p id="share-text-error" class="text-sm text-(--gk-text-danger)" data-testid="share-text-error">
                    {textError}
                </p>
            {/if}
        </div>

        {#if registryError}
            <p role="alert" class="text-sm text-(--gk-text-danger)" data-testid="share-registry-error">{registryError}</p>
        {:else if graphs === null}
            <!-- The registry is IndexedDB, read in a moment; nothing until it is, so the controls
                 appear once, below the box, and nothing on screen moves. -->
        {:else if graphs.length === 0}
            <div class="space-y-3" data-testid="share-no-graphs">
                <p class="text-sm text-(--gk-text-muted)">
                    A quick note goes into a graph's journal, and this device has no graphs yet. Copy the
                    text for now, or create a graph from the Dashboard.
                </p>
                <div class="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        data-testid="share-copy"
                        onclick={copy}
                        class="gk-button gk-button--primary"
                        >Copy text</button
                    >
                    <a
                        href="/dashboard"
                        data-testid="share-graphs-link"
                        class="gk-button"
                        >Go to Dashboard</a
                    >
                    {#if copied}
                        <span role="status" data-testid="share-copied" class="text-sm text-(--gk-text-muted)">Copied</span>
                    {/if}
                    {#if copyError}
                        <p role="alert" class="w-full text-sm text-(--gk-text-danger)">{copyError}</p>
                    {/if}
                </div>
            </div>
        {:else}
            <form
                class="space-y-4"
                novalidate
                onsubmit={(event) => {
                    event.preventDefault();
                    add();
                }}
            >
                {#if graphs.length > 1}
                    <!-- Each row is its own rounded box, so its border and focus outline follow
                         its corners; one clipped list drew a square ring over them. -->
                    <fieldset class="space-y-2" disabled={readOnly}>
                        <legend class="mb-2 text-sm font-medium text-(--gk-text-muted)">Graph</legend>
                        {#each graphs as graph (graph.id)}
                            <label
                                data-testid="share-graph"
                                data-graph-id={graph.id}
                                class="flex cursor-pointer items-center gap-3 rounded-xl border border-(--gk-border-strong) px-4 py-3 [-webkit-tap-highlight-color:transparent] hover:bg-(--gk-surface-1) has-checked:border-(--gk-accent) has-checked:bg-(--gk-selection) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--gk-accent)"
                            >
                                <input
                                    type="radio"
                                    name="share-graph"
                                    value={graph.id}
                                    bind:group={selectedId}
                                    onchange={() => {
                                        // Another graph's names and favourites are other concepts.
                                        under = null;
                                        warm(graph);
                                    }}
                                    class="gk-checkbox"
                                />
                                <span class="min-w-0 flex-1 truncate text-sm font-medium text-(--gk-text-strong)"
                                    >{graph.name}</span
                                >
                                <span
                                    class="shrink-0 rounded-full bg-(--gk-surface-2) px-2 py-0.5 text-sm text-(--gk-text-muted)"
                                    data-testid="share-graph-tag">{backendTag(graph)}</span
                                >
                            </label>
                        {/each}
                    </fieldset>
                {:else}
                    <p class="text-sm text-(--gk-text-muted)" data-testid="share-destination">
                        Goes to <span class="font-medium text-(--gk-text-strong)">{graphs[0].name}</span>
                    </p>
                {/if}

                {#if shared}
                    <p class="gk-hint m-0" data-testid="share-shared">Notes go in today's journal, which every member of this graph can read.</p>
                {/if}

                <QuickNoteConcept
                    bind:value={under}
                    index={pageNames}
                    favourites={names.fileUnder}
                    testid="share-concept"
                    roomy
                    hint={names.concepts.length > 0
                        ? "The note goes in today's journal, under a block linking this concept. The names come from this device's copy of the graph."
                        : "The note goes in today's journal, under a block linking this concept. This device holds no names for the graph, so type the concept's name."}
                />

                <label
                    class="flex w-fit cursor-pointer items-center gap-3 py-1 [-webkit-tap-highlight-color:transparent] pointer-coarse:min-h-11"
                >
                    <input
                        type="checkbox"
                        bind:checked={asTask}
                        disabled={readOnly}
                        data-testid="share-task"
                        class="gk-checkbox"
                    />
                    <span class="text-sm text-(--gk-text-strong)">Add as task</span>
                </label>

                <button
                    bind:this={addControl}
                    type="submit"
                    data-testid="share-add"
                    disabled={readOnly}
                    aria-busy={landing?.state === "adding"}
                    class="gk-button gk-button--primary w-full sm:w-auto"
                    >Add</button
                >
                {#if addError}
                    <p bind:this={addErrorLine} role="alert" class="text-sm text-(--gk-text-danger)" data-testid="share-add-error">{addError}</p>
                {/if}
            </form>

            <QuickNotePending notes={held} testid="share-pending" />
        {/if}
    {/if}
</div>
