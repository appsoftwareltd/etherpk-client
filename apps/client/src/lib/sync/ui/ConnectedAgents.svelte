<script lang="ts">
    /**
     * The agents signed in to one Sync Server, each with Revoke: where a person cuts off an agent
     * on a device they can no longer reach (connected-agents.ts). Shown in the Agents tab for a
     * server this device is signed in to. A server held with an access token has its own page for
     * this, since a token may not list or revoke tokens.
     *
     * Revoking is asked about in place, with what it does, because the agent has to be logged in
     * again afterwards. The list is read when this is shown and again after a failed read on
     * request. It is never guessed at: a row goes only once the server has said the token is revoked.
     */
    import { onMount, tick } from "svelte";

    import { delayedFlag } from "@appsoftwareltd/etherpk-shared/delayed";

    import { iconSvg } from "#lib/surface/icons.js";

    import {
        agentTokensOf,
        describeAgentTokenExpiry,
        describeAgentTokenUse,
        revokeFailureMessage,
        wasAlreadyRevoked,
        type AccessTokenRecord,
        type AgentTokensAccess,
    } from "./connected-agents";

    const {
        access,
        serverName,
    }: {
        access: AgentTokensAccess;
        /** The server as copy names it (`syncServerName`). */
        serverName: string;
    } = $props();

    type ListState =
        | { phase: "loading" }
        /** `listedAt` is what "Last used 3 hours ago" is measured from. */
        | { phase: "ready"; agents: AccessTokenRecord[]; listedAt: Date }
        | { phase: "failed" };
    let list = $state<ListState>({ phase: "loading" });
    // Each read is numbered, so an answer that arrives after a newer read began is dropped.
    let latestRead = 0;
    const showLoading = delayedFlag(() => list.phase === "loading");

    /** The agent whose question is showing. */
    let confirming = $state<string | null>(null);
    /** The agent whose revoke is in flight. */
    let revoking = $state<string | null>(null);
    let failure = $state<{ id: string; message: string } | null>(null);
    /** What the last revoke did, said above the list because its row is gone. */
    let outcome = $state<string | null>(null);
    let outcomeLine = $state<HTMLParagraphElement>();
    /** The row whose Revoke button takes focus back after Cancel. */
    let returnFocusTo = $state<string | null>(null);

    async function read() {
        const request = ++latestRead;
        list = { phase: "loading" };
        try {
            const tokens = await access.list();
            if (request !== latestRead) return;
            list = { phase: "ready", agents: agentTokensOf(tokens), listedAt: new Date() };
        } catch {
            if (request !== latestRead) return;
            list = { phase: "failed" };
        }
    }
    onMount(() => void read());

    function ask(agent: AccessTokenRecord) {
        if (revoking) return;
        failure = null;
        returnFocusTo = null;
        confirming = agent.id;
    }

    function cancel(agent: AccessTokenRecord) {
        if (revoking) return;
        confirming = null;
        returnFocusTo = agent.id;
    }

    async function revoke(agent: AccessTokenRecord) {
        // Guard the handler, not only the button: a second press must not ask again.
        if (revoking) return;
        revoking = agent.id;
        failure = null;
        outcome = null;
        try {
            await access.revoke(agent.id);
            await finish(agent, `Revoked "${agent.name}".`);
        } catch (error) {
            if (wasAlreadyRevoked(error)) await finish(agent, `"${agent.name}" was already revoked.`);
            else failure = { id: agent.id, message: revokeFailureMessage(agent, error) };
        } finally {
            revoking = null;
        }
    }

    /** The server has said the token is revoked: drop its row and say so where focus can land. */
    async function finish(agent: AccessTokenRecord, message: string) {
        if (list.phase === "ready") list = { ...list, agents: list.agents.filter((entry) => entry.id !== agent.id) };
        confirming = null;
        outcome = message;
        await tick();
        outcomeLine?.focus();
    }

    function focusOnShow(node: HTMLElement) {
        node.focus();
    }

    function onRowKeydown(event: KeyboardEvent, agent: AccessTokenRecord) {
        if (event.key === "Escape" && confirming === agent.id && !revoking) {
            // Escape answers the question alone: a dialog this list is shown in, such as a graph's
            // Settings, stays open (the shared Dialog leaves a prevented Escape to its content).
            event.preventDefault();
            event.stopPropagation();
            cancel(agent);
        }
    }
</script>

<div class="space-y-3 border-t border-neutral-900/10 pt-4 dark:border-neutral-100/15" data-testid="connected-agents">
    <h3 class="text-base font-semibold text-neutral-950 dark:text-neutral-100">Agents signed in to {serverName}</h3>
    <p class="text-sm text-neutral-600 dark:text-neutral-400">
        Each agent's device holds an Agent Token, which can read and write your graphs and their files, and nothing else. Revoke one to cut off a device you
        cannot reach.
    </p>
    {#if outcome}
        <p bind:this={outcomeLine} tabindex="-1" role="status" data-testid="connected-agents-outcome" class="text-sm text-neutral-950 outline-none dark:text-neutral-100">
            {outcome}
        </p>
    {/if}
    {#if list.phase === "loading"}
        <!-- Held back briefly, so a fast answer never flashes it. The line keeps its height either way. -->
        <p class="min-h-5 text-sm text-neutral-600 dark:text-neutral-400" role="status" data-testid="connected-agents-loading">
            {#if showLoading.current}Reading the list of agents…{/if}
        </p>
    {:else if list.phase === "failed"}
        <div class="flex flex-wrap items-center gap-2" data-testid="connected-agents-failed">
            <p class="text-sm text-red-700 dark:text-red-300" role="alert">
                The list of agents could not be read because {serverName} did not answer. Check your connection and try again.
            </p>
            <button type="button" class="gk-button" onclick={() => void read()}>Try again</button>
        </div>
    {:else if list.agents.length === 0}
        <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="connected-agents-empty">No agent is signed in to {serverName}.</p>
    {:else}
        {@const listedAt = list.listedAt}
        <ul class="divide-y divide-neutral-900/10 rounded-xl border border-neutral-900/15 bg-white dark:divide-neutral-100/15 dark:border-neutral-100/20 dark:bg-white/5">
            {#each list.agents as agent (agent.id)}
                {@const expiry = describeAgentTokenExpiry(agent)}
                <!-- Escape cancels the question from any control in the row. -->
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <li class="space-y-2 p-4" data-testid="connected-agent" onkeydown={(event) => onRowKeydown(event, agent)}>
                    <div class="flex flex-wrap items-start justify-between gap-3">
                        <div class="flex min-w-0 items-start gap-3">
                            <span class="mt-0.5 shrink-0 text-neutral-600 dark:text-neutral-400">
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
                                {@html iconSvg("headless-client", { size: 20 })}
                            </span>
                            <div class="min-w-0">
                                <p class="truncate text-sm font-medium text-neutral-950 dark:text-neutral-100" title={agent.name} data-testid="connected-agent-name">
                                    {agent.name}
                                </p>
                                <p class="font-mono text-sm text-neutral-600 dark:text-neutral-400">{agent.prefix}…</p>
                                <p class="text-sm text-neutral-600 dark:text-neutral-400">{describeAgentTokenUse(agent, listedAt)}</p>
                                {#if expiry}
                                    <p class="text-sm text-neutral-600 dark:text-neutral-400">{expiry}</p>
                                {/if}
                            </div>
                        </div>
                        {#if confirming !== agent.id}
                            <button
                                type="button"
                                class="gk-button"
                                data-testid="connected-agent-revoke"
                                aria-label={`Revoke ${agent.name}`}
                                onclick={() => ask(agent)}
                                {@attach returnFocusTo === agent.id ? focusOnShow : null}
                            >
                                Revoke
                            </button>
                        {/if}
                    </div>
                    {#if confirming === agent.id}
                        <div class="space-y-2" data-testid="connected-agent-confirm">
                            <p class="text-sm text-neutral-950 dark:text-neutral-100">
                                Revoke "{agent.name}"? The agent on that device can no longer read or write your graphs. To use the agent again, log in with a
                                new Agent Setup Code.
                            </p>
                            <div class="flex flex-wrap items-center gap-2">
                                <!-- Focus starts on the answer that changes nothing, so a stray Enter revokes nothing. -->
                                <button type="button" class="gk-button" disabled={revoking === agent.id} onclick={() => cancel(agent)} {@attach focusOnShow}>
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    class="gk-button gk-button--danger disabled:cursor-progress"
                                    data-testid="connected-agent-revoke-confirm"
                                    disabled={revoking === agent.id}
                                    onclick={() => void revoke(agent)}
                                >
                                    {revoking === agent.id ? "Revoking…" : "Revoke"}
                                </button>
                            </div>
                        </div>
                    {/if}
                    {#if failure?.id === agent.id}
                        <p class="text-sm text-red-700 dark:text-red-300" role="alert" data-testid="connected-agent-error">{failure.message}</p>
                    {/if}
                </li>
            {/each}
        </ul>
    {/if}
</div>
