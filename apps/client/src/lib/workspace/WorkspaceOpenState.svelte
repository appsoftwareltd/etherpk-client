<script lang="ts">
    import { THIS_PLACE, THIS_PLACE_START } from '#lib/native/place.js'
    import OpeningNotice from '#lib/components/OpeningNotice.svelte'
    import InstallOffer from '#lib/install/InstallOffer.svelte'
    import { managedSignInOnClick } from '#lib/auth/managed-sign-in.js'
    import { managedSignInHref, syncConnectHref } from '#lib/auth/sign-in-links.js'
    import { isNativeApp } from '#lib/native/bridge.js'

    import type { AccessLossNotice } from '#lib/sync/access-loss.js'
    import { syncServerName } from '#lib/sync/sync-connection.js'

    import type { MissingGraphDiagnosis } from './graph-availability'
    import { LOST_GRAPH_FOLDER, LOST_GRAPH_FOLDER_NEXT } from './lost-folder-copy'
    import { openProgressLine } from './open-progress-line'

    let {
        phase,
        loadingStep,
        indexed,
        message,
        missing = null,
        settingUp = false,
        setupError = null,
        granting = false,
        grantError = null,
        folderLost = false,
        shareWaiting = false,
        shareLanded = false,
        accessLost = null,
        downloading = false,
        downloadError = null,
        returnPath,
        heldCopyUnsent = null,
        heldCopyDownloaded = false,
        removingHeldCopy = false,
        removeHeldCopyError = null,
        ongrant,
        onback,
        onretry,
        onsetup,
        ondownload,
        onremoveheldcopy,
        ondownloadheldcopy,
        onkeepheldcopy,
    }: {
        phase: 'loading' | 'needs-permission' | 'needs-unlock' | 'ready' | 'missing' | 'error' | 'access-lost'
        loadingStep: 'opening' | 'loading' | 'indexing'
        indexed: { done: number; total: number } | null
        message: string
        /** Why the registry had no usable record, once the `missing` phase has worked it out. */
        missing?: MissingGraphDiagnosis | null
        /** "Set it up here" is running: the registry write and the open that follows. */
        settingUp?: boolean
        /** Why "Set it up here" failed, in user copy. */
        setupError?: string | null
        /** Grant access has asked, and the browser has not answered yet. */
        granting?: boolean
        /** Why Grant access did not get the folder, in user copy. */
        grantError?: string | null
        /** The folder is one an installed app can no longer reach: it is chosen again, not granted. */
        folderLost?: boolean
        /**
         * A [[Share Target]] share is waiting for this graph (ADR 0087). A stalled open says the
         * text is safe and will land once the graph opens; a failed one says where to take it.
         */
        shareWaiting?: boolean
        /** The waiting share is held on this device while the rest of the open carries on; it goes into the journal after. */
        shareLanded?: boolean
        /**
         * Why the graph stopped syncing for good: what happened, and the way back in. Shown in
         * the `access-lost` phase.
         */
        accessLost?: AccessLossNotice | null
        /** The unsent changes' download is being built. */
        downloading?: boolean
        /** Why the download failed, in user copy. */
        downloadError?: string | null
        /** The page to come back to after signing in or connecting: this one. */
        returnPath: string
        /**
         * Documents with changes the server never received in the copy a lost membership left
         * (`missing.kind === 'no-longer-member'`), once removing the copy found some. Null until then.
         */
        heldCopyUnsent?: number | null
        /** Those changes have been downloaded. */
        heldCopyDownloaded?: boolean
        /** The copy is being checked or removed. */
        removingHeldCopy?: boolean
        /** Why removing the copy failed, in user copy. */
        removeHeldCopyError?: string | null
        ongrant: () => void
        onback: () => void
        /** Retry the open that failed. Absent means only "back" is offered. */
        onretry?: () => void
        /** Register the graph on this device and open it (`missing.kind === 'available'`). */
        onsetup?: () => void
        /** Download the documents whose changes will not be sent. */
        ondownload?: () => void
        /** Remove the copy a lost membership left on this device, unsent changes counted first. */
        onremoveheldcopy?: () => void
        /** Download the unsent changes in that copy. */
        ondownloadheldcopy?: () => void
        /** Keep the copy after seeing its unsent changes. */
        onkeepheldcopy?: () => void
    } = $props()

    /** Where the graph's server is, for copy that names it. */
    const nameOf = syncServerName

    /**
     * The notice replaces an editor the person may have been typing in, so focus moves to its
     * heading: a keyboard or screen reader user hears what happened instead of being left on a
     * hidden element.
     */
    function focusOnShow(node: HTMLElement) {
        node.focus()
    }
</script>

<!-- The shared text is in sessionStorage, not on this page, so the notice has to say it is safe
     (rule 4 of the interaction standard): waiting behind a prompt, or waiting for another graph. -->
<!-- What stands in for "Opening your notes…" once documents are being counted. -->
{#snippet openCount()}
    {#if indexed && loadingStep !== 'opening'}
        <div class="notice__count">
            <!-- The count changes per document; inside a live region that is a running
                 commentary. The <progress> beside it carries the same numbers on demand. -->
            <p aria-hidden="true" data-testid="graph-loading-indexing">{openProgressLine(loadingStep, indexed)}</p>
            <progress
                max={indexed.total}
                value={indexed.done}
                aria-label={loadingStep === 'loading' ? 'Loading documents' : 'Indexing documents'}
            ></progress>
        </div>
    {/if}
{/snippet}

{#snippet shareWaits()}
    {#if shareWaiting}
        <p data-testid="share-waiting" class="notice__share">
            What you shared will go into the journal once the graph opens.
        </p>
    {/if}
{/snippet}

{#snippet shareStranded()}
    {#if shareWaiting}
        <p data-testid="share-waiting" class="notice__share">
            What you shared is still waiting. <a class="gk-link" href="/share" data-testid="share-choose-another">Choose another graph</a>
        </p>
    {/if}
{/snippet}

{#if phase === 'loading'}
    <!-- The notice the steps before this one showed too (OpeningNotice.svelte), so the open reads as one wait. -->
    <OpeningNotice testid="graph-loading" status={loadingStep !== 'opening' && indexed ? openCount : undefined}>
        <!-- The share lands as soon as the graph's store is reachable, before the index and the
             presenter, so the line flips to "Added" while the sweep is still running. -->
        {#if shareLanded}
            <p data-testid="share-landed" class="notice__share">Kept on this device. It goes into the journal once the graph opens.</p>
        {:else if shareWaiting}
            <p data-testid="share-waiting" class="notice__share">Keeping what you shared on this device…</p>
        {/if}
    </OpeningNotice>
{:else if phase === 'missing'}
    <!-- One registry miss, several causes (graph-availability.ts). The notice names the one
         that applies, because "not in this browser" sent a user whose graph the server still
         listed towards Reset (2026-09-01), when the fix was the registry write below. -->
    <div class="notice" data-testid="graph-missing" data-kind={missing?.kind ?? 'unknown'}>
        {#if missing?.kind === 'available'}
            <h2>This graph is on your account but not set up in {THIS_PLACE}.</h2>
            <p>
                The sync server lists you as {missing.role === 'owner' ? 'its owner' : 'a Player'}.
                Setting it up here registers it in {THIS_PLACE} and your notes sync down as usual.
                Nothing is deleted{missing.staleRecord
                    ? ` - the details ${THIS_PLACE} held for it under another sign-in are replaced.`
                    : '.'}
            </p>
            {#if setupError}
                <p role="alert" class="notice__error">{setupError}</p>
            {/if}
            <div class="notice__actions">
                <button class="gk-button gk-button--primary" data-testid="graph-setup-here" onclick={onsetup} disabled={settingUp}>
                    {settingUp ? 'Setting up…' : 'Set it up here'}
                </button>
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else if missing?.kind === 'signed-out'}
            <h2>Sign in to open this graph</h2>
            <p>
                You are signed out of EtherPK in this {isNativeApp() ? 'app' : 'browser'}. Synced graphs open once you sign in,
                and you come back to this page.
            </p>
            <div class="notice__actions">
                <!-- A full load: /auth/login is a server route that hands over to the account site. An
                     installed app has no such route and signs in through its shell. -->
                <a class="gk-button gk-button--primary" data-testid="graph-missing-sign-in" href={managedSignInHref(returnPath)} onclick={managedSignInOnClick(returnPath)} data-sveltekit-reload>
                    Sign in
                </a>
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else if missing?.kind === 'token-rejected'}
            <h2>{nameOf(missing.serverOrigin)} did not accept this device's access token</h2>
            <p>
                It may have been revoked or have expired. Create a new token under Access tokens on
                the server, then add it in Sync settings, and this graph opens again.
            </p>
            <div class="notice__actions">
                <a class="gk-button gk-button--primary" data-testid="graph-missing-connect" href={syncConnectHref(returnPath)} data-sveltekit-reload>
                    Sync settings
                </a>
                <a class="gk-link self-center" href={`${missing.serverOrigin}/account/tokens`} rel="noopener">Access tokens</a>
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else if missing?.kind === 'not-connected'}
            <h2>This device is not connected to {nameOf(missing.serverOrigin)}</h2>
            <p>
                This graph syncs through {nameOf(missing.serverOrigin)}. Connect this device to it in
                Sync settings, and the graph opens again with everything {THIS_PLACE} holds.
            </p>
            <div class="notice__actions">
                <a class="gk-button gk-button--primary" data-testid="graph-missing-connect" href={syncConnectHref(returnPath)} data-sveltekit-reload>
                    Connect
                </a>
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else if missing?.kind === 'no-longer-member'}
            <h2>You no longer have access to this graph</h2>
            <p>
                Its owner deleted it, or you left it or were removed. {THIS_PLACE_START} still holds a
                copy - remove it to free the space. If you are invited again, accept the invite on
                the Dashboard.
            </p>
            {#if heldCopyUnsent}
                <p role="alert" class="notice__error" data-testid="graph-missing-unsent">
                    Changes to {heldCopyUnsent === 1 ? '1 document' : `${heldCopyUnsent.toLocaleString()} documents`}
                    in this copy never reached the server and are lost if you remove it.
                    {heldCopyDownloaded ? 'You have downloaded them.' : 'Download them first to keep them.'}
                </p>
            {/if}
            {#if removeHeldCopyError}
                <p role="alert" class="notice__error">{removeHeldCopyError}</p>
            {/if}
            <div class="notice__actions">
                {#if heldCopyUnsent}
                    <button class="gk-button" data-testid="graph-missing-download" onclick={ondownloadheldcopy}>Download unsent changes</button>
                    <button class="gk-button" data-testid="graph-missing-remove" onclick={onremoveheldcopy} disabled={removingHeldCopy} aria-busy={removingHeldCopy}>
                        {removingHeldCopy ? 'Removing…' : 'Remove anyway'}
                    </button>
                    <button class="gk-button" onclick={onkeepheldcopy}>Keep it</button>
                {:else}
                    <button class="gk-button" data-testid="graph-missing-remove" onclick={onremoveheldcopy} disabled={removingHeldCopy} aria-busy={removingHeldCopy}>
                        {removingHeldCopy ? 'Removing…' : 'Remove from this device'}
                    </button>
                    <button class="gk-button" onclick={onback}>Back to Dashboard</button>
                {/if}
            </div>
        {:else if missing?.kind === 'other-account'}
            <h2>This graph was set up here under a different sync account.</h2>
            <p>
                The account signed in now is not a member of it. Sign in as the account that set
                it up, or ask the graph's owner to invite this one.
            </p>
            <button class="gk-button justify-self-center" onclick={onback}>Back to Dashboard</button>
        {:else if missing?.kind === 'not-a-member'}
            <h2>That graph is not in {THIS_PLACE}.</h2>
            <p>
                Your sync account is not a member of it either. If someone shared it with you,
                accept their invite on the Dashboard.
            </p>
            <button class="gk-button justify-self-center" onclick={onback}>Back to Dashboard</button>
        {:else if missing?.kind === 'unknown' && missing.reason === 'server-unreachable'}
            <h2>That graph is not in {THIS_PLACE}.</h2>
            <p>
                The sync server could not be reached to check whether it is on your account. Check
                your connection, then try again.
            </p>
            <div class="notice__actions">
                {#if onretry}
                    <button class="gk-button" data-testid="graph-missing-retry" onclick={onretry}>Try again</button>
                {/if}
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else if missing?.kind === 'ready'}
            <!-- The open makes a ready record visible and carries on, so this shows only if the
                 registry could not be updated. -->
            <h2>This graph is ready to open.</h2>
            <div class="notice__actions">
                {#if onretry}
                    <button class="gk-button" data-testid="graph-missing-retry" onclick={onretry}>Open it</button>
                {/if}
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {:else}
            <h2>That graph is not in {THIS_PLACE}.</h2>
            <p>
                If it is a synced graph, connect your sync server in Sync settings on the Graphs
                page and open the graph from there.
            </p>
            <div class="notice__actions">
                <a class="gk-button gk-button--primary" href={syncConnectHref(returnPath)} data-sveltekit-reload>Sync settings</a>
                <button class="gk-button" onclick={onback}>Back to Dashboard</button>
            </div>
        {/if}
        {@render shareStranded()}
    </div>
{:else if phase === 'needs-permission'}
    <div class="notice" data-testid="graph-needs-permission">
        {#if folderLost}
            <p data-testid="graph-folder-lost">{LOST_GRAPH_FOLDER}</p>
            <p>{LOST_GRAPH_FOLDER_NEXT}</p>
        {:else}
            <p>EtherPK needs permission to read and write this graph's folder.</p>
        {/if}
        {#if grantError}
            <p role="alert" class="notice__error" data-testid="graph-grant-error">{grantError}</p>
        {/if}
        <div class="notice__actions">
            <!-- aria-disabled, not disabled: a disabled button loses focus, which would leave a
                 keyboard user on nothing when the refusal comes back. The handler ignores a second press. -->
            <button class="gk-button gk-button--primary" data-testid="graph-grant" onclick={ongrant} aria-disabled={granting} aria-busy={granting}>
                {#if folderLost}
                    {granting ? 'Waiting for the folder…' : 'Choose folder…'}
                {:else}
                    {granting ? 'Waiting for the browser…' : 'Grant access'}
                {/if}
            </button>
            <!-- The notice covers the whole workspace, and a person who refused needs a way out. -->
            <button class="gk-button" data-testid="graph-grant-back" onclick={onback}>Back to Dashboard</button>
        </div>
        <!-- Chrome and Edge on a computer keep an installed app's folder access between visits,
             so this question stops coming back; the offer shows only there. -->
        <div class="notice__offer">
            <InstallOffer moment="folder-access" text="Install EtherPK and Chrome keeps access to this folder, so you are not asked each time." />
        </div>
        {@render shareWaits()}
    </div>
{:else if phase === 'needs-unlock'}
    <div class="notice" data-testid="graph-needs-unlock">
        <h2>Unlock your notes</h2>
        <p>Approve this device from another device that is unlocked, or use your Recovery Code, to unlock your Encryption Keys here.</p>
        {@render shareWaits()}
    </div>
{:else if phase === 'access-lost' && accessLost}
    <div class="notice" data-testid="graph-access-lost" role="alert">
        <h2 tabindex="-1" {@attach focusOnShow}>{accessLost.title}</h2>
        <p>{accessLost.body}</p>
        {#if downloadError}
            <p role="alert" class="notice__error">{downloadError}</p>
        {/if}
        <div class="notice__actions">
            {#if accessLost.primary}
                <!-- A full load: /auth/login is a server route, and the connect form reads the URL on load. -->
                <a class="gk-button gk-button--primary" data-testid="graph-access-lost-primary" href={accessLost.primary.href} onclick={accessLost.primary.signIn ? managedSignInOnClick(returnPath) : undefined} data-sveltekit-reload>
                    {accessLost.primary.label}
                </a>
            {/if}
            {#if accessLost.canDownload && ondownload}
                <button class="gk-button" data-testid="graph-access-lost-download" onclick={ondownload} disabled={downloading} aria-busy={downloading}>
                    {downloading ? 'Preparing the download…' : 'Download unsent changes'}
                </button>
            {/if}
            <button class="gk-button" data-testid="graph-access-lost-back" onclick={onback}>Back to Dashboard</button>
        </div>
    </div>
{:else if phase === 'error'}
    <div class="notice" data-testid="graph-error" role="alert">
        <!-- `message` is already a full sentence from sync-error-copy.ts or
             folder-open-copy.ts: what happened,
             why, what next. Prefixing it here produced "Could not open the graph: Could not
             open the graph." -->
        <p>{message}</p>
        <!-- The notice covers the whole workspace, so with no controls the only way out was
             the browser's back button. -->
        <div class="notice__actions">
            {#if onretry}
                <button class="gk-button" data-testid="graph-error-retry" onclick={onretry}>Try again</button>
            {/if}
            <button class="gk-button" data-testid="graph-error-back" onclick={onback}>Back to Dashboard</button>
        </div>
        {@render shareStranded()}
    </div>
{/if}

<style>
    .notice {
        position: fixed;
        inset: 3.5rem 0 0 0;
        display: grid;
        place-content: center;
        gap: 0.75rem;
        text-align: center;
        color: var(--gk-text-default);
        max-width: 32rem;
        margin: 0 auto;
        padding: 1rem;
    }
    .notice h2 {
        font-size: 1.05rem;
        font-weight: 600;
        margin: 0;
    }
    .notice p {
        margin: 0;
    }
    .notice__error {
        color: var(--gk-text-danger, #b91c1c);
    }
    .notice__offer {
        max-width: 32rem;
        text-align: left;
    }
    .notice__offer:empty {
        display: none;
    }
    .notice__share {
        margin: 0;
        color: var(--gk-text-subtle, #737373);
    }
    /* As wide as the count's line alone, which never changes width (open-progress-line.ts), so a
       longer line beside it, such as the share notice, cannot stretch the bar part way through. */
    .notice__count {
        display: grid;
        gap: 0.5rem;
        justify-self: center;
        width: fit-content;
        max-width: 100%;
    }
    .notice__count p {
        margin: 0;
        font-family: var(--gk-mono);
        font-size: 0.875rem;
        /* Keeps the double space "Loading" is padded with. */
        white-space: pre-wrap;
    }
    /* The same track and fill as LoadingSweep above it. Theme tokens rather than the browser's
       own colours, and `appearance: none` so the browser draws what they say. */
    .notice__count progress {
        appearance: none;
        display: block;
        width: 100%;
        height: 0.375rem;
        border: 0;
        border-radius: 999px;
        overflow: hidden;
        background: var(--gk-border-soft);
    }
    .notice__count progress::-webkit-progress-bar {
        background: transparent;
    }
    .notice__count progress::-webkit-progress-value {
        border-radius: 999px;
        background: var(--gk-text-default);
    }
    .notice__count progress::-moz-progress-bar {
        border-radius: 999px;
        background: var(--gk-text-default);
    }
    /* The buttons are `gk-button`, and the way back in is the primary one. They do not wrap their
       labels, so the row wraps on a narrow screen. */
    .notice__actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        justify-content: center;
    }
    .notice h2:focus {
        outline: none;
    }
</style>
