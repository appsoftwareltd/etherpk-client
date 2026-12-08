<script lang="ts">
    /**
     * The [[Library]] View: everything a graph holds, a tab for each kind of thing. Documents is
     * every [[Document]], Files is every [[Asset]], and Deleted is what a synced graph still keeps
     * of what was deleted (ADR 0184). A folder graph deletes for good, so it has no Deleted tab.
     *
     * It is in the main region, as All Documents was, because a list of a whole graph needs the
     * room. The tab in front is the View's target and so part of its address, and choosing another
     * tab re-keys the View in place (`library-open.ts`): Back returns to the tab a person left.
     *
     * The tab row is a real tab list. Left, Right, Home and End move between tabs without
     * choosing one, and Enter or Space chooses, since choosing a tab can ask the Sync Server.
     */
    import { onMount } from "svelte";

    import { getActiveLayoutController, type ViewRef } from "#lib/layout/index.js";
    import type { ViewVisibility } from "#lib/layout/view-visibility.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";

    import LibraryDeleted from "./LibraryDeleted.svelte";
    import LibraryDocuments from "./LibraryDocuments.svelte";
    import LibraryFiles from "./LibraryFiles.svelte";
    import { keepOneLibrary, keepTabFocus, switchLibraryTab, takeTabFocus } from "./library-open.js";
    import { LIBRARY_KIND, LIBRARY_NAME, type LibraryTab, libraryTabOf, libraryTabs } from "./library-view.js";

    const { view, visibility }: { view: ViewRef; visibility?: ViewVisibility } = $props();
    const uid = $props.id();

    /** A synced graph's Version History, which keeps what was deleted. Absent on a folder graph. */
    const versions = workspaceService("versions");
    /** The graph's files. Absent where a graph has no asset storage. */
    const files = workspaceService("libraryFiles");
    const reach = { files: files !== undefined, deleted: versions !== undefined };
    const tabs = libraryTabs(reach);
    const tab = $derived(libraryTabOf(view, reach));

    let tabRow = $state<HTMLElement>();

    function choose(to: LibraryTab) {
        if (to === tab) return;
        keepTabFocus();
        switchLibraryTab(getActiveLayoutController(), view, to);
    }

    /** Roving focus: the arrow keys move between the tabs, and only the chosen one is a Tab stop. */
    function onTabKeydown(event: KeyboardEvent) {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const buttons = [...(tabRow?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
        const at = buttons.indexOf(event.currentTarget as HTMLElement);
        if (at === -1) return;
        event.preventDefault();
        const next =
            event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (at + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next].focus();
    }

    onMount(() => {
        const layout = getActiveLayoutController();
        // A graph has one Library. An address that opened this one while a saved Layout held
        // another closes the other: this is the one that was asked for.
        keepOneLibrary(layout, view);
        // An address can name a tab this graph does not have (Deleted, on a folder graph). The
        // Library then shows Documents, and takes that tab's address so the two agree.
        if (view.kind === LIBRARY_KIND && view.target !== tab) {
            switchLibraryTab(layout, view, tab);
            return;
        }
        if (takeTabFocus()) tabRow?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    });
</script>

<div class="flex h-full flex-col overflow-hidden" data-testid="library" data-library-tab={tab}>
    <div class="shrink-0 border-b border-(--gk-border-soft) px-4 pt-1">
        <div bind:this={tabRow} class="flex gap-1" role="tablist" aria-label={LIBRARY_NAME}>
            {#each tabs as entry (entry.id)}
                <button
                    type="button"
                    role="tab"
                    id="{uid}-tab-{entry.id}"
                    aria-selected={tab === entry.id}
                    aria-controls="{uid}-panel"
                    tabindex={tab === entry.id ? 0 : -1}
                    data-testid="library-tab-{entry.id}"
                    data-own-button-style="a tab of the Library's tab list, drawn underlined"
                    onclick={() => choose(entry.id)}
                    onkeydown={onTabKeydown}
                    class={[
                        "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors pointer-coarse:min-h-11",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent)",
                        tab === entry.id
                            ? "border-(--gk-text-strong) text-(--gk-text-strong)"
                            : "border-transparent text-(--gk-text-muted) hover:text-(--gk-text-strong)",
                    ]}>{entry.label}</button
                >
            {/each}
        </div>
    </div>

    <div id="{uid}-panel" role="tabpanel" aria-labelledby="{uid}-tab-{tab}" class="min-h-0 flex-1">
        {#if tab === "files" && files}
            <LibraryFiles {files} {visibility} />
        {:else if tab === "deleted" && versions}
            <LibraryDeleted history={versions} {visibility} />
        {:else}
            <LibraryDocuments />
        {/if}
    </div>
</div>
