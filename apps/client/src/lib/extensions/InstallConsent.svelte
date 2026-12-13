<script lang="ts">
    /**
     * What installing a release from the Extension Directory agrees to, said before the person
     * presses Install. Settings and an extension's address both offer Install, and both show this,
     * so they say the same.
     *
     * A release that runs in frames reaches only the hosts its manifest names and uses a guarded
     * part of the Extension API only with the permission its manifest names (ADR 0236), so this
     * reads the release's package first and lists exactly those. A release that runs in the page
     * can reach what the page can, and is told as that. `ready` is true once the list is shown:
     * whoever draws the Install button holds the install until then.
     */
    import { onMount } from "svelte";

    import { consentLines, type ReleaseAsk } from "./consent";
    import type { ExtensionDirectory } from "./directory";
    import type { DirectoryExtension, DirectoryRelease } from "./directory-format";

    let {
        name,
        id,
        directory,
        extension,
        release,
        ready = $bindable(false),
    }: {
        name: string;
        id: string;
        directory: Pick<ExtensionDirectory, "asks">;
        /** The release to read. Whoever draws this keys it by the release, so another release is read afresh. */
        extension: DirectoryExtension;
        release: DirectoryRelease;
        ready?: boolean;
    } = $props();

    type Read = { state: "reading"; slow: boolean } | { state: "ready"; ask: ReleaseAsk } | { state: "failed"; message: string };
    let read = $state<Read>({ state: "reading", slow: false });
    /** The read under way. An answer to an earlier one, or one that comes after this is gone, is dropped. */
    let latest = 0;

    async function readRelease() {
        const mine = ++latest;
        read = { state: "reading", slow: false };
        ready = false;
        // Said only when the read takes long enough to notice, so a quick one never flashes it.
        const slow = setTimeout(() => {
            if (mine === latest) read = { state: "reading", slow: true };
        }, 300);
        try {
            const ask = await directory.asks(extension, release);
            if (mine !== latest) return;
            read = { state: "ready", ask };
            ready = true;
        } catch (error) {
            if (mine === latest) read = { state: "failed", message: error instanceof Error ? error.message : String(error) };
        } finally {
            clearTimeout(slow);
        }
    }

    onMount(() => {
        void readRelease();
        return () => {
            latest++;
        };
    });
</script>

<!-- A height kept while the release is read, so the buttons under it do not jump when the list arrives. -->
<div {id} class="min-h-28 space-y-1 text-sm text-neutral-950 dark:text-neutral-100" aria-busy={read.state === "reading"} data-testid="install-consent" data-state={read.state}>
    {#if read.state === "ready"}
        {#if read.ask.framed}
            <p>{name} will run in EtherPK, on this device and on your other devices where you sync with your account. EtherPK lets it:</p>
            <ul class="list-disc space-y-0.5 pl-5" data-testid="install-consent-lines">
                {#each consentLines(read.ask) as line (line)}
                    <li>{line}</li>
                {/each}
            </ul>
            {#if read.ask.hosts.length === 0}
                <p data-testid="install-consent-no-hosts">EtherPK does not let it connect to any website.</p>
            {/if}
            <p>It was reviewed before it was listed, and each new release is reviewed before it reaches you. A release that asks for more waits until you agree.</p>
        {:else}
            <p>{name} will run in EtherPK's own page, on this device and on your other devices where you sync with your account. It can:</p>
            <ul class="list-disc space-y-0.5 pl-5" data-testid="install-consent-lines">
                {#each consentLines(read.ask) as line (line)}
                    <li>{line}</li>
                {/each}
            </ul>
            <p>It was reviewed before it was listed, and each new release is reviewed before it reaches you.</p>
        {/if}
    {:else if read.state === "failed"}
        <p class="text-(--gk-text-warning)" role="alert" data-testid="install-consent-failure">What {name} asks for couldn't be read: {read.message}</p>
        <button type="button" class="gk-button" onclick={readRelease} data-testid="install-consent-retry">Try again</button>
    {:else if read.slow}
        <p class="text-neutral-500 dark:text-neutral-400" role="status" data-testid="install-consent-reading">Reading what {name} asks for…</p>
    {/if}
</div>
