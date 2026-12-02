<script lang="ts">
    /**
     * The tab limit (`tab-limit.ts`): a switch and a number on the General tab of a graph's settings
     * and in a [[Plain Folder]]'s settings. With the switch on, opening a tab that takes the editor
     * Panes over the number closes the tabs used longest ago.
     *
     * Both are the person's own, kept with their settings and not with the graph, so each applies
     * the moment it changes and a form's Save has nothing to commit for it. The number is kept as
     * it is typed once it is a limit. Text that is not a limit stays in the field with what to
     * enter, and the limit already kept goes on applying.
     */
    import { createSubscriber } from 'svelte/reactivity'

    import { personSettings } from '#lib/person-settings/person-settings.js'

    import { MAX_TAB_LIMIT, MIN_TAB_LIMIT, parseTabLimit, readTabLimit, setTabAutoClose, setTabLimit } from '../tab-limit'

    const settings = personSettings()
    // The settings live outside Svelte; reading them subscribes, so the row follows a change made
    // in another tab or on another device.
    const watchSetting = createSubscriber((update) => settings.subscribe(update))
    const kept = $derived.by(() => {
        watchSetting()
        return readTabLimit(settings)
    })

    // What is being typed, while it differs from the limit kept. Null shows the limit kept.
    let draft = $state<string | null>(null)
    // Text that is not a limit is called out once the person leaves the field, and from then on
    // as they type, until they enter a limit.
    let checked = $state(false)
    const invalid = $derived(checked && draft !== null && parseTabLimit(draft) === null)

    function typed(text: string) {
        const limit = parseTabLimit(text)
        if (limit === null) {
            draft = text
            return
        }
        draft = null
        checked = false
        setTabLimit(settings, limit)
    }

    function left() {
        if (draft !== null) checked = true
    }

    /** Enter keeps the limit. Left to the browser, it would submit the form the row sits in. */
    function keydown(event: KeyboardEvent) {
        if (event.key !== 'Enter') return
        event.preventDefault()
        left()
    }
</script>

<!-- The number as a field, then the switch under it with the help for both: 12px between two
     controls in a column, and 6px between the switch and its help, as within a field. -->
<div class="grid gap-3" data-testid="tab-limit-setting">
    <div class="gk-field">
        <label class="gk-label" for="tab-limit">Tabs to keep open</label>
        <input
            id="tab-limit"
            class="gk-input"
            type="number"
            inputmode="numeric"
            min={MIN_TAB_LIMIT}
            max={MAX_TAB_LIMIT}
            step="1"
            value={draft ?? String(kept.limit)}
            disabled={!kept.on}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? 'tab-limit-error tab-limit-hint' : 'tab-limit-hint'}
            data-testid="tab-limit"
            oninput={(event) => typed(event.currentTarget.value)}
            onblur={left}
            onkeydown={keydown}
        />
        {#if invalid}
            <p class="gk-error" id="tab-limit-error" role="alert" data-testid="tab-limit-error">
                The limit is still {kept.limit}. Enter a whole number from {MIN_TAB_LIMIT} to {MAX_TAB_LIMIT}.
            </p>
        {/if}
    </div>
    <div class="grid gap-1.5">
        <label class="flex items-start gap-2 text-sm text-(--gk-text-strong)">
            <input
                type="checkbox"
                class="gk-checkbox mt-0.5"
                checked={kept.on}
                aria-describedby="tab-limit-hint"
                data-testid="tab-limit-enabled"
                onchange={(event) => setTabAutoClose(settings, event.currentTarget.checked)}
            />
            <span>Close the oldest tabs automatically</span>
        </label>
        <p class="gk-hint" id="tab-limit-hint">
            {#if kept.on}
                When a tab you open takes the main area past the number above, EtherPK closes the tabs you used
                longest ago and shows a notice with Undo. A pinned tab and the tab in front of each pane stay open.
            {:else}
                Tabs stay open until you close them, and you can open as many as you like.
            {/if}
            These settings are per user across all graphs and Plain Folders, and apply on other devices for synced graphs.
        </p>
    </div>
</div>
