<script lang="ts">
    /**
     * The setting that makes EtherPK the app markdown files open in (ADR 0234). Shown in a Native App
     * only: the system's own settings decide, and this sets them where the system lets it, opens them
     * where it does not, and on Android says how to choose EtherPK as a file opens.
     */
    import type { DefaultAppState } from '@appsoftwareltd/etherpk-native-bridge'

    import { nativeBridge } from './bridge.js'
    import { defaultAppFailureWords, defaultAppWords, madeDefaultWords } from './default-app-words.js'

    const bridge = nativeBridge()
    const platform = bridge?.info.platform ?? null
    const canSet = bridge?.info.features.defaultApp === true

    let opensIn = $state<DefaultAppState | null>(null)
    /** What the last press did, or why it failed. */
    let after = $state<{ text: string; failed: boolean } | null>(null)
    let busy = $state(false)

    // Asked once, as the setting is shown: the person may change it in the system's settings while
    // EtherPK runs, and a press asks again.
    $effect(() => {
        if (!bridge || !canSet) return
        let gone = false
        bridge.call('shell.defaultApp', {}).then(
            (answer) => { if (!gone) opensIn = answer.state },
            (error: unknown) => {
                console.warn('[native] whether EtherPK opens markdown files could not be told', error)
                if (!gone) opensIn = 'unknown'
            },
        )
        return () => { gone = true }
    })

    const words = $derived(platform === null ? null : defaultAppWords(platform, canSet, opensIn))

    async function makeDefault(): Promise<void> {
        if (!bridge || busy) return
        busy = true
        after = null
        try {
            const { outcome } = await bridge.call('shell.makeDefault', {})
            after = { text: madeDefaultWords(outcome), failed: false }
            if (outcome === 'done') opensIn = 'default'
        } catch (error) {
            console.error('[native] EtherPK could not be made the default for markdown files', error)
            after = { text: defaultAppFailureWords(platform!), failed: true }
        } finally {
            busy = false
        }
    }
</script>

{#if words}
    <div class="space-y-2" data-testid="default-app">
        <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="default-app-state" data-state={opensIn ?? 'asking'}>{words.text}</p>
        {#if words.action}
            <button type="button" class="gk-button" aria-busy={busy} aria-describedby="default-app-after" data-testid="default-app-make" onclick={() => void makeDefault()}>
                {words.action}
            </button>
        {/if}
        <!-- Polite: what the press did, read where the button is. -->
        <p id="default-app-after" class={['text-sm', after?.failed ? 'text-(--gk-text-danger)' : 'text-neutral-600 dark:text-neutral-400']} role="status" data-testid="default-app-after">
            {after?.text ?? ''}
        </p>
    </div>
{/if}
