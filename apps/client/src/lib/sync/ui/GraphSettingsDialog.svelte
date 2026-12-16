<script lang="ts">
    /**
     * The one **Settings and Extensions** modal, in three areas: **Settings**, in up to eight
     * section tabs (below), **Extensions**, an area of its own because what extensions offer
     * there will grow (ADR 0121), and **Install**, installing EtherPK on this device. The address
     * names a section, `extensions` or `install` (`tab`), so every entry point and the browser's
     * history work as they did when Extensions was a section.
     *
     * - **General** — the graph name and the shared [[Graph Settings]] (ADR 0031). Both live in
     *   the encrypted root-doc meta map: the name is canonical (any member may rename — it renames
     *   for everyone), the settings are graph-scoped, mirroring the filesystem settings page. The
     *   graph id is shown because names are user-chosen and not unique. At its foot, where the
     *   deployment counts usage statistics, the person's own switch for them (ADR 0187). Every
     *   setting here applies as it changes: a text field when it is left or Enter is pressed in it,
     *   anything else at once. A line under the tab says how the last change went, and a value
     *   that is not one is refused at its field (`general-settings.ts`).
     * - **Spelling** — whether this device checks spelling, the graph's Spelling Languages on this
     *   device, and its shared Graph Dictionary (ADR 0095). Applied as changed, like the next tab.
     * - **Protected Documents** — the per-device lock timings and this device's key affordances.
     * - **Mirror** — synced graphs only: the [[Local Mirror]] (ADR 0008), a plain-Markdown copy in
     *   a folder on this device. It moved here from a toolbar button, which the mobile chrome had
     *   no room for and which showed "Mirroring" with nothing to say where or what that meant.
     * - **Publish** — the graph's [[Publication]]s, their themes and includes, and where each is
     *   published on this device (ADR 0082).
     * - **Maintenance** — rebuild the index, read the storage footprint,
     *   and scan for formatting issues (ADR 0109), with a diff to approve for each fix.
     *
     * The last tab is deliberately NOT called "Graph": nothing in it is graph content. The
     * [[Derived Index]] is browser-private and never synced, and both controls are actions rather
     * than settings — whereas the General tab holds the actual Graph Settings, which do travel in
     * an [[Export]]. Naming it "Graph" would invert the glossary.
     */
    import { ANOTHER_TAB, THIS_PLACE } from "#lib/native/place.js";
    import { onMount } from "svelte";
    import { formatBytes } from "@appsoftwareltd/etherpk-shared";
    import { type GraphSettings } from "#lib/storage/index.js";
    import InstallSteps from "#lib/install/InstallSteps.svelte";
    import DefaultAppSetting from "#lib/native/DefaultAppSetting.svelte";
    import { DEFAULT_CONTENT_WIDTH, DEFAULT_IMAGE_DISPLAY_SIZE, MAX_RECENT_COUNT, MIN_RECENT_COUNT } from "#lib/storage/fs/graph-settings.js";
    import { generalFields, readGeneralFields, sameGeneral, type GeneralField, type GeneralFields, type GeneralSaved } from "./general-settings";
    import { oneAtATime } from "./one-at-a-time";
    import VersionHistorySettings from "./VersionHistorySettings.svelte";
    import type { VersionHistory } from "#lib/sync/version-history/version-history.js";
    import FormattingSection from "#lib/document/formatting/ui/FormattingSection.svelte";
    import DuplicateNamesSection from "./DuplicateNamesSection.svelte";
    import type { DuplicateNamesSession } from "./duplicate-names-session.svelte";
    import type { FormattingSectionProps } from "#lib/document/formatting/ui/formatting-section.js";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import ProtectionSettingsTab from "#lib/document/protection/ui/ProtectionSettingsTab.svelte";
    import SpellingSettingsTab from "#lib/document/spelling/ui/SpellingSettingsTab.svelte";
    import UsageStatisticsSetting from "#lib/telemetry/ui/UsageStatisticsSetting.svelte";
    import PrimarySidebarSetting from "#lib/layout/renderers/PrimarySidebarSetting.svelte";
    import TabLimitSetting from "#lib/layout/renderers/TabLimitSetting.svelte";
    import ResetWorkspaceSetting from "#lib/layout/renderers/ResetWorkspaceSetting.svelte";
    import { usageStatistics } from "#lib/telemetry/usage-statistics-device.js";
    import ExtensionsSettingsTab from "#lib/extensions/ExtensionsSettingsTab.svelte";
    import type { ExtensionDirectory } from "#lib/extensions/directory.js";
    import type { InstalledSync } from "#lib/extensions/installed-sync.js";
    import type { ExtensionHost } from "#lib/extensions/host.js";
    import type { SpellingTabProps } from "#lib/document/spelling/ui/spelling-tab.js";
    import type { ProtectionTabProps } from "#lib/document/protection/ui/protection-tab.js";
    import {
        BOTH_EXCLUDED_NOTE,
        EXCLUDE_FROM_EXPORT_HINT,
        EXCLUDE_FROM_EXPORT_LABEL,
        EXCLUDE_FROM_MIRROR_HINT,
        EXCLUDE_FROM_MIRROR_LABEL,
        describeExcludedProtected,
        describeExportEstimate,
        type MirrorTabProps,
    } from "./mirror-tab";
    import type { TemplateEntry } from "#lib/document/index-db.js";
    import type { PublishTabProps } from "./publish-tab";
    import PublishSettingsTab from "./PublishSettingsTab.svelte";
    import { PRESENCE_PALETTE } from "#lib/sync/presence-identity.js";
    import type { AgentsTabProps } from "./agents-tab";
    import AgentsMcpTab from "./AgentsMcpTab.svelte";
    import AgentsSettingsTabs from "#lib/extensions/AgentsSettingsTabs.svelte";
    import { MIRROR_PHASE_LABELS } from "#lib/storage/synced/local-mirror.js";

    let {
        graphId,
        name,
        settings,
        storageInfo = null,
        versionHistory = null,
        graphOwner = false,
        onstoragechanged,
        indexPersisted = null,
        indexPersistenceBlocked = undefined,
        indexProgress = null,
        onrebuildindex = null,
        nameHelp = "Changes the graph name for all members.",
        onshare = null,
        protection = null,
        spelling = null,
        mirror = null,
        agents = null,
        agentsSubTab,
        publish = null,
        folderPath = null,
        formatting = null,
        duplicateNames = null,
        extensions = null,
        extensionDirectory = null,
        installedSync = null,
        templates = null,
        tab = undefined,
        onchangetab = undefined,
        onresetworkspace = null,
        onsave,
        onclose,
    }: {
        graphId: string;
        name: string;
        settings: GraphSettings;
        /** Storage Footprint figures (synced graphs, ADR 0033); null hides the line. */
        storageInfo?: { docBytes: number; assetBytes: number; versionBytes?: number; deletedAssetBytes?: number } | null;
        /** The open synced graph's Version History (ADR 0184); null where there is none. */
        versionHistory?: VersionHistory | null;
        /** Whether this account owns the graph: only the Owner removes all of its history. */
        graphOwner?: boolean;
        /** What the graph keeps changed (history removed): read the storage figures again. */
        onstoragechanged?: () => void;
        /**
         * Whether this browser can keep the [[Derived Index]] between visits (ADR 0041 §4).
         * Null hides the line; false is where the once-per-device notice sends anyone who
         * wants to check what it meant.
         */
        indexPersisted?: boolean | null;
        /** A held index is temporary and should not be described as unsupported storage. */
        indexPersistenceBlocked?: "held" | "unsupported";
        /** How far a running rebuild has got, for the button's label; null when nothing is known. */
        indexProgress?: { done: number; total: number } | null;
        /**
         * Discard and re-derive the [[Derived Index]] from the documents; null hides the button
         * (no open graph). Resolves once the rebuilt generation is live.
         */
        onrebuildindex?: (() => Promise<void>) | null;
        /** Backend-aware copy under the name field (a filesystem rename is display-only). */
        nameHelp?: string;
        /**
         * Share tab: open the invite dialog for this graph. Null hides the tab: a graph in a
         * folder, a Player, or the dialog opened outside an open graph.
         */
        onshare?: (() => void) | null;
        /** Protection tab. Null hides the tab entirely (dialog opened outside an open graph). */
        protection?: ProtectionTabProps | null;
        /** The Spelling tab (ADR 0095); null outside an open graph, where there is nothing to check. */
        spelling?: SpellingTabProps | null;
        /** Mirror tab. Null hides it: a Folder graph, or the dialog opened outside an open graph. */
        mirror?: MirrorTabProps | null;
        /** Agents tab (ADR 0070, ADR 0072). Null hides it: the dialog opened outside an open graph. */
        agents?: AgentsTabProps | null;
        /** The Agents sub-tab to open on: an extension's id. The MCP Server when absent. */
        agentsSubTab?: string;
        /** Publish tab (ADR 0082). Null hides it: the dialog opened outside an open graph. */
        publish?: PublishTabProps | null;
        /**
         * The graph folder's path on this device (folder-path.ts): the remembered value, blank
         * for none, and the folder's leaf name for the hint. Null hides the field: a Server
         * graph, or the dialog opened outside an open graph. Saved with the General tab, but
         * per device - the result carries it separately from the shared settings.
         */
        folderPath?: { path: string; folderName: string } | null;
        /**
         * The Formatting Scan (ADR 0109) in the Maintenance tab. Null hides it: the dialog opened
         * outside an open graph, or the phone layout, where the section is not offered.
         */
        formatting?: FormattingSectionProps | null;
        /**
         * The [[Duplicate Name]] review (ADR 0157), at the top of the Maintenance tab, on the phone
         * layout too. Null hides it: a Folder graph, or the dialog opened outside an open graph.
         */
        duplicateNames?: DuplicateNamesSession | null;
        /**
         * The Extensions tab (ADR 0121): the open graph's extension host. Null hides it, outside
         * an open graph, as the other tabs about this device are.
         */
        extensions?: ExtensionHost | null;
        /** The Extension Directory (ADR 0123), listed on the Extensions tab. Null lists none. */
        extensionDirectory?: ExtensionDirectory | null;
        /** Keeping the person's Extension Directory extensions in step on this device, for what it reports. */
        installedSync?: InstalledSync | null;
        /**
         * The graph's [[Template]]s, for the Journal Template field (ADR 0145): the index's answer,
         * asked once when the dialog opens. Null hides the field, outside an open graph.
         */
        templates?: (() => Promise<readonly TemplateEntry[]>) | null;
        /**
         * The tab to be on: the one the address names while the workspace hosts this dialog
         * (ADR 0023, 2026-09-20), which is the tab an entry point asked for, else the one this
         * graph's Settings was last on (remembered per device, 2026-09-19). Followed while open,
         * so the Publish chord or a history step can move an open dialog to another tab.
         * Omitted, or not offered for this graph, lands on General.
         */
        tab?: "general" | "share" | "spelling" | "protection" | "mirror" | "agents" | "publish" | "extensions" | "install" | "maintenance";
        /**
         * The tab the dialog is on changed: the user picked one (click or arrow keys), or the
         * tab asked for is not offered on this graph and it opened on General instead. The
         * workspace remembers it and keeps the address honest.
         */
        onchangetab?: (tab: "general" | "share" | "spelling" | "protection" | "mirror" | "agents" | "publish" | "extensions" | "install" | "maintenance") => void;
        /** Reset workspace, already confirmed; null hides it (the dialog opened outside an open graph). */
        onresetworkspace?: (() => void) | null;
        /**
         * Save the General tab, after each change. The dialog stays open. Resolves once written, or
         * rejects, which the tab says under its fields. Called one at a time, in the order of the
         * changes, so a later change is never written under an earlier one.
         */
        onsave: (result: { name: string; settings: GraphSettings; folderPath?: string }) => Promise<void> | void;
        onclose: () => void;
    } = $props();

    /** The Storage tools exist only inside an open graph; the /dashboard picker opens this dialog too. */
    const showStorage = $derived(
        storageInfo !== null || indexPersisted !== null || versionHistory !== null,
    );
    const showTools = $derived(showStorage || formatting !== null || duplicateNames !== null);

    let rebuilding = $state(false);
    let rebuilt = $state(false);
    let rebuildError = $state<string | null>(null);

    async function rebuildIndex() {
        if (!onrebuildindex || rebuilding) return;
        rebuilding = true;
        rebuilt = false;
        rebuildError = null;
        try {
            await onrebuildindex();
            rebuilt = true;
        } catch (e) {
            rebuildError = `Rebuild failed: ${(e as Error).message}`;
        } finally {
            rebuilding = false;
        }
    }

    type Tab = "general" | "share" | "spelling" | "protection" | "mirror" | "agents" | "publish" | "extensions" | "install" | "maintenance";
    const tabs = $derived(
        [
            { id: "general" as const, label: "General", shown: true },
            { id: "share" as const, label: "Share", shown: onshare !== null },
            { id: "spelling" as const, label: "Spelling", shown: spelling !== null },
            {
                id: "protection" as const,
                label: "Protected Documents",
                shown: protection !== null,
            },
            {
                id: "mirror" as const,
                label: "Mirror and Export",
                shown: mirror !== null,
            },
            { id: "agents" as const, label: "Agents", shown: agents !== null },
            { id: "publish" as const, label: "Publish", shown: publish !== null },
            {
                id: "maintenance" as const,
                label: "Maintenance",
                shown: showTools,
            },
        ].filter((t) => t.shown),
    );
    // The Mirror dot in the toolbar opens this dialog to say something about the mirror, so it
    // has to land on that tab; arriving on General with no hint would be a dead end. A tab this
    // graph does not offer (Mirror on a Folder graph, a stale address) falls back to General
    // rather than an empty panel. Derived, not seeded once: the workspace moves an open dialog
    // by changing the prop, and a pick here is an assignment the next prop change overrides.
    let activeTab = $derived<Tab>(
        tab && (tab === "extensions" ? extensions !== null : tab === "install" || tabs.some((t) => t.id === tab)) ? tab : "general",
    );

    /**
     * The dialog's areas: Settings, holding the sections above, Extensions, and Install, which
     * installs EtherPK on this device. Extensions and Install are each an area with one panel, so
     * the area and the tab share an id.
     */
    type Area = "settings" | "extensions" | "install";
    const areas = $derived(
        [
            { id: "settings" as const, label: "Settings", shown: true },
            { id: "extensions" as const, label: "Extensions", shown: extensions !== null },
            { id: "install" as const, label: "Install", shown: true },
        ].filter((a) => a.shown),
    );
    const isAreaTab = (t: Tab): t is "extensions" | "install" => t === "extensions" || t === "install";
    const area = $derived<Area>(isAreaTab(activeTab) ? activeTab : "settings");

    /**
     * The section shown last, so going back to Settings from another area lands where the person
     * left it. Recorded as a section is chosen, and seeded with the one the dialog opened on. Read
     * only when the area changes, so it is a plain variable, not state.
     */
    // svelte-ignore state_referenced_locally
    let lastSection: Tab = isAreaTab(activeTab) ? "general" : activeTab;

    function selectArea(next: Area) {
        if (next === "settings") selectTab(isAreaTab(activeTab) ? lastSection : activeTab);
        else selectTab(next);
    }

    /** Left/Right/Home/End between the areas, moving focus with the selection (ARIA tabs). */
    function onAreaKeydown(event: KeyboardEvent) {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const index = areas.findIndex((a) => a.id === area);
        const next =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? areas.length - 1
                  : (index + (event.key === "ArrowRight" ? 1 : -1) + areas.length) % areas.length;
        selectArea(areas[next].id);
        (event.currentTarget as HTMLElement)
            .closest('[role="tablist"]')
            ?.querySelector<HTMLElement>(`#${CSS.escape(`${uid}-area-${areas[next].id}`)}`)
            ?.focus();
    }

    // Opened on a tab other than the one asked for (the fallback above): say so once, so the
    // workspace can remember General and correct an address that named the other one.
    onMount(() => {
        if (activeTab !== tab) onchangetab?.(activeTab);
        // The tab it opened on is shown too (ADR 0187); a pick after this is counted in selectTab.
        usageStatistics().record({ name: `settings.${activeTab}` });
    });

    /** A tab the user chose, as opposed to the one the dialog was asked to be on. */
    function selectTab(next: Tab) {
        usageStatistics().record({ name: `settings.${next}` });
        if (!isAreaTab(next)) lastSection = next;
        activeTab = next;
        onchangetab?.(next);
    }

    /**
     * How long ago the folder was last known to match the graph. The whole point of a backup is
     * being able to answer that, and a timestamp nobody can read at a glance does not.
     */
    function agoText(at: number | undefined): string {
        if (!at) return "not yet";
        const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
        if (seconds < 60) return "just now";
        const minutes = Math.round(seconds / 60);
        if (minutes < 60)
            return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
        const hours = Math.round(minutes / 60);
        if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
        const days = Math.round(hours / 24);
        return `${days} day${days === 1 ? "" : "s"} ago`;
    }

    const uid = $props.id();

    /** Left/Right/Home/End across the strip, moving focus with the selection (ARIA tabs). */
    function onTabKeydown(event: KeyboardEvent) {
        const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const index = tabs.findIndex((t) => t.id === activeTab);
        const next =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? tabs.length - 1
                  : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                    tabs.length;
        selectTab(tabs[next].id);
        // The handler sits on each TAB, not the tablist: a tablist is not focusable, so a keydown
        // handler on it would be unreachable by keyboard (and svelte-check says so).
        (event.currentTarget as HTMLElement)
            .closest('[role="tablist"]')
            ?.querySelector<HTMLElement>(`#${CSS.escape(`${uid}-tab-${activeTab}`)}`)
            ?.focus();
    }

    let open = $state(true);
    /**
     * The General tab as last written (or being written): what each change is read over, so a field
     * left as it was keeps its saved value. The dialog is mounted fresh per open, so its props are
     * where it starts.
     */
    // svelte-ignore state_referenced_locally
    let saved = $state.raw<GeneralSaved>({ name, settings, ...(folderPath ? { folderPath: folderPath.path } : {}) });
    // svelte-ignore state_referenced_locally
    const initial = generalFields(saved);
    let draftName = $state(initial.name);
    // Seeded with the effective values, so an untouched graph shows the 800 it actually uploads at
    // and the width its text keeps to.
    let displaySize = $state(initial.displaySize);
    let contentWidth = $state(initial.contentWidth);
    let codeLanguage = $state(initial.codeLanguage);
    /** A number field's value: a number, or nothing (null or undefined) while it is empty. */
    let recentCount = $state<number | null | undefined>(typeof initial.recentCount === "number" ? initial.recentCount : null);
    /**
     * The toolbar colour, or null for the theme's own surface. A colour input cannot be blank,
     * so "no colour" is a state of its own rather than a value of the input: the input shows a
     * neutral stand-in while null, and picking anything sets it. The stand-in is deliberately
     * not the theme colour (the dialog does not know which theme is on) - it is never saved.
     */
    let toolbarColor = $state<string | null>(initial.toolbarColor);
    const TOOLBAR_COLOR_STAND_IN = "#e5e5e5";
    let draftFolderPath = $state(initial.folderPath ?? "");
    let journalTemplate = $state(initial.journalTemplate);
    /** The graph's Templates once the index has answered; null until then. */
    let templateList = $state.raw<readonly TemplateEntry[] | null>(null);
    /** The setting names a page that is not among the graph's Templates: new days open empty. */
    const journalTemplateMissing = $derived(
        templateList !== null &&
            journalTemplate !== "" &&
            !templateList.some((entry) => entry.concept.toLowerCase() === journalTemplate.toLowerCase()),
    );
    onMount(() => {
        if (!templates) return;
        templates().then(
            (list) => {
                templateList = list;
                // The setting matches a name without regard to case; the select needs the exact one.
                const match = list.find((entry) => entry.concept.toLowerCase() === journalTemplate.toLowerCase());
                if (match) journalTemplate = match.concept;
            },
            () => (templateList = []),
        );
    });

    /** The message for each field that holds no value, said under it. */
    let fieldErrors = $state<Partial<Record<GeneralField, string>>>({});

    /** The fields as they stand. */
    function currentFields(): GeneralFields {
        return {
            name: draftName,
            displaySize,
            contentWidth,
            codeLanguage,
            recentCount: typeof recentCount === "number" ? recentCount : "",
            journalTemplate,
            toolbarColor,
            ...(folderPath ? { folderPath: draftFolderPath } : {}),
        };
    }

    /** Show `value` in `field`. */
    function setField(field: keyof GeneralFields, value: GeneralFields[keyof GeneralFields]): void {
        if (field === "name") draftName = String(value);
        else if (field === "displaySize") displaySize = String(value);
        else if (field === "contentWidth") contentWidth = String(value);
        else if (field === "codeLanguage") codeLanguage = String(value);
        else if (field === "recentCount") recentCount = typeof value === "number" ? value : null;
        else if (field === "journalTemplate") journalTemplate = String(value);
        else if (field === "toolbarColor") toolbarColor = value === null ? null : String(value);
        else draftFolderPath = String(value);
    }

    /**
     * Read the fields after a change and save what they now hold. A field that holds a value shows it
     * as saved (`640X480` becomes `640x480`); one that does not keeps what was typed, to be put
     * right, and says why under it.
     */
    function commit(): void {
        const read = readGeneralFields(currentFields(), saved);
        fieldErrors = read.errors;
        const shown = generalFields(read.saved);
        for (const field of Object.keys(shown) as (keyof GeneralFields)[]) {
            if (!(field in read.errors)) setField(field, shown[field]);
        }
        if (sameGeneral(read.saved, saved)) return;
        saved = read.saved;
        void persist(read.saved);
    }

    /**
     * A field once refused is checked again as it is typed in, so its message goes as soon as what
     * it holds is a value. Nothing is saved until the field is left.
     */
    function recheck(): void {
        if (Object.keys(fieldErrors).length > 0) fieldErrors = readGeneralFields(currentFields(), saved).errors;
    }

    /**
     * Escape in a field that differs from what is saved puts the saved value back, and the dialog
     * stays open; with nothing to put back, Escape closes the dialog as it always does.
     */
    function revertOnEscape(field: keyof GeneralFields) {
        return (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            const was = generalFields(saved)[field];
            if (currentFields()[field] === was && !(field in fieldErrors)) return;
            event.preventDefault();
            setField(field, was);
            const { [field as GeneralField]: _gone, ...rest } = fieldErrors;
            fieldErrors = rest;
        };
    }

    /** How the last change went. "Saving…" shows only once a write has taken a moment, so a quick one never flashes it. */
    let saveState = $state<"idle" | "saving" | "saved" | "failed">("idle");
    let savingShown = $state(false);
    const SAVING_DELAY_MS = 300;
    /** The writes, one after another in the order the changes were made, so the last change is the last written. */
    const write = oneAtATime((next: GeneralSaved) =>
        onsave({ name: next.name, settings: next.settings, ...(next.folderPath !== undefined ? { folderPath: next.folderPath } : {}) }),
    );
    let lastWrite = 0;

    function persist(next: GeneralSaved): Promise<void> {
        const mine = ++lastWrite;
        saveState = "saving";
        savingShown = false;
        const timer = setTimeout(() => (savingShown = mine === lastWrite), SAVING_DELAY_MS);
        return write(next).then(
            () => {
                clearTimeout(timer);
                // Only the latest change speaks: it holds every field, so it is the one that counts.
                if (mine === lastWrite) saveState = "saved";
            },
            (cause: unknown) => {
                clearTimeout(timer);
                console.warn("[settings] could not save the graph settings", cause);
                if (mine === lastWrite) saveState = "failed";
            },
        );
    }

    function close() {
        open = false;
        onclose();
    }
</script>

<!-- Wide: four tabs and a form with help text under every field were cramped at the prompt
     width, and the Maintenance tools wrapped their result lines. A phone is unaffected. -->
<Modal
    {open}
    title="Settings and Extensions"
    size="xl"
    placement="top"
    onclose={close}
    onsubmit={commit}
    closeOnBack={false}
>
    {#snippet body()}
        {#if areas.length > 1}
            <!--
                The two areas, above the sections: a segmented switch rather than a second strip of
                underlined tabs, so the two levels never read as one row. ARIA tabs, as the strip
                below is: one Tab stop, and the arrow keys move between them.
            -->
            <div
                class="mb-4 inline-flex gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-white/10"
                role="tablist"
                aria-label="Settings, Extensions and Install"
            >
                {#each areas as entry (entry.id)}
                    <button
                        type="button"
                        role="tab"
                        id="{uid}-area-{entry.id}"
                        aria-selected={area === entry.id}
                        aria-controls="{uid}-area-panel"
                        tabindex={area === entry.id ? 0 : -1}
                        data-testid="settings-area-{entry.id}"
                        onclick={() => selectArea(entry.id)}
                        onkeydown={onAreaKeydown}
                        class="rounded-md px-4 py-1.5 text-sm font-semibold transition-colors pointer-coarse:min-h-11 {area ===
                        entry.id
                            ? 'bg-white text-neutral-950 shadow-sm dark:bg-white/15 dark:text-neutral-100'
                            : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100'}"
                        >{entry.label}</button
                    >
                {/each}
            </div>
        {/if}

        <div
            id="{uid}-area-panel"
            role={areas.length > 1 ? "tabpanel" : undefined}
            aria-labelledby={areas.length > 1 ? `${uid}-area-${area}` : undefined}
            class="space-y-4"
        >
        {#if area === "settings" && tabs.length > 1}
            <!--
                Below the md breakpoint the strip does not fit: six tabs at phone width scrolled
                the whole dialog sideways. A native select stands in there, the strip above it.
                The options paint their own theme surface - a browser's popup list does not
                inherit the select's dark background, and white options under a dark dialog is a
                thing that has been missed before.
            -->
            <label class="block md:hidden">
                <span class="sr-only">Settings section</span>
                <select
                    value={activeTab}
                    onchange={(event) => selectTab(event.currentTarget.value as Tab)}
                    class="gk-select w-full"
                    data-testid="settings-tab-select"
                >
                    {#each tabs as entry (entry.id)}
                        <option
                            value={entry.id}
                            class="bg-white text-neutral-950 dark:bg-(--gk-surface-1) dark:text-neutral-100"
                            >{entry.label}</option
                        >
                    {/each}
                </select>
            </label>
            <!--
                Real tab semantics, not just the roles. Declaring role="tab" while leaving arrow
                keys unimplemented is worse than plain buttons: it announces a keyboard contract to
                a screen-reader user that the widget does not honour. Roving tabindex keeps the
                strip a single Tab stop, and Left/Right/Home/End move between them.
            -->
            <div
                class="-mt-1 hidden gap-1 border-b border-neutral-100 md:flex dark:border-neutral-800"
                role="tablist"
                aria-label="Settings sections"
            >
                {#each tabs as entry (entry.id)}
                    <button
                        type="button"
                        role="tab"
                        id="{uid}-tab-{entry.id}"
                        aria-selected={activeTab === entry.id}
                        aria-controls="{uid}-panel"
                        tabindex={activeTab === entry.id ? 0 : -1}
                        data-testid="settings-tab-{entry.id}"
                        onclick={() => selectTab(entry.id)}
                        onkeydown={onTabKeydown}
                        class="-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors {activeTab ===
                        entry.id
                            ? 'border-neutral-900 dark:border-neutral-100 text-neutral-950 dark:text-neutral-100'
                            : 'border-transparent text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-300'}"
                        >{entry.label}</button
                    >
                {/each}
            </div>
        {/if}

        <div
            id="{uid}-panel"
            role={area === "settings" && tabs.length > 1 ? "tabpanel" : undefined}
            aria-labelledby={area === "settings" && tabs.length > 1 ? `${uid}-tab-${activeTab}` : undefined}
            class="space-y-4"
        >
            {#snippet mirrorList(
                testId: string,
                summary: string,
                names: string[],
                warn: boolean,
            )}
                <div
                    class="text-sm {warn
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-neutral-600 dark:text-neutral-400'}"
                >
                    <details data-testid={testId}>
                        <summary class="cursor-pointer">{summary}</summary>
                        <ul
                            data-testid="{testId}-names"
                            class="mt-2 max-h-40 overflow-y-auto rounded-md border border-neutral-900/10 dark:border-neutral-100/15 p-2 font-mono text-sm"
                        >
                            <!-- Keyed on position as well as name: two documents can hold the same dangling
                     link, and a repeated key would throw where a plain list would simply show both. -->
                            {#each names as name, index (`${index}:${name}`)}
                                <li class="truncate" title={name}>{name}</li>
                            {/each}
                        </ul>
                    </details>
                </div>
            {/snippet}

            {#if activeTab === "spelling" && spelling}
                <SpellingSettingsTab {...spelling} />
            {:else if activeTab === "protection" && protection}
                <ProtectionSettingsTab {...protection} />
            {:else if activeTab === "extensions" && extensions}
                <!-- Each switch applies at once and is per device. -->
                <ExtensionsSettingsTab host={extensions} directory={extensionDirectory} {installedSync} />
            {:else if activeTab === "share" && onshare}
                <!-- One action, which opens the invite dialog the Dashboard opens. The roster
                     stays on the graph's card there, so this panel says where it is. -->
                <div class="space-y-3" data-testid="graph-share">
                    <h3 class="text-sm font-medium text-neutral-500 dark:text-neutral-400">Share this graph</h3>
                    <p class="text-sm text-neutral-600 dark:text-neutral-400">
                        Invite someone to this graph as a Player. You both edit it, and each
                        other's changes appear as they are typed.
                    </p>
                    <button
                        type="button"
                        onclick={onshare}
                        data-testid="graph-share-invite"
                        class="gk-button gk-button--primary"
                        >Share this graph…</button
                    >
                    <p class="text-sm text-neutral-600 dark:text-neutral-400">
                        The graph's card on the
                        <a href="/dashboard" class="gk-link">Dashboard</a>
                        lists its Players and the invites not yet accepted.
                    </p>
                </div>
            {:else if activeTab === "install"}
                <!-- Per device, not per graph: it sits in this dialog because an installed app is
                     what stops a phone's browser clearing the graph data kept here, and this is
                     where someone looks when a graph is slow to open or has gone missing on a
                     device. The same steps as the Install dialog. -->
                <div class="space-y-2" data-testid="app-install">
                    <h3 class="text-sm font-medium text-neutral-500 dark:text-neutral-400">Install on this device</h3>
                    <InstallSteps />
                    <!-- In a Native App: whether markdown files open in it (ADR 0234). Nothing in a browser. -->
                    <DefaultAppSetting />
                </div>
            {:else if activeTab === "publish" && publish}
                <!-- Each publication card has a Save of its own: its fields only make sense together,
                 and it writes a page. The folder is per device. -->
                <PublishSettingsTab {...publish} />
            {:else if activeTab === "mirror" && mirror}
                {@const exportGraph = mirror.exportGraph}
                <!-- Nothing here is a setting: choosing a folder starts the mirror at once. -->
                <div class="space-y-3" data-testid="mirror-tab">
                    <p class="text-sm text-neutral-600 dark:text-neutral-400">
                        A Local Mirror keeps a plain Markdown copy of this graph
                        in a folder you choose, updated as you edit. It is
                        one-way - EtherPK writes to the folder and never reads
                        from it - so it is a readable backup you own, not a
                        second place to edit.
                    </p>
                    <!-- The one setting on this tab (ADR 0216). It applies as it is ticked, like the
                         tab's buttons, so the footer still offers Done. Drawn above each state's
                         buttons, and before a folder is chosen too, so the first pass never
                         writes the files. -->
                    {#snippet mirrorExclusion(checked: boolean, onchange: (exclude: boolean) => void)}
                        <div class="grid gap-1.5">
                            <label class="flex items-start gap-2 text-sm text-(--gk-text-strong)">
                                <input
                                    type="checkbox"
                                    class="gk-checkbox mt-0.5"
                                    {checked}
                                    aria-describedby="mirror-exclude-protected-hint"
                                    data-testid="mirror-exclude-protected"
                                    onchange={(event) => onchange(event.currentTarget.checked)}
                                />
                                <span>{EXCLUDE_FROM_MIRROR_LABEL}</span>
                            </label>
                            <p class="gk-hint" id="mirror-exclude-protected-hint">{EXCLUDE_FROM_MIRROR_HINT}</p>
                        </div>
                    {/snippet}
                    {#if mirror.heldElsewhere && !mirror.status}
                        <p
                            role="status"
                            class="text-sm text-neutral-950 dark:text-neutral-100"
                            data-testid="mirror-held-elsewhere"
                        >
                            {ANOTHER_TAB} is mirroring this graph.
                            Only one tab writes to the folder at a time - this
                            one takes over by itself if that tab closes.
                        </p>
                        {@render mirrorExclusion(mirror.excludeProtected, mirror.onexcludeprotected)}
                        <div class="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onclick={mirror.onstop}
                                data-testid="mirror-stop"
                                class="gk-button"
                                >Stop mirroring</button
                            >
                        </div>
                    {:else if mirror.status}
                        <p
                            role="status"
                            class="text-sm text-neutral-950 dark:text-neutral-100"
                            data-testid="mirror-status"
                        >
                            {#if mirror.status.paused}
                                Mirroring to <strong
                                    >{mirror.status.folder}</strong
                                >
                                has stopped.
                                {mirror.status.paused.message}
                            {:else if mirror.status.syncing}
                                Writing to <strong
                                    >{mirror.status.folder}</strong
                                >.
                                {#if mirror.status.pass && mirror.status.pass.progress.total > 0}
                                    {MIRROR_PHASE_LABELS[
                                        mirror.status.pass.progress.phase
                                    ]}:
                                    {mirror.status.pass.progress.done} of {mirror
                                        .status.pass.progress.total}.
                                {:else}
                                    Checking what has changed.
                                {/if}
                            {:else if mirror.status.retrying}
                                <!-- A failed pass waiting for its retry: the folder may be behind. -->
                                Waiting to mirror to <strong
                                    >{mirror.status.folder}</strong
                                >.
                                {mirror.status.retrying.message}
                            {:else}
                                Mirroring to <strong
                                    >{mirror.status.folder}</strong
                                >.
                                {mirror.status.documents}
                                {mirror.status.documents === 1
                                    ? "document"
                                    : "documents"} and
                                {mirror.status.assets}
                                {mirror.status.assets === 1
                                    ? "attachment"
                                    : "attachments"} are in the folder.
                                {#if mirror.status.excludedProtected > 0}
                                    <span data-testid="mirror-excluded-protected">{describeExcludedProtected(mirror.status.excludedProtected)}</span>
                                {/if}
                                <!-- "Complete" only when it is: nothing waiting, and the server
                                     answered the question of what changed on other devices. -->
                                {#if mirror.status.skipped.length === 0 && mirror.status.missingAssets.length === 0 && !mirror.status.changesElsewhereUnchecked}
                                    Last checked complete {agoText(
                                        mirror.status.lastSyncAt,
                                    )}.
                                {:else}
                                    Last checked {agoText(
                                        mirror.status.lastSyncAt,
                                    )}.
                                {/if}
                            {/if}
                        </p>
                        {#if mirror.status.changesElsewhereUnchecked && !mirror.status.paused}
                            <p
                                class="text-sm text-amber-700 dark:text-amber-400"
                                data-testid="mirror-unchecked"
                            >
                                Could not ask the server for edits made on other
                                devices, so some may not be in the folder yet. It
                                asks again shortly - Mirror now asks at once.
                            </p>
                        {/if}
                        <!-- Each of these can name thousands of files on a real graph, so the count
                         is the message and the names are folded away behind it. A wall of text is
                         not a report: it buries the sentence that says what to do. -->
                        {#if mirror.status.skipped.length > 0}
                            {@render mirrorList(
                                "mirror-skipped",
                                `Waiting for ${mirror.status.skipped.length} ${mirror.status.skipped.length === 1 ? "document" : "documents"} to finish syncing before writing ${mirror.status.skipped.length === 1 ? "it" : "them"}.`,
                                mirror.status.skipped,
                                true,
                            )}
                        {/if}
                        {#if mirror.status.missingAssets.length > 0}
                            {@render mirrorList(
                                "mirror-missing-assets",
                                `${mirror.status.missingAssets.length} ${mirror.status.missingAssets.length === 1 ? "attachment" : "attachments"} could not be downloaded this time. Every pass tries again, including Mirror now.`,
                                mirror.status.missingAssets,
                                true,
                            )}
                        {/if}
                        {#if mirror.status.danglingLinks.length > 0}
                            {@render mirrorList(
                                "mirror-dangling-links",
                                `${mirror.status.danglingLinks.length} ${mirror.status.danglingLinks.length === 1 ? "link points" : "links point"} at an attachment this graph does not hold, usually from an import that could not bring the file across. No pass can resolve ${mirror.status.danglingLinks.length === 1 ? "it" : "them"} - the documents holding ${mirror.status.danglingLinks.length === 1 ? "it" : "them"} are named below.`,
                                mirror.status.danglingLinks.map(
                                    (link) => `${link.concept} → ${link.name}`,
                                ),
                                false,
                            )}
                        {/if}
                        {#if mirror.status.collisions.length > 0}
                            {@render mirrorList(
                                "mirror-collisions",
                                `${mirror.status.collisions.length} ${mirror.status.collisions.length === 1 ? "document" : "documents"} share a file name with another, so ${mirror.status.collisions.length === 1 ? "it was" : "they were"} numbered. The title inside each file is unchanged, so nothing links to the wrong page.`,
                                mirror.status.collisions.map(
                                    (entry) => entry.fileName,
                                ),
                                false,
                            )}
                        {/if}
                        <p class="text-sm text-neutral-600 dark:text-neutral-400">
                            Mirroring runs while this graph is open here, and
                            picks up where it left off next time you open it on
                            this device.
                        </p>
                        {@render mirrorExclusion(mirror.excludeProtected, mirror.onexcludeprotected)}
                        <div class="flex flex-wrap gap-2">
                            {#if mirror.status.paused}
                                <button
                                    type="button"
                                    onclick={mirror.onresume}
                                    data-testid="mirror-resume"
                                    class="gk-button gk-button--primary"
                                    >{mirror.status.paused.kind === "folder"
                                        ? "Choose the folder again…"
                                        : "Reconnect and carry on"}</button
                                >
                            {:else}
                                <button
                                    type="button"
                                    onclick={mirror.onsync}
                                    disabled={mirror.status.syncing}
                                    data-testid="mirror-sync-now"
                                    class="gk-button"
                                    >Mirror now</button
                                >
                            {/if}
                            <button
                                type="button"
                                onclick={mirror.onstop}
                                data-testid="mirror-stop"
                                class="gk-button"
                                >Stop mirroring</button
                            >
                        </div>
                    {:else if !mirror.supported}
                        <p
                            class="text-sm text-neutral-600 dark:text-neutral-400"
                            data-testid="mirror-unsupported"
                        >
                            This browser can't give EtherPK a folder to write
                            to. Mirroring needs Chrome or Edge on a desktop, or
                            Chrome on Android.
                        </p>
                    {:else}
                        <p class="text-sm text-neutral-600 dark:text-neutral-400">
                            The mirror is set up per device. It runs while the
                            graph is open here and resumes by itself next time.
                            If the folder you pick already has files in it,
                            you'll be asked before it's taken over.
                        </p>
                        {@render mirrorExclusion(mirror.excludeProtected, mirror.onexcludeprotected)}
                        <button
                            type="button"
                            onclick={mirror.onenable}
                            data-testid="mirror-enable"
                            class="gk-button gk-button--primary max-w-full whitespace-normal"
                            >Choose a folder and start mirroring…</button
                        >
                    {/if}

                    <!-- The one-shot half (ADR 0092): the same folder form, zipped, on any browser.
                         Nothing here is a setting either; the export starts on its own click and
                         reports through the Activity toast, and an incomplete one waits here. -->
                    <div
                        class="space-y-3 border-t border-neutral-900/10 dark:border-neutral-100/15 pt-4"
                        data-testid="export-section"
                    >
                        <h3 class="text-sm font-semibold text-neutral-950 dark:text-neutral-100">
                            Export as zip
                        </h3>
                        <p class="text-sm text-neutral-600 dark:text-neutral-400">
                            A one-off copy of this graph as a zip: the same
                            plain Markdown files, attachments and settings a
                            mirror folder holds, importable again as a new graph
                            on any device. Works in every browser, phones
                            included.
                        </p>
                        <p
                            class="text-sm text-neutral-950 dark:text-neutral-100"
                            role="status"
                            data-testid="export-estimate"
                        >
                            {#if exportGraph.estimate === null}
                                Counting what the archive would hold…
                            {:else if exportGraph.estimate === "offline"}
                                The Sync Server can't be reached, and attachments
                                are downloaded from it, so an export can't run
                                right now. Try again once you are connected.
                            {:else}
                                {describeExportEstimate(exportGraph.estimate, exportGraph.excludeProtected)}
                                {#if !exportGraph.savePicker}
                                    The archive is built on this device first,
                                    then downloaded.
                                {/if}
                            {/if}
                        </p>
                        {#if exportGraph.pending}
                            <div
                                class="space-y-2 rounded-lg border border-amber-600/40 bg-amber-50 dark:bg-amber-950/30 p-3"
                                data-testid="export-pending"
                            >
                                <p class="text-sm text-neutral-950 dark:text-neutral-100">
                                    The last export finished with something left
                                    out. Keep it as it is, marked incomplete, or
                                    discard it.
                                </p>
                                {#if exportGraph.pending.skipped.length > 0}
                                    {@render mirrorList(
                                        "export-pending-skipped",
                                        `${exportGraph.pending.skipped.length} ${exportGraph.pending.skipped.length === 1 ? "document was" : "documents were"} still syncing and ${exportGraph.pending.skipped.length === 1 ? "is" : "are"} not in the archive.`,
                                        exportGraph.pending.skipped,
                                        true,
                                    )}
                                {/if}
                                {#if exportGraph.pending.missingAssets.length > 0}
                                    {@render mirrorList(
                                        "export-pending-missing",
                                        `${exportGraph.pending.missingAssets.length} ${exportGraph.pending.missingAssets.length === 1 ? "attachment" : "attachments"} could not be downloaded and ${exportGraph.pending.missingAssets.length === 1 ? "is" : "are"} not in the archive.`,
                                        exportGraph.pending.missingAssets,
                                        true,
                                    )}
                                {/if}
                                <div class="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onclick={exportGraph.pending.onkeep}
                                        data-testid="export-keep"
                                        class="gk-button gk-button--primary"
                                        >Keep the incomplete export</button
                                    >
                                    <button
                                        type="button"
                                        onclick={exportGraph.pending.ondiscard}
                                        data-testid="export-discard"
                                        class="gk-button"
                                        >Discard</button
                                    >
                                </div>
                            </div>
                        {:else}
                            <div class="grid gap-1.5">
                                <label class="flex items-start gap-2 text-sm text-(--gk-text-strong)">
                                    <input
                                        type="checkbox"
                                        class="gk-checkbox mt-0.5"
                                        checked={exportGraph.excludeProtected}
                                        aria-describedby="export-exclude-protected-hint"
                                        data-testid="export-exclude-protected"
                                        onchange={(event) => exportGraph.onexcludeprotected(event.currentTarget.checked)}
                                    />
                                    <span>{EXCLUDE_FROM_EXPORT_LABEL}</span>
                                </label>
                                <p class="gk-hint" id="export-exclude-protected-hint">
                                    {EXCLUDE_FROM_EXPORT_HINT}
                                    {#if exportGraph.excludeProtected && mirror.excludeProtected}
                                        <span data-testid="both-excluded-note">{BOTH_EXCLUDED_NOTE}</span>
                                    {/if}
                                </p>
                            </div>
                            <div class="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onclick={exportGraph.onexport}
                                    disabled={exportGraph.running ||
                                        exportGraph.estimate === "offline" ||
                                        exportGraph.estimate === null}
                                    data-testid="export-start"
                                    class="gk-button gk-button--primary"
                                    >{exportGraph.running
                                        ? "Exporting…"
                                        : "Export as zip…"}</button
                                >
                            </div>
                        {/if}
                        {#if exportGraph.leftover}
                            <p
                                class="text-sm text-neutral-600 dark:text-neutral-400"
                                data-testid="export-leftover"
                            >
                                An earlier export's download file ({formatBytes(
                                    exportGraph.leftover.size,
                                )}) is still on this device. It is removed by
                                itself an hour after its download began, or now:
                                <button
                                    type="button"
                                    onclick={exportGraph.leftover.onremove}
                                    data-testid="export-leftover-remove"
                                    class="gk-link"
                                    >Remove it</button
                                >
                            </p>
                        {/if}
                    </div>
                </div>
            {:else if activeTab === "agents" && agents}
                <AgentsSettingsTabs host={extensions} initial={agentsSubTab}>
                    {#snippet mcp()}
                        <AgentsMcpTab {agents} />
                    {/snippet}
                </AgentsSettingsTabs>
            {:else if activeTab === "maintenance"}
                <!-- The tools sit in the body, above the footer: below it they read as an empty tab
                 until scrolled to. Each acts the moment it is pressed, and every button in them is
                 `type="button"`, so none submits the form. -->
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    Housekeeping for this graph. Nothing here is a setting -
                    each control acts as soon as you press it.
                </p>
                {#if duplicateNames}
                    <!-- First: text that no name reaches matters more than the storage tools. -->
                    <DuplicateNamesSection session={duplicateNames} />
                {/if}
                {#if showStorage}
                    <div class={duplicateNames ? "border-t border-neutral-100 dark:border-neutral-800 pt-4" : ""}>
                        {@render storageTools()}
                    </div>
                {/if}
                {#if formatting}
                    <div class="border-t border-neutral-100 dark:border-neutral-800 pt-4">
                        <FormattingSection
                            {...formatting}
                            onexport={mirror ? () => selectTab("mirror") : null}
                        />
                    </div>
                {/if}
            {:else}
                <div>
                    <label
                        for="graph-name"
                        class="gk-label mb-1.5 block"
                        >Graph name</label
                    >
                    <input
                        id="graph-name"
                        data-testid="graph-name"
                        bind:value={draftName}
                        onchange={commit}
                        oninput={recheck}
                        onkeydown={revertOnEscape("name")}
                        aria-invalid={"name" in fieldErrors}
                        aria-describedby="graph-name-help{'name' in fieldErrors ? ' graph-name-error' : ''}"
                        class="gk-input"
                    />
                    {@render fieldError("name", "graph-name-error")}
                    <p id="graph-name-help" class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                        {nameHelp}
                    </p>
                </div>
                <div>
                    <label
                        for="graph-display-size"
                        class="gk-label mb-1.5 block"
                        >Default maximum image display size on upload</label
                    >
                    <input
                        id="graph-display-size"
                        data-testid="graph-display-size"
                        bind:value={displaySize}
                        onchange={commit}
                        oninput={recheck}
                        onkeydown={revertOnEscape("displaySize")}
                        placeholder={DEFAULT_IMAGE_DISPLAY_SIZE}
                        inputmode="numeric"
                        aria-invalid={"displaySize" in fieldErrors}
                        aria-describedby="graph-display-size-help{'displaySize' in fieldErrors ? ' graph-display-size-error' : ''}"
                        class="gk-input"
                    />
                    {@render fieldError("displaySize", "graph-display-size-error")}
                    <p id="graph-display-size-help" class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                        Uploaded images get this added to their description, e.g.
                        <code>![photo|{DEFAULT_IMAGE_DISPLAY_SIZE}]</code>. A width like
                        800 or width×height like 800x600, or 0 for natural size.
                    </p>
                </div>
                <div>
                    <label
                        for="graph-content-width"
                        class="gk-label mb-1.5 block"
                        >Document width</label
                    >
                    <input
                        id="graph-content-width"
                        data-testid="graph-content-width"
                        bind:value={contentWidth}
                        onchange={commit}
                        oninput={recheck}
                        onkeydown={revertOnEscape("contentWidth")}
                        placeholder={String(DEFAULT_CONTENT_WIDTH)}
                        inputmode="numeric"
                        aria-describedby="graph-content-width-help{'contentWidth' in fieldErrors ? ' graph-content-width-error' : ''}"
                        aria-invalid={"contentWidth" in fieldErrors}
                        class="gk-input"
                    />
                    {@render fieldError("contentWidth", "graph-content-width-error")}
                    <p id="graph-content-width-help" class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                        In a wider pane, a document's text stays this many pixels wide
                        and is centred, so lines stay easy to read. It grows with the
                        text when you zoom. Blank for {DEFAULT_CONTENT_WIDTH}, or 0 to
                        fill the pane.
                    </p>
                </div>
                <div>
                    <label
                        for="graph-code-language"
                        class="gk-label mb-1.5 block"
                        >Default code language</label
                    >
                    <input
                        id="graph-code-language"
                        data-testid="graph-code-language"
                        bind:value={codeLanguage}
                        onchange={commit}
                        onkeydown={revertOnEscape("codeLanguage")}
                        placeholder="e.g. text, ts, python"
                        class="gk-input"
                    />
                </div>
                <div>
                    <label
                        for="graph-recent-count"
                        class="gk-label mb-1.5 block"
                        >Recent documents shown in the sidebar</label
                    >
                    <input
                        id="graph-recent-count"
                        data-testid="graph-recent-count"
                        type="number"
                        min={MIN_RECENT_COUNT}
                        max={MAX_RECENT_COUNT}
                        bind:value={recentCount}
                        onchange={commit}
                        oninput={recheck}
                        onkeydown={revertOnEscape("recentCount")}
                        aria-invalid={"recentCount" in fieldErrors}
                        aria-describedby="graph-recent-count-help{'recentCount' in fieldErrors ? ' graph-recent-count-error' : ''}"
                        class="gk-input"
                    />
                    {@render fieldError("recentCount", "graph-recent-count-error")}
                    <p id="graph-recent-count-help" class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                        Which documents are recent is remembered per device - how
                        many are listed is shared.
                    </p>
                </div>
                {#if templates}
                    <div>
                        <label
                            for="graph-journal-template"
                            class="gk-label mb-1.5 block"
                            >Journal Template</label
                        >
                        <select
                            id="graph-journal-template"
                            data-testid="graph-journal-template"
                            bind:value={journalTemplate}
                            onchange={commit}
                            aria-describedby="graph-journal-template-help{journalTemplateMissing ? ' graph-journal-template-missing' : ''}"
                            aria-invalid={journalTemplateMissing}
                            class="gk-select w-full"
                        >
                            <option value="">None</option>
                            <!-- The saved name stays choosable while the list loads, and when it
                                 names no Template, so opening the dialog never changes it. -->
                            {#if journalTemplate !== "" && (templateList === null || journalTemplateMissing)}
                                <option value={journalTemplate}>{journalTemplate}</option>
                            {/if}
                            {#each templateList ?? [] as entry (entry.concept)}
                                <option value={entry.concept}>{entry.concept}</option>
                            {/each}
                        </select>
                        {#if journalTemplateMissing}
                            <p
                                id="graph-journal-template-missing"
                                class="mt-1.5 text-sm text-amber-700 dark:text-amber-400"
                                data-testid="graph-journal-template-missing"
                            >
                                Template not found. "{journalTemplate}" is not a Template in
                                this graph, so new days open empty. Choose another, or None.
                            </p>
                        {/if}
                        <p id="graph-journal-template-help" class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                            Today and later days open holding this Template, and nothing is
                            saved until you type. A page becomes a Template when its
                            frontmatter says <code>template: true</code>.
                        </p>
                    </div>
                {/if}
                <div>
                    <label
                        for="graph-toolbar-color"
                        class="gk-label mb-1.5 block"
                        >Toolbar colour</label
                    >
                    <!-- Eight ready-made pastels first - the presence palette, so a graph's bar
                         and a member's caret draw from the same set - then the picker for anything
                         else. A tap on a swatch is the whole gesture for most people; the picker
                         stays for the rest. -->
                    <div
                        class="mt-3 mb-4 flex flex-wrap gap-2"
                        role="group"
                        aria-label="Ready-made toolbar colours"
                        data-testid="graph-toolbar-color-swatches"
                    >
                        {#each PRESENCE_PALETTE as swatch (swatch.color)}
                            <button
                                type="button"
                                data-tooltip={swatch.label}
                                aria-label={swatch.label}
                                aria-pressed={toolbarColor === swatch.color}
                                data-testid="graph-toolbar-color-swatch"
                                data-color={swatch.color}
                                onclick={() => {
                                    toolbarColor = swatch.color;
                                    commit();
                                }}
                                style="background-color: {swatch.color}"
                                class="h-8 w-8 rounded-full border border-neutral-900/15 dark:border-white/20 ring-offset-2 ring-offset-white dark:ring-offset-neutral-900 transition-shadow hover:ring-2 hover:ring-neutral-400 dark:hover:ring-neutral-500 {toolbarColor ===
                                swatch.color
                                    ? 'ring-2 ring-neutral-900 dark:ring-neutral-100'
                                    : ''}"
                            ></button>
                        {/each}
                    </div>
                    <div class="flex items-center gap-3">
                        <!-- The native picker: every browser has one, and a swatch is what a colour
                             setting should look like. Reads the stand-in while unset so the control
                             is never blank; the first pick is what sets the value. -->
                        <input
                            id="graph-toolbar-color"
                            data-testid="graph-toolbar-color"
                            type="color"
                            value={toolbarColor ?? TOOLBAR_COLOR_STAND_IN}
                            oninput={(event) => (toolbarColor = event.currentTarget.value)}
                            onchange={commit}
                            class="h-9 w-14 cursor-pointer rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-white/10 p-1"
                        />
                        {#if toolbarColor !== null}
                            <code
                                class="font-mono text-sm text-neutral-700 dark:text-neutral-300"
                                data-testid="graph-toolbar-color-value">{toolbarColor}</code
                            >
                            <button
                                type="button"
                                onclick={() => {
                                    toolbarColor = null;
                                    commit();
                                }}
                                data-testid="graph-toolbar-color-clear"
                                class="gk-button"
                                >Use theme colour</button
                            >
                        {:else}
                            <span
                                class="text-sm text-neutral-500 dark:text-neutral-400"
                                data-testid="graph-toolbar-color-default"
                                >Theme colour</span
                            >
                        {/if}
                    </div>
                    {@render fieldError("toolbarColor", "graph-toolbar-color-error")}
                    <p class="mt-3 text-sm text-neutral-500 dark:text-neutral-400">
                        Colours the bar of buttons above the panes (the tab strip on
                        a phone), so this graph is easy to tell apart. Pick one of
                        the ready-made colours or any colour of your own - one colour
                        for light and dark themes.
                    </p>
                </div>
                {#if folderPath}
                    <div>
                        <label
                            for="graph-folder-path-setting"
                            class="gk-label mb-1.5 block"
                            >Folder path on this device</label
                        >
                        <input
                            id="graph-folder-path-setting"
                            data-testid="graph-folder-path"
                            bind:value={draftFolderPath}
                            onchange={commit}
                            onkeydown={revertOnEscape("folderPath")}
                            autocomplete="off"
                            spellcheck="false"
                            placeholder={`e.g. /home/you/notes/${folderPath.folderName}`}
                            class="gk-input font-mono"
                        />
                        <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                            Where the <strong class="font-medium">{folderPath.folderName}</strong> folder is on this
                            device. Used by "Copy full file path" on a document tab, and
                            remembered here only - the browser cannot see it for itself.
                        </p>
                    </div>
                {/if}
                <p class="text-sm text-neutral-500 dark:text-neutral-400">
                    Settings are shared by every member of the graph and sync
                    end-to-end encrypted.
                </p>
                <p class="text-sm text-neutral-500 dark:text-neutral-400">
                    Graph id: <code
                        data-testid="graph-id"
                        class="font-mono select-all">{graphId}</code
                    >
                </p>
                <!-- The person's own, kept on this device and in their account rather than in the
                     graph's settings (ADR 0199). -->
                <div class="border-t border-neutral-100 dark:border-neutral-800 pt-4">
                    <PrimarySidebarSetting />
                </div>
                <TabLimitSetting />
                {#if onresetworkspace}
                    <ResetWorkspaceSetting onreset={onresetworkspace} />
                {/if}
                {#if usageStatistics().available}
                    <!-- The person's own. Absent where the deployment counts nothing. -->
                    <UsageStatisticsSetting />
                {/if}
            {/if}
        </div>
        </div>
    {/snippet}

    <!-- No Save: every setting applies as it changes. On the General tab, whose settings are the
         graph's and written to its storage, a line says how the last change went. -->
    {#snippet footer()}
        {#if activeTab === "general"}
            <div class="mr-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 self-center" role="status" data-testid="graph-settings-status-region">
                {#if saveState === "failed"}
                    <p class="gk-error m-0" data-testid="graph-settings-status">Your last change was not saved. It is still in the fields above, so you can try again.</p>
                    <button type="button" class="gk-button" onclick={() => void persist(saved)} data-testid="graph-settings-retry">Try again</button>
                {:else if saveState === "saved"}
                    <p class="gk-hint m-0" data-testid="graph-settings-status">Saved</p>
                {:else if saveState === "saving" && savingShown}
                    <p class="gk-hint m-0" data-testid="graph-settings-status">Saving…</p>
                {/if}
            </div>
        {/if}
        <button
            type="button"
            onclick={close}
            data-testid="settings-dismiss"
            class="gk-button"
        >
            Done
        </button>
    {/snippet}
</Modal>

<!-- A field's refusal, under it, named by its aria-describedby. -->
{#snippet fieldError(field: GeneralField, id: string)}
    {#if fieldErrors[field]}
        <p {id} class="gk-error mt-1.5" data-testid={id}>{fieldErrors[field]}</p>
    {/if}
{/snippet}

{#snippet storageTools()}
    <div class="space-y-2">
        <p class="text-sm font-medium text-neutral-500 dark:text-neutral-400">
            Storage
        </p>
        {#if storageInfo}
            <p
                class="text-sm text-neutral-600 dark:text-neutral-300"
                data-testid="graph-storage"
            >
                {formatBytes(storageInfo.docBytes)} documents · {formatBytes(
                    storageInfo.assetBytes,
                )} assets on the server.
            </p>
            <p class="text-sm text-neutral-500 dark:text-neutral-400">
                The documents figure includes encrypted edit history — it
                shrinks when history is compacted.
            </p>
        {/if}
        {#if versionHistory}
            <VersionHistorySettings
                history={versionHistory}
                keptBytes={storageInfo && storageInfo.versionBytes !== undefined
                    ? storageInfo.versionBytes + (storageInfo.deletedAssetBytes ?? 0)
                    : null}
                owner={graphOwner}
                onremoved={onstoragechanged}
            />
        {/if}
        {#if indexPersisted !== null}
            <p
                class="text-sm text-neutral-500 dark:text-neutral-400"
                data-testid="index-persistence"
            >
                {indexPersisted
                    ? "Search index: kept between visits, so this graph reopens quickly."
                    : indexPersistenceBlocked === "held"
                      ? "Search index: temporarily kept in memory because another window or browser tab holds its stored index. It will reconnect automatically."
                      : `Search index: rebuilt each visit because ${THIS_PLACE} can't store it, so large graphs take longer to open.`}
            </p>
        {/if}
        {#if onrebuildindex}
            <!-- The Derived Index is never authoritative and always rebuildable; this is
                 the one way a user can invoke that rule when what the sidebars show does
                 not match the documents. Non-destructive: it re-derives from the documents,
                 which are untouched. -->
            <div class="space-y-2 pb-2">
                <button
                    type="button"
                    onclick={rebuildIndex}
                    disabled={rebuilding}
                    data-testid="index-rebuild"
                    class="gk-button"
                    >{rebuilding
                        ? indexProgress && indexProgress.total > 0
                            ? `Rebuilding… ${indexProgress.done.toLocaleString()} of ${indexProgress.total.toLocaleString()}`
                            : "Rebuilding…"
                        : "Rebuild search index"}</button
                >
                <p class="pt-1 text-sm text-neutral-500 dark:text-neutral-400">
                    Re-reads every document to rebuild backlinks, tasks and
                    search from scratch. Use it if backlinks, tasks or search
                    results do not match what your documents say. Your
                    documents are not changed.
                </p>
                {#if rebuilt}
                    <p
                        class="text-sm text-neutral-600 dark:text-neutral-300"
                        data-testid="index-rebuilt"
                    >
                        Search index rebuilt{indexProgress &&
                        indexProgress.total > 0
                            ? ` from ${indexProgress.total.toLocaleString()} ${indexProgress.total === 1 ? "document" : "documents"}`
                            : ""}.
                    </p>
                {/if}
                {#if rebuildError}<p
                        class="text-sm text-red-600"
                        data-testid="index-rebuild-error"
                    >
                        {rebuildError}
                    </p>{/if}
            </div>
        {/if}
    </div>
{/snippet}
