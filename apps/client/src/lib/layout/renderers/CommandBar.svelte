<script lang="ts">
    /**
     * The **Command Bar** (CONTEXT.md → **Command Bar**): a mobile-only, icon-only row of
     * buttons fixed to the bottom of the viewport, each invoking a [[Command]]. Fed by the
     * `command-bar` Contribution kind; a dumb renderer over the registry.
     *
     * Layout: a scrollable strip of `align:'start'` buttons (the slash trigger, the outliner
     * block-ops, then zoom) with an {@link HScrollbar} beneath, and a pinned `align:'end'` group
     * that never scrolls away, holding the buttons extensions pin there (`context.commandBar`). With
     * none pinned, the group is not drawn. Outliner-only buttons are disabled (greyed) when the
     * caret is not in an outliner block, read reactively from `editorContext`, and a toggle button
     * (the bullet toggle) carries `aria-pressed` from it too. A button in a
     * **Contextual Group** (the table group, the task group) is present only while the caret is on
     * what its Command acts on - it appears beside the slash button inside a table, or on a task
     * line, and is absent otherwise.
     *
     * Buttons never steal focus from the editor (tabindex=-1 + preventDefault on pointerdown, and
     * on mousedown, which is where Firefox moves the focus),
     * so the soft keyboard stays up and the active editor keeps its selection. Riding above the
     * keyboard is handled by {@link MobilePresenter} shrinking the surface to the visual viewport.
     *
     * A tab can put its own tools here (`command-bar-tools.svelte.ts`): the strip then draws those in
     * place of the editor's buttons, and only the contributed buttons naming that tab's file stay.
     * `off` disables every button, whichever set is showing, which a `fieldset` does for the tab's
     * snippets as much as for this file's own buttons.
     */
    import { onMount } from 'svelte'
    import { createSubscriber } from 'svelte/reactivity'

    import { editorContext, registerCommandBar } from '#lib/document/index.js'
    import {
        COMMAND_BAR_KIND,
        type CommandBarItem,
        listCommandBarItems,
        tryGetActiveCommandRegistry,
        tryGetActiveContributionRegistry,
    } from '#lib/surface/index.js'

    import { commandBarTools } from '#lib/surface/command-bar-tools.svelte.js'
    import { iconSvg } from '#lib/surface/icons.js'

    import HScrollbar from './HScrollbar.svelte'

    let {
        off = false,
        forDialog = false,
    }: {
        off?: boolean
        /**
         * The bar drawn over a dialog for the editor in it (`MobilePresenter.svelte`): always the
         * editor's buttons. A tab's tools act on the tab behind the dialog, never on its editor.
         */
        forDialog?: boolean
    } = $props()

    const tools = $derived(forDialog ? null : commandBarTools.current)

    // The Client's own buttons are registered before this mounts, and an extension's come and go
    // as it starts or is switched off, so the list is read again whenever one is added or taken back.
    const contributions = tryGetActiveContributionRegistry()
    const watchItems = createSubscriber((update) => contributions?.subscribe(COMMAND_BAR_KIND, update) ?? (() => {}))
    const items = $derived.by<CommandBarItem[]>(() => {
        watchItems()
        return contributions ? listCommandBarItems(contributions) : []
    })
    /** Beside a tab's tools, only what names that tab's file. */
    function besideTools(item: CommandBarItem): boolean {
        return !tools || !!item.files?.includes(tools.file)
    }
    /** A contextual group's buttons exist only while the caret is on their subject. */
    function shown(item: CommandBarItem): boolean {
        if (!besideTools(item)) return false
        if (item.contextualGroup === 'table') return editorContext.table !== null
        if (item.contextualGroup === 'spelling') return editorContext.misspelling
        if (item.contextualGroup === 'task') return editorContext.task
        return true
    }
    const startItems = $derived(items.filter((i) => (i.align ?? 'start') === 'start' && shown(i)))
    const endItems = $derived(items.filter((i) => i.align === 'end' && besideTools(i)))

    let stripEl = $state<HTMLDivElement>()

    // Another set of buttons starts at its first, wherever the last one had been scrolled to.
    $effect(() => {
        void tools
        if (stripEl) stripEl.scrollLeft = 0
    })

    // The bullet button's gate scans the document's fences on a bullet at column 0, so the editor
    // context computes it only while a bar is mounted to show it (editor-context.svelte.ts).
    onMount(() => registerCommandBar())

    /**
     * Disabled when the button's gate says its command would do nothing here: outliner-only
     * buttons off a bullet, the task toggle on a heading / in code / in frontmatter, Indent there
     * too except on a form-1 opener, the bullet toggle on a nested bullet (`view/task-toggleable.ts`),
     * undo and redo on an empty history stack, every editing button on a locked Protected Document,
     * and every button that does not write words in the Question field.
     */
    function offInThisEditor(item: CommandBarItem): boolean {
        // The Question field draws only the words: a button about a line or a Block is off there, and the
        // bar keeps its layout (Editor Content Rules → The Question field).
        if (editorContext.wordsOnly && !item.writesWords) return true
        if (item.writableOnly && !editorContext.bodyWritable) return true
        if (item.taskToggleOnly && !editorContext.taskToggleable) return true
        if (item.bulletToggleOnly && !editorContext.bulletToggleable) return true
        if (item.convertibleOnly && !editorContext.indentable) return true
        if (offForTheTable(item)) return true
        if (item.undoOnly && !editorContext.canUndo) return true
        if (item.redoOnly && !editorContext.canRedo) return true
        return offForItsLine(item)
    }

    /** A table button where it has nothing to act on: no table can go here, or the row or column is the table's last. */
    function offForTheTable(item: CommandBarItem): boolean {
        if (item.tableInsertOnly && !editorContext.tableInsertable) return true
        if (item.tableRowOnly && !(editorContext.table && editorContext.table.bodyRow >= 0)) return true
        return item.tableMultiColumnOnly === true && !(editorContext.table && editorContext.table.columns > 1)
    }

    /**
     * An outliner's button off a bullet. The Text Editor has no outline and no Command Menu, so there
     * it is every button that does not act on a line of text.
     */
    function offForItsLine(item: CommandBarItem): boolean {
        if (editorContext.textFile) return item.markdownOnly === true || (item.outlinerOnly === true && !item.actsOnTextLines)
        return item.outlinerOnly === true && !editorContext.inOutlinerBlock
    }

    /** A file is in front that this button does not work on. */
    function offForThisFile(item: CommandBarItem): boolean {
        return !!item.files && editorContext.fileInFront !== null && !item.files.includes(editorContext.fileInFront)
    }

    /** Off in this editor, or a button that does not work on the file in front. */
    function disabled(item: CommandBarItem): boolean {
        return item.files && editorContext.fileInFront !== null ? offForThisFile(item) : offInThisEditor(item)
    }

    /** A toggle button's `aria-pressed`. Undefined on every other button, which renders no attribute. */
    function pressed(item: CommandBarItem): boolean | undefined {
        if (item.pressed === 'bullet') return editorContext.bulletToggleOn
        return undefined
    }

    /** Run the button's Command; a menu it opens is handed the button's box, so it rises from there. */
    function run(item: CommandBarItem, button: HTMLElement) {
        const reg = tryGetActiveCommandRegistry()
        if (!reg?.has(item.command)) return
        const { left, top, right, bottom } = button.getBoundingClientRect()
        void reg.execute(item.command, item.anchored ? { anchor: { left, top, right, bottom } } : item.args)
    }

    // The icon table is shared with the slash menu and the asset action icons (surface/icons.ts).
    const svg = (name: string) => iconSvg(name, { size: 18 })
</script>

{#snippet barButton(item: CommandBarItem)}
    <button
        class={['command-bar__btn', { slash: item.icon === 'slash' }]}
        data-testid="command-bar-button"
        data-command={item.command}
        tabindex={-1}
        disabled={disabled(item)}
        aria-pressed={pressed(item)}
        data-tooltip={item.label}
        aria-label={item.label}
        onpointerdown={(e) => e.preventDefault()}
        onmousedown={(e) => e.preventDefault()}
        onclick={(event) => run(item, event.currentTarget)}
    >
        <!-- Icon markup from the in-repo icon table, never user or document content. -->
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html svg(item.icon)}
    </button>
{/snippet}

<fieldset class="command-bar" data-testid="command-bar" disabled={off} aria-label="Command Bar">
    <div class="command-bar__row">
        <div class="command-bar__buttons" bind:this={stripEl}>
            {#if tools}{@render tools.strip()}{/if}
            {#each startItems as item (item.id)}
                {@render barButton(item)}
            {/each}
        </div>
        {#if endItems.length || tools}
            <div class="command-bar__pinned" data-testid="command-bar-pinned">
                {#if tools}{@render tools.pinned()}{/if}
                {#each endItems as item (item.id)}
                    {@render barButton(item)}
                {/each}
            </div>
        {/if}
    </div>
    <HScrollbar target={stripEl} testid="command-bar-scroll" />
</fieldset>

<style>
    .command-bar {
        display: flex;
        flex-direction: column;
        /* A fieldset is as wide as its content unless told otherwise, and has its own box to clear. */
        min-width: 0;
        margin: 0;
        padding: 0;
        border: 0;
        background: var(--gk-surface-1);
        border-top: 1px solid var(--gk-border-soft);
    }
    .command-bar__row {
        display: flex;
        align-items: center;
        min-width: 0;
    }
    .command-bar__buttons {
        display: flex;
        gap: 0.4rem;
        padding: 0.35rem 0.5rem;
        flex: 1;
        overflow-x: auto;
        min-width: 0;
        /* Hide the native scrollbar — the dedicated HScrollbar replaces it. */
        scrollbar-width: none;
    }
    .command-bar__buttons::-webkit-scrollbar {
        display: none;
    }
    /* The pinned group sits at the right end and never scrolls away. */
    .command-bar__pinned {
        display: flex;
        gap: 0.4rem;
        flex: none;
        padding: 0.35rem 0.5rem;
        border-left: 1px solid var(--gk-border-soft);
    }
    .command-bar :global(.command-bar__btn) {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        box-sizing: border-box;
        width: 2.4rem;
        height: 2.2rem;
        border: 1px solid var(--gk-border-soft);
        border-radius: 6px;
        background: transparent;
        color: inherit;
        cursor: pointer;
        /* Buttons must not consume the touch as a scroll/zoom gesture. */
        touch-action: manipulation;
    }
    /* A finger needs a 44 CSS px target. */
    @media (pointer: coarse) {
        .command-bar :global(.command-bar__btn) {
            width: 2.75rem;
            height: 2.75rem;
        }
    }
    /* The display above would beat Tailwind's utility, which sits in a lower layer. */
    @media (width < 40rem) {
        .command-bar :global(.command-bar__btn.max-sm\:hidden) {
            display: none;
        }
    }
    /* A toggle that is on: a neutral fill and a firmer edge that stay at rest. The icon keeps the
       bar's own colour, as on every other button. */
    .command-bar :global(.command-bar__btn[aria-pressed='true']) {
        background: var(--gk-surface-2);
        border-color: var(--gk-border-strong, var(--gk-border-soft));
    }
    .command-bar :global(.command-bar__btn:active:not(:disabled)) {
        background: var(--gk-surface-2);
    }
    .command-bar :global(.command-bar__btn:disabled) {
        opacity: 0.35;
        cursor: default;
    }
    /* The slash button leads and is visually primary (it opens the Command Menu). */
    .command-bar :global(.command-bar__btn.slash) {
        font-weight: 600;
        border-color: var(--gk-border-strong, var(--gk-border-soft));
    }
    .command-bar :global(.command-bar__btn svg) {
        display: block;
    }
</style>
