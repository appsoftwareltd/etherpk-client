<script lang="ts">
    /**
     * A [[Name Filter]] an extension draws (`context.nameFilters`, Proposed): a box that narrows a
     * View to one concept. Typing offers the graph's names (pages, journals, aliases and pageless
     * concepts, `rankNameFilter`), and choosing one tells the owner. Emptying the box, its clear
     * button, or Escape with nothing open under the box chooses none.
     *
     * A combobox: the keyboard stays in the input and the arrows move the highlighted name. A name
     * half typed is not a choice, so leaving the box puts back the name chosen. Text that matches no
     * name says so under the box, where the names would be, and stays until the person changes it,
     * clears it or leaves.
     *
     * One of three copies of this box. The [[Tasks View]]'s (`TasksView.svelte`) and the Kanban
     * Board's (`KanbanConceptFilter.svelte`) are drawn by their own components, with the same
     * placeholder, keys and ranking of names. They are to become this one (MAINTENANCE.md), and
     * until then a change to how the box behaves is made in all three.
     */
    import { createSubscriber } from "svelte/reactivity";

    import { nameFilterDetail } from "#lib/document/name-match.js";
    import { nameFilterList, noNameMatch, type NameFilterIndex, type NameFilterList, useNewName } from "#lib/extensions/name-filter-box.js";
    import FilterInput from "./FilterInput.svelte";

    const {
        value,
        onchoose,
        label,
        clearLabel,
        phone,
        index,
        allowNew = false,
        placeholder = "Concept (Page / Journal)",
        id,
        describedby,
    }: {
        /** The concept chosen, or null for none. */
        value: string | null;
        /** A name chosen, or null when the box was emptied. */
        onchoose: (concept: string | null) => void;
        /** What the box narrows, for a screen reader. */
        label: string;
        /** What the clear button does, for a screen reader. */
        clearLabel: string;
        /** A phone's input is 16px, so iOS Safari does not zoom to it. */
        phone: boolean;
        /** The open graph's names, handed in by the owner, so the box reaches for no global. */
        index: NameFilterIndex;
        /**
         * A Concept field, which may name a concept nothing links to yet: words that are no name are
         * offered as one ("Use …"), after the names that match.
         */
        allowNew?: boolean;
        placeholder?: string;
        /** The input's id, for a label outside the box. */
        id?: string;
        /** The id of help text that describes the box. */
        describedby?: string;
    } = $props();

    const uid = $props.id();
    const CLOSED: NameFilterList = { kind: "closed" };

    /** What the box shows: the chosen name, or what is being typed towards another. */
    let typed = $derived(value ?? "");
    /** Whether a list was asked for, by typing or the down arrow. */
    let listWanted = $state(false);
    /** The highlighted name. The keyboard stays in the input; the arrows move this. */
    let highlighted = $state(0);
    let input = $state<HTMLInputElement>();
    let listEl = $state<HTMLElement>();

    // The names are read again whenever the index updates, so a name typed before the index had
    // read a new page still offers that page.
    const watchIndex = createSubscriber((update) => index.onUpdated(update));
    /** What is under the input: nothing, the names to choose from, or that none matches. */
    const list = $derived.by(() => {
        if (!listWanted) return CLOSED;
        watchIndex();
        return nameFilterList(listWanted, typed, index.allConcepts(), { allowNew });
    });
    const offers = $derived(list.kind === "names" ? list.names : []);
    /** The typed words as a new name, offered as the list's last row, in a box that takes one. */
    const newName = $derived(list.kind === "names" ? (list.newName ?? null) : null);
    /** How many rows the arrows move over: the names, and the new name's row. */
    const rows = $derived(offers.length + (newName === null ? 0 : 1));
    const listOpen = $derived(list.kind === "names");
    const noMatch = $derived(list.kind === "no-match");

    // Keep the highlighted name in view: focus never leaves the input, so the list does not scroll by itself.
    $effect(() => {
        void highlighted;
        listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    });

    function choose(name: string): void {
        listWanted = false;
        typed = name;
        if (name !== value) onchoose(name);
    }

    /** Empty the box and choose none, leaving the keyboard in the box. */
    function clear(): void {
        listWanted = false;
        typed = "";
        if (value !== null) onchoose(null);
        input?.focus();
    }

    /** Typing re-ranks the names, so the highlight goes back to the best. Emptying the box chooses none. */
    function onInput(text: string): void {
        typed = text;
        listWanted = true;
        highlighted = 0;
        if (text.trim() === "" && value !== null) onchoose(null);
    }

    /** The arrows stop at either end of the list rather than wrapping, as [[Search]]'s do. */
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            if (listOpen) {
                highlighted = Math.min(highlighted + 1, rows - 1);
            } else {
                listWanted = true;
                highlighted = 0;
            }
        } else if (event.key === "ArrowUp" && listOpen) {
            event.preventDefault();
            highlighted = Math.max(highlighted - 1, 0);
        } else if (event.key === "Enter") {
            onEnter(event);
        } else if (event.key === "Escape") {
            onEscape(event);
        }
    }

    /**
     * Enter chooses the highlighted name. With the row saying that none matches it chooses nothing
     * and stays in the box: the row has already said why. With nothing under the box the key is
     * left to the page.
     */
    function onEnter(event: KeyboardEvent): void {
        if (list.kind === "closed") return;
        event.preventDefault();
        // The names can grow fewer under the highlight when the index updates: the last one then.
        if (list.kind !== "names") return;
        const at = Math.min(highlighted, rows - 1);
        choose(at < list.names.length ? list.names[at].display : (newName ?? ""));
    }

    /**
     * Escape puts away what is under the box (the names, or the row saying none matches) and keeps
     * what was typed. With nothing under the box it empties the box.
     */
    function onEscape(event: KeyboardEvent): void {
        if (list.kind !== "closed") {
            event.preventDefault();
            event.stopPropagation();
            listWanted = false;
        } else if (typed !== "" || value !== null) {
            event.preventDefault();
            event.stopPropagation();
            clear();
        }
    }

    function onBlur(): void {
        listWanted = false;
        typed = value ?? "";
    }
</script>

<!-- aria-controls names the list only while the list is in the page: an id that is not there names nothing. -->
<FilterInput
    class="w-full"
    bind:input
    value={typed}
    ontext={onInput}
    onclear={clear}
    {clearLabel}
    clearTestid="name-filter-clear"
    {phone}
    role="combobox"
    aria-autocomplete="list"
    aria-expanded={listOpen}
    aria-controls={listOpen ? `${uid}-names` : undefined}
    aria-activedescendant={listOpen ? `${uid}-name-${highlighted}` : undefined}
    {placeholder}
    {id}
    aria-describedby={describedby}
    aria-label={label}
    data-testid="name-filter-input"
    data-chosen={value ?? undefined}
    onkeydown={onKeydown}
    onblur={onBlur}
>
    {#if listOpen}
        <!-- Under the input, over what follows it. A press on a name keeps the keyboard in the
             input (pointerdown's default would blur it, and the blur put back the old name first). -->
        <ul
            bind:this={listEl}
            id="{uid}-names"
            role="listbox"
            aria-label="Concepts"
            class="absolute top-full left-0 z-(--z-menu) m-0 mt-1 max-h-60 w-full list-none overflow-y-auto rounded-md border border-(--gk-border-soft) bg-(--gk-surface-1) p-0 shadow-lg"
            data-testid="name-filter-names"
        >
            {#each offers as candidate, i (candidate.key)}
                <!-- The keyboard reaches a name through the input, whose arrows and Enter drive
                     the list (aria-activedescendant), so a name takes no focus and no keys of its own. -->
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <li
                    id="{uid}-name-{i}"
                    role="option"
                    aria-selected={i === highlighted}
                    class={["flex cursor-pointer items-baseline gap-2 px-2 py-1.5 text-sm pointer-coarse:min-h-11", i === highlighted && "bg-(--gk-surface-2)"]}
                    data-testid="name-filter-name"
                    onpointerdown={(event) => event.preventDefault()}
                    onpointermove={() => (highlighted = i)}
                    onclick={() => choose(candidate.display)}
                >
                    <span class="min-w-0 flex-1 truncate text-(--gk-text-strong)">{candidate.display}</span>
                    <span class="shrink-0 text-sm text-(--gk-text-subtle) uppercase">{nameFilterDetail(candidate)}</span>
                </li>
            {/each}
            {#if newName !== null}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <li
                    id="{uid}-name-{offers.length}"
                    role="option"
                    aria-selected={offers.length === highlighted}
                    class={["flex cursor-pointer items-baseline gap-2 px-2 py-1.5 text-sm pointer-coarse:min-h-11", offers.length === highlighted && "bg-(--gk-surface-2)"]}
                    data-testid="name-filter-new-name"
                    onpointerdown={(event) => event.preventDefault()}
                    onpointermove={() => (highlighted = offers.length)}
                    onclick={() => choose(newName)}
                >
                    <span class="min-w-0 flex-1 truncate text-(--gk-text-strong)">{useNewName(newName)}</span>
                    <span class="shrink-0 text-sm text-(--gk-text-subtle) uppercase">New</span>
                </li>
            {/if}
        </ul>
    {/if}
    <!-- That no name matches, where the names would be. It is no option of a list, so nothing can
         choose it: it is a status, in the page from the start and empty until there is something to
         say, which is what makes a screen reader announce it. A press on it keeps the keyboard in the
         input, as a press on a name does. -->
    <p
        role="status"
        class={noMatch
            ? "absolute top-full left-0 z-(--z-menu) m-0 mt-1 w-full rounded-md border border-(--gk-border-soft) bg-(--gk-surface-1) px-2 py-1.5 text-sm text-(--gk-text-muted) shadow-lg"
            : "sr-only"}
        data-testid="name-filter-no-match"
        onpointerdown={(event) => event.preventDefault()}
    >{noMatch ? noNameMatch(typed) : ""}</p>
</FilterInput>
