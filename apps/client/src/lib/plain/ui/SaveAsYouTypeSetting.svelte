<script lang="ts">
    /**
     * **Save as you type**, in a [[Plain Folder]]'s settings (ADR 0235): off, a file changes on disk
     * only when the person saves it. The person's own, kept with their settings, so it applies at once
     * to every Plain Folder and Single File.
     */
    import { createSubscriber } from 'svelte/reactivity'

    import { personSettings } from '#lib/person-settings/person-settings.js'

    import { saveAsYouType, setSaveAsYouType } from '../save-as-you-type'

    const settings = personSettings()
    const watchSetting = createSubscriber((update) => settings.subscribe(update))
    const on = $derived.by(() => {
        watchSetting()
        return saveAsYouType(settings)
    })
</script>

<div class="grid gap-1.5" data-testid="save-as-you-type-setting">
    <label class="flex items-start gap-2 text-sm text-(--gk-text-strong)">
        <input
            type="checkbox"
            class="gk-checkbox mt-0.5"
            checked={on}
            aria-describedby="save-as-you-type-hint"
            data-testid="save-as-you-type"
            onchange={(event) => setSaveAsYouType(settings, event.currentTarget.checked)}
        />
        <span>Save as you type</span>
    </label>
    <p class="gk-hint" id="save-as-you-type-hint">
        Saves each edit to its file a moment after you make it. When this is off, a file changes only when you save it.
        This setting is per user across all Plain Folders.
    </p>
</div>
