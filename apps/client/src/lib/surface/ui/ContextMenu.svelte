<script lang="ts">
    /**
     * The [[Context Menu]] surface (CONTEXT.md): rows contributed through the
     * `context-menu` [[Contribution Point]], each resolving to a [[Command]] invoked with
     * the target.
     *
     * Hosted once by the workspace and driven by the `context-menu` store, so a right-click
     * anywhere — including dockview's tab DOM, which we do not render — can raise it
     * without every call site owning a popup.
     *
     * Positioning is viewport-clamped rather than clever: the menu is small, and flipping it
     * to stay on screen matters far more than anchoring it prettily. On a screen shorter than
     * its rows, it fills the height and scrolls.
     */
    import { tick } from "svelte";

    import { getActiveCommandRegistry, listContextMenuItems, tryGetActiveContributionRegistry } from "#lib/surface/index.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { closeContextMenu, getContextMenuState, subscribeContextMenu, type ContextMenuState } from "../context-menu-store";
    import { placeMenu, visibleArea } from "../menu-placement";
    import BuildStampLine from "@appsoftwareltd/etherpk-shared/build-stamp-line";
    import { RUNNING_BUILD } from "#lib/update/running-build.js";

    let menu = $state<ContextMenuState>(getContextMenuState());
    $effect(() => subscribeContextMenu((s) => (menu = s)));

    let el = $state<HTMLDivElement>();
    let active = $state(0);
    /** Clamped position, resolved once the menu has been measured. */
    let pos = $state({ x: 0, y: 0, maxHeight: 0 });

    const rows = $derived.by(() => {
        if (!menu.open || !menu.target) return [];
        const contributions = tryGetActiveContributionRegistry();
        // Raised in an editor inside a dialog: only the rows that work there.
        return contributions ? listContextMenuItems(contributions, menu.target, { inDialog: menu.inDialog }) : [];
    });
    /** Whether any row has an icon: then every row keeps the icon's column, so the labels line up. */
    const withIcons = $derived(rows.some((row) => row.icon !== undefined));

    /**
     * What had focus when the menu opened: an editor after Shift+F10, a tab after a right-click.
     * Given back as the menu closes, so a keyboard user is not left on the page body - unless
     * something else has taken focus since.
     */
    let returnFocus: HTMLElement | null = null;

    function giveFocusBack(): void {
        const target = returnFocus;
        returnFocus = null;
        if (!target?.isConnected) return;
        const focused = document.activeElement;
        const nowhere = focused === null || focused === document.body || (el?.contains(focused) ?? false);
        if (nowhere) target.focus();
    }

    // Escape, or a click on the backdrop: nothing ran, so focus goes back where it was.
    $effect(() => {
        if (!menu.open && returnFocus) giveFocusBack();
    });

    // Re-clamp whenever the menu opens: it has no size until it is in the DOM.
    $effect(() => {
        if (!menu.open) return;
        active = 0;
        const focused = document.activeElement;
        returnFocus = focused instanceof HTMLElement && focused !== document.body ? focused : null;
        void (async () => {
            await tick();
            // Measured whole (scrollHeight), then placed inside what the person can see: the
            // visual viewport, which a phone's keyboard shortens, and capped to it.
            const width = el?.getBoundingClientRect().width ?? 200;
            const height = el?.scrollHeight ?? 120;
            pos = placeMenu({ x: menu.x, y: menu.y, above: menu.above }, { width, height }, visibleArea());
            el?.focus();
        })();
    });

    async function run(index: number) {
        const row = rows[index];
        const target = menu.target;
        closeContextMenu();
        // Back where it was BEFORE the row acts, as if the row had been a key pressed there: a
        // row that moves focus on (Open in pane to the right, a dialog) then keeps it, where
        // giving it back afterwards took it from them, and re-activated the link's own Pane.
        giveFocusBack();
        if (!row || !target) return;
        await getActiveCommandRegistry().execute(row.command, target);
    }

    /** Light a row from the keyboard, scrolling it into sight in a menu too tall for the screen. */
    function moveActive(index: number) {
        active = index;
        el?.querySelectorAll('[data-testid="context-menu-item"]')[index]?.scrollIntoView({ block: "nearest" });
    }

    function onKeydown(event: KeyboardEvent) {
        if (rows.length === 0) return;
        if (event.key === "Escape") {
            event.preventDefault();
            closeContextMenu();
        } else if (event.key === "ArrowDown") {
            event.preventDefault();
            moveActive((active + 1) % rows.length);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            moveActive((active - 1 + rows.length) % rows.length);
        } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            void run(active);
        }
    }
</script>

{#if menu.open && rows.length > 0}
    <!--
        A full-viewport backdrop rather than a document-level listener: it captures the
        dismissing click (including the right-click that would otherwise open the browser's
        own menu underneath) without racing the click that opened this one.

        `--z-menu` is above a dialog's panel and the toasts (`etherpk-shared/layers.css`): a
        menu is opened on purpose and goes on the next click, so nothing covers it.
    -->
    <div
        class="fixed inset-0 z-(--z-menu)"
        role="presentation"
        onpointerdown={closeContextMenu}
        oncontextmenu={(e) => {
            e.preventDefault();
            closeContextMenu();
        }}
    ></div>
    <!--
        The menu takes focus when it opens, so the `contextmenu` the Menu key raises on release
        (Windows) lands here; refusing it keeps the browser's own menu from opening over this one.
    -->
    <div
        bind:this={el}
        data-testid="context-menu"
        role="menu"
        tabindex="-1"
        onkeydown={onKeydown}
        oncontextmenu={(e) => e.preventDefault()}
        style:left="{pos.x}px"
        style:top="{pos.y}px"
        style:max-height={pos.maxHeight > 0 ? `${pos.maxHeight}px` : undefined}
        class="gk-menu fixed z-(--z-menu) max-h-[calc(100dvh-1rem)] overflow-y-auto focus:outline-none"
    >
        <!-- EtherPK's menu classes (controls.css, ADR 0151), which an extension's menus use too. The
             row the keyboard is on is lit as the pointer lights one. -->
        {#each rows as row, index (row.id)}
            {#if row.separatorBefore && index > 0}
                <div class="gk-menu-separator" role="separator"></div>
            {/if}
            <button
                type="button"
                role={row.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={row.checked}
                data-testid="context-menu-item"
                data-command={row.command}
                class={["gk-menu-item", row.danger && "gk-menu-item--danger", index === active && "bg-(--gk-menu-hover)"]}
                onpointerenter={() => (active = index)}
                onclick={() => void run(index)}
            >
                <!-- On one line, with nothing between the icon and the label: the row's text is its
                     label alone, which an anchored text match reads. The icon is in-repo constant
                     markup from the icon table, never user content. -->
                <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                {#if withIcons}<span class="grid size-4 shrink-0 place-items-center text-neutral-500 dark:text-neutral-400" aria-hidden="true" data-icon={row.icon}>{#if row.icon}{@html iconSvg(row.icon)}{/if}</span>{/if}<span>{row.label}</span>
            </button>
        {/each}
        {#if menu.target?.kind === "activity-bar"}
            <!-- The Activity Bar's own menu ends with the build this tab runs: in a graph, where no
                 account menu shows, the one place it can be read. A line, not a row: the arrow keys
                 move over the rows above it. -->
            <div class="gk-menu-separator" role="separator"></div>
            <div role="none">
                <BuildStampLine info={RUNNING_BUILD} class="px-3 py-2" testId="activity-bar-build-stamp" />
            </div>
        {/if}
    </div>
{/if}
