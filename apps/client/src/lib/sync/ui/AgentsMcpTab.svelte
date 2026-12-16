<script lang="ts">
    /**
     * The MCP Server part of the Agents tab: how an agent outside EtherPK reaches one graph (ADR
     * 0070, ADR 0072). A graph's Settings shows it for the open graph, and the Dashboard's Agents
     * tab shows it for the graph chosen in its picker (ADR 0147), so the two never say different
     * things. What it is about comes in `agents` (agents-tab.ts):
     *
     * - a synced graph: the numbered steps, with this graph's id in the registration, and how to
     *   take the graph, or every graph, away from the agent again;
     * - a folder on disk: its AGENTS.md, and the optional MCP server over the folder and its removal;
     * - a graph kept in the browser: why no agent can reach it;
     * - on the Dashboard only, a synced graph whose commands would not work yet (its keys are
     *   locked here, or its server is signed out), with the reason and the step that changes it;
     * - on the Dashboard only, no graph at all: logging an agent in, and the Agent Skill.
     *
     * Nothing here is a setting. The one secret is the Agent Setup Code, which lives in
     * `HeadlessClientSignIn` and nowhere else.
     */
    import { THIS_PLACE } from "#lib/native/place.js";
    import type { Snippet } from "svelte";

    import { iconSvg } from "#lib/surface/icons.js";

    import AgentCommandRow from "./AgentCommandRow.svelte";
    import {
        AGENT_SKILL_ROW,
        AGENT_TOOLS,
        type AgentsBlocked,
        type AgentsReachableProps,
        type AgentsTabProps,
        type AgentTool,
        diagramsSetupCommand,
        logoutEverywhereCommand,
        pluginInstallCommand,
        publishCommand,
        registerCommand,
        registerFolderCommand,
        registerNote,
        semanticSetupCommand,
        tokensPageUrl,
        unregisterStep,
    } from "./agents-tab";
    import type { AgentTokensAccess } from "./connected-agents";
    import ConnectedAgents from "./ConnectedAgents.svelte";
    import HeadlessClientSignIn from "./HeadlessClientSignIn.svelte";
    import { syncServerName } from "#lib/sync/sync-connection.js";

    const {
        agents,
        inGraph = true,
        picker,
    }: {
        agents: AgentsTabProps;
        /**
         * Shown inside the open graph's Settings, where the General tab is beside this one. False
         * on the Dashboard, which says to open the graph first.
         */
        inGraph?: boolean;
        /** The Dashboard's graph picker, drawn under the heading. */
        picker?: Snippet;
    } = $props();

    /**
     * Which agent the register command, and the step that removes the graph again, are spelled
     * for; the serve command is the same for all. Both selects show this one choice.
     */
    let agentTool = $state<AgentTool>("claude");
    let copied = $state(false);
    /** A failed copy, said beside the command it was for. */
    let copyError = $state<string | null>(null);

    async function copyRegistration(text: string) {
        copyError = null;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
            setTimeout(() => (copied = false), 2000);
        } catch {
            // No clipboard (an insecure context, a denied permission): the text is on screen
            // and selectable, so say that rather than failing silently.
            copyError = "Couldn't copy - select the command and copy it by hand.";
        }
    }

    const LINK = "gk-link";
    const GUIDE_URL = "https://docs.etherpk.com/using-ai-agents-with-your-notes";
</script>

<!-- The heading over the MCP Server sub-tab, which also stands alone when no extension adds a sub-tab. -->
{#snippet heading()}
    <h3 class="flex items-center gap-2 text-base font-semibold text-neutral-950 dark:text-neutral-100">
        <span class="text-neutral-600 dark:text-neutral-400">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
            {@html iconSvg("headless-client", { size: 20 })}
        </span>MCP Server
    </h3>
    {@render picker?.()}
{/snippet}

<!-- What the MCP server is for. `subject`: this graph, or the person's notes where no graph is chosen. -->
{#snippet intro(subject: string)}
    <p class="text-sm text-neutral-600 dark:text-neutral-400">
        Use to allow an AI agent on your device, such as Claude Code, Codex or VS Code, to read and modify {subject}. The agent connects to the MCP server that
        the EtherPK Headless Client runs.
    </p>
{/snippet}

<!-- Which agent the registration and its removal are spelled for. `name` is the select's
     accessible name, which tells the two apart where both are shown. -->
{#snippet toolSelect(testId: string, name: string)}
    <label class="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
        for
        <select
            bind:value={agentTool}
            class="gk-select"
            aria-label={name}
            data-testid={testId}
        >
            {#each AGENT_TOOLS as toolOption (toolOption.id)}
                <option value={toolOption.id}>{toolOption.label}</option>
            {/each}
        </select>
    </label>
{/snippet}

<!-- The registration for the chosen agent, with its copy button and where it goes. -->
{#snippet registration(text: string, commandTestId: string, copyTestId: string)}
    {@render commandBox(text, commandTestId, copyTestId)}
    <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="agents-register-note">{registerNote(agentTool)}</p>
{/snippet}

<!-- The registration command and its Copy button, and a failed copy's message. -->
{#snippet commandBox(text: string, commandTestId: string, copyTestId: string)}
    <div class="flex items-start gap-2">
        <pre
            class="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-neutral-900/10 dark:border-neutral-100/15 bg-neutral-50 dark:bg-white/5 p-3 font-mono text-sm"
            data-testid={commandTestId}>{text}</pre>
        <button
            type="button"
            onclick={() => copyRegistration(text)}
            class="gk-button shrink-0"
            data-testid={copyTestId}>{copied ? "Copied" : "Copy"}</button
        >
    </div>
    {#if copyError}
        <p role="status" class="text-sm text-red-700 dark:text-red-400">{copyError}</p>
    {/if}
{/snippet}

<!-- Step 2 for the chosen agent. With Claude Code, and a plugin to offer (pluginInstallCommand), it
     is a choice of two: the MCP server registration, first because it works for every agent and
     every graph, or the EtherPK plugin, which registers the same graph and adds the Agent Skill.
     Two registrations of one graph give Claude every tool twice, so the lead says to choose one,
     and each option says what it cannot do. Any other agent gets its one registration. `step` is
     the label's prefix on a synced graph, whose steps are numbered ("Step 2 "), and empty on a
     folder graph, whose MCP server is one optional section. -->
{#snippet registrationOrPlugin(props: AgentsReachableProps, text: string, commandTestId: string, copyTestId: string, step: string)}
    {@const plugin = agentTool === "claude" ? pluginInstallCommand(props) : null}
    {#if plugin}
        <div class="space-y-4 pt-1" data-testid="agents-claude-choice">
            <p class="text-sm text-neutral-950 dark:text-neutral-100">
                To let Claude Code use EtherPK's tools on this graph, either <strong>add the MCP server</strong> or
                <strong>install the EtherPK plugin</strong>. Use one of the two options (with both, Claude Code sees every EtherPK tool twice).
            </p>
            <div class="space-y-1" data-testid="agents-option-mcp">
                <span class="text-sm font-medium text-neutral-950 dark:text-neutral-100">{step}{step ? "(Option 1)" : "Option 1"}: Add the MCP server</span>
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    Adds this graph's MCP server to Claude Code for every project. Run it in a terminal on the agent's device.
                </p>
                {@render commandBox(text, commandTestId, copyTestId)}
                <ul class="list-disc space-y-0.5 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
                    <li>Run it once for each graph you want Claude to use.</li>
                    <li>Adds no skill. To have Claude create and publish a new blog, docs or wiki folder, add the EtherPK skill under Optional Steps.</li>
                </ul>
            </div>
            <div class="space-y-1" data-testid="agents-plugin">
                <span class="text-sm font-medium text-neutral-950 dark:text-neutral-100">{step}{step ? "(Option 2)" : "Option 2"}: Install the EtherPK plugin</span>
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    Adds this graph and the EtherPK skill to Claude Code in one command. Run it in a terminal on the agent's device.
                </p>
                <AgentCommandRow key="plugin" text={plugin} />
                <ul class="list-disc space-y-0.5 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
                    <li>Serves one graph only. For a second graph, add its MCP server instead.</li>
                    <li>Needs a recent version of Claude Code.</li>
                    <li>To change the graph later, run <code class="font-mono">/plugin configure etherpk@etherpk</code> in Claude Code.</li>
                </ul>
            </div>
        </div>
    {:else}
        {@render registration(text, commandTestId, copyTestId)}
    {/if}
{/snippet}

<!-- What an agent can do without, on the agent's machine: the once-per-device setups and the
     publish command, which an agent's tools name in a refusal, spelled here so a person can copy
     them. The Agent Skill needs nothing from a graph, so it stays when the rest does not apply:
     pass null for those. The Optional Steps heading says what these are, so they carry no step
     number. -->
{#snippet optional(props: AgentsReachableProps | null)}
    {@const publish = props ? publishCommand(props) : null}
    {@const rows = [
        ...(props
            ? [
                  { key: "semantic", label: "Search by meaning", text: semanticSetupCommand(props.headlessClient), note: "Installs the embedding model, once per device. The agent's search then gains mode: semantic." },
                  { key: "diagrams", label: "Publish diagrams", text: diagramsSetupCommand(props.headlessClient), note: "Installs the browser a publish draws Mermaid diagrams with. A publish with diagrams refuses until this has run." },
              ]
            : []),
        AGENT_SKILL_ROW,
        ...(publish ? [{ key: "publish", label: "Publish from the agent's machine", text: publish, note: "Publishes once and remembers the folder. The agent's publish tool then writes there and cannot choose another folder." }] : []),
    ]}
    <div class="space-y-3 border-t border-neutral-900/10 dark:border-neutral-100/15 pt-4" data-testid="agents-optional">
        <!-- As large as the MCP Server heading, so the tab reads as two parts: what an agent needs,
             and what it can do without. -->
        <h3 class="text-base font-semibold text-neutral-950 dark:text-neutral-100">Optional Steps</h3>
        <ul class="space-y-3">
            {#each rows as row (row.key)}
                <li class="space-y-1"><AgentCommandRow key={row.key} label={row.label} text={row.text} note={row.note} /></li>
            {/each}
        </ul>
    </div>
{/snippet}

<!-- Taking access back. One graph comes out of the agent's own list of MCP servers, under the
     name its registration added, and the agent keeps its other graphs. On a synced graph, logout
     signs the agent's device out of every Sync Server, which takes every synced graph at once; a
     folder has no sign-in, so it has only the first. `synced` is null for a folder. -->
{#snippet removeAccess(graphName: string | null, synced: Extract<AgentsTabProps, { kind: "synced" }> | null)}
    {@const removal = unregisterStep(agentTool, graphName)}
    <div class="space-y-3 border-t border-neutral-900/10 dark:border-neutral-100/15 pt-4" data-testid="agents-remove">
        <h3 class="text-base font-semibold text-neutral-950 dark:text-neutral-100">Remove Access</h3>
        <ul class="space-y-3 text-sm text-neutral-950 dark:text-neutral-100">
            <li class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-medium">Remove this graph from the agent</span>
                    {@render toolSelect("agents-remove-tool", "Agent to remove this graph from")}
                </div>
                {#if removal.command}
                    <AgentCommandRow key="remove-graph" text={removal.command} />
                {/if}
                <p class="text-sm text-neutral-500 dark:text-neutral-400" data-testid="agents-remove-graph-note">{removal.note}</p>
            </li>
            {#if synced}
                <li class="space-y-1">
                    <AgentCommandRow
                        key="logout"
                        label="Remove every graph from the agent's device"
                        text={logoutEverywhereCommand(synced.headlessClient)}
                        note="Run this on the agent's device. It revokes its Agent Token on every Sync Server, stops its background processes, and deletes the Encryption Keys and cached graphs there. Remove each graph from the agent too, or the agent keeps MCP servers that can no longer sign in."
                    />
                </li>
            {/if}
        </ul>
        <!-- A server this device is signed in to lists its agents below (`agentsList`). One held
             with an access token cannot be asked, so its own page is where a token is revoked. -->
        {#if synced && !synced.agentTokens}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                To cut off a device you cannot reach, revoke its token on
                <a href={tokensPageUrl(synced.serverBaseUrl)} target="_blank" rel="noreferrer" class={LINK} data-testid="agents-tokens-link"
                    >the Sync Server's Access tokens page</a
                >, where each agent's token is listed as "Agent on" its device's name.
            </p>
        {/if}
    </div>
{/snippet}

<!-- The agents signed in to a server this device is signed in to, each with Revoke. -->
{#snippet agentsList(server: { serverBaseUrl: string; agentTokens: AgentTokensAccess | null })}
    {#if server.agentTokens}
        <!-- One list for each server: a list read from one is never shown for another. -->
        {#key server.serverBaseUrl}
            <ConnectedAgents access={server.agentTokens} serverName={syncServerName(server.serverBaseUrl)} />
        {/key}
    {/if}
{/snippet}

<!-- Why there are no commands, and the one step that changes it. -->
{#snippet blockedStep(blocked: AgentsBlocked)}
    <div class="space-y-3 rounded-xl border border-neutral-900/15 bg-white p-4 dark:border-neutral-100/20 dark:bg-white/5" data-testid="agents-blocked">
        <p class="text-sm text-neutral-950 dark:text-neutral-100" data-testid="agents-blocked-reason">{blocked.reason}</p>
        {#if blocked.step}
            <button
                type="button"
                onclick={blocked.step.run}
                class="gk-button gk-button--primary"
                data-testid="agents-blocked-step">{blocked.step.label}</button
            >
        {/if}
    </div>
{/snippet}

{#if agents.kind === "browser"}
    <!-- An agent instruction copied from this graph sends the person here, so this says
         what to do instead rather than showing commands that cannot work. -->
    <div class="space-y-4" data-testid="agents-tab-browser">
        {@render heading()}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            Use to allow an AI agent on your device to read and modify a graph. This graph is kept inside {THIS_PLACE}, so an agent cannot reach it.
        </p>
        <p class="text-sm text-neutral-950 dark:text-neutral-100">
            To work with an agent, open a folder graph, which is a folder of plain files an agent can open like any other project, or a synced graph, which an
            agent reaches through the EtherPK Headless Client. You can do either from the
            <a href="/dashboard" class={LINK}>Dashboard</a>.
        </p>
        {@render optional(null)}
    </div>
{:else if agents.kind === "folder"}
    <!-- The folder is the integration, so nothing has to be connected. The MCP server is
         the one extra, and comes before what the folder's AGENTS.md covers. -->
    <div class="space-y-4" data-testid="agents-tab-folder">
        {@render heading()}
        {@render intro("this graph")}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            The MCP server is optional on a folder graph. The graph is a folder, so the agent can open its files like any other project, and the MCP server adds
            search, backlinks and task tools. The MCP can see a count of protected documents, but no names or text.
        </p>
        <p class="text-sm text-neutral-950 dark:text-neutral-100">
            To hand the agent a task or a Kanban lane, use
            <span class="font-medium">Copy agent instruction</span>
            on the task or lane and paste the text into the agent's chat.
        </p>
        {#if agents.folderPath}
            <!-- The same Headless Client that serves a synced graph serves a folder, with no
                 sign-in: search, backlinks, tasks and format-safe edits over the files, alongside
                 the files themselves. A person reads this, never an agent; AGENTS.md stays about
                 the file format on purpose. -->
            <div class="space-y-1 border-t border-neutral-900/10 dark:border-neutral-100/15 pt-4">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-medium text-neutral-950 dark:text-neutral-100">Optional: add the MCP server</span>
                    {@render toolSelect("agents-tool", "Agent to tell about this graph")}
                </div>
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    It needs no sign-in. It keeps an index of the notes, so the agent can search them, follow links and list tasks, and its edits keep the format.
                    Edits the agent makes to the files directly still show up.
                </p>
                {@render registrationOrPlugin(
                    agents,
                    registerFolderCommand(agentTool, agents.folderPath, agents.headlessClient, agents.folderName),
                    "agents-register-folder-command",
                    "agents-copy-register-folder",
                    "",
                )}
            </div>
        {:else}
            <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="agents-folder-no-path">
                To hand an agent a full path, or to serve the folder to an agent over MCP with search, backlinks and tasks,
                {inGraph ? "set" : "open this graph and set"}
                <span class="font-medium">Folder path on this device</span>
                on the General tab{inGraph ? "" : " of its Settings"}, or use
                <span class="font-medium">Copy full file path</span>
                on a document's tab.
            </p>
        {/if}
        <p class="text-sm text-neutral-950 dark:text-neutral-100">
            EtherPK keeps an <code class="font-mono">AGENTS.md</code>
            at the top of the folder (<code class="font-mono" data-testid="agents-folder-name">{agents.folderName}</code>), beside
            <code class="font-mono">journals/</code>,
            <code class="font-mono">pages/</code> and
            <code class="font-mono">assets/</code>. Agents read a file of that name before they touch anything, and this one tells them how the notes are
            written (blocks and indenting, <code class="font-mono">[[links]]</code>, tasks and their tags, images and files) and what to leave alone: the
            encrypted body of a protected document and the <code class="font-mono">etherpk/</code> folder. A <code class="font-mono">CLAUDE.md</code> beside
            it just points Claude Code at the same file.
        </p>
        <p class="text-sm text-neutral-950 dark:text-neutral-100">
            Both files are yours to add to. Anything you write outside the part between the
            <code class="font-mono">&lt;!-- BEGIN ETHERPK --&gt;</code>
            and <code class="font-mono">&lt;!-- END ETHERPK --&gt;</code>
            lines is kept. EtherPK rewrites that part each time the graph opens, so it always matches this version.
        </p>
        {#if agents.folderPath}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                Path on this device:
                <code class="font-mono" data-testid="agents-folder-path">{agents.folderPath}/AGENTS.md</code>
            </p>
        {/if}
        {@render optional(agents.folderPath ? agents : null)}
        {#if agents.folderPath}
            {@render removeAccess(agents.folderName, null)}
        {/if}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            <a href={GUIDE_URL} target="_blank" rel="noreferrer" class={LINK}>Read the guide</a>, including what to do when the notes folder sits inside a
            bigger project.
        </p>
    </div>
{:else if agents.kind === "synced"}
    <div class="space-y-4" data-testid="agents-tab">
        {@render heading()}
        {@render intro("this graph")}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            The Headless Client signs in and acts as one of your devices. Your notes are encrypted before sending to the Sync Server. The MCP can see a count of
            protected documents, but no names or text.
        </p>
        <ol class="space-y-3 text-sm text-neutral-950 dark:text-neutral-100">
            <li class="space-y-2">
                <!-- One sign-in for each server: a code made for one graph's server is not offered for another's. -->
                {#key agents.serverBaseUrl}
                    <HeadlessClientSignIn serverBaseUrl={agents.serverBaseUrl} headlessClient={agents.headlessClient} createSetupCode={agents.createSetupCode} numbered />
                {/key}
            </li>
            <li class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-medium">Step 2. Tell the agent about this graph</span>
                    {@render toolSelect("agents-tool", "Agent to tell about this graph")}
                </div>
                {@render registrationOrPlugin(
                    agents,
                    registerCommand(agentTool, agents.graphId, agents.serverBaseUrl, agents.headlessClient, agents.graphName),
                    "agents-register-command",
                    "agents-copy-register",
                    "Step 2 ",
                )}
            </li>
            <li class="space-y-1" data-testid="agents-hand-task">
                <span class="font-medium">Step 3. Hand the agent a task</span>
                <p class="text-neutral-600 dark:text-neutral-400">
                    Use <span class="font-medium">Copy agent instruction</span>
                    on a task or a Kanban lane, and paste the text into the agent's chat.
                </p>
            </li>
        </ol>
        {@render optional(agents)}
        {@render removeAccess(agents.graphName, agents)}
        {@render agentsList(agents)}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            This graph's id is <code class="font-mono" data-testid="agents-graph-id">{agents.graphId}</code>.
            <a href={GUIDE_URL} target="_blank" rel="noreferrer" class={LINK}>Read the guide</a>.
        </p>
    </div>
{:else if agents.kind === "blocked"}
    <!-- A synced graph on the Dashboard whose commands would not work yet. -->
    <div class="space-y-4" data-testid="agents-tab-blocked">
        {@render heading()}
        {@render intro("this graph")}
        {@render blockedStep(agents)}
        {@render optional(null)}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            <a href={GUIDE_URL} target="_blank" rel="noreferrer" class={LINK}>Read the guide</a>.
        </p>
    </div>
{:else}
    <!-- No graph yet, on the Dashboard: what belongs to the account and not to one graph. -->
    <div class="space-y-4" data-testid="agents-tab-none">
        {@render heading()}
        {@render intro("your notes")}
        {#if agents.signIn}
            <div class="space-y-2 text-sm text-neutral-950 dark:text-neutral-100">
                {#key agents.signIn.serverBaseUrl}
                    <HeadlessClientSignIn
                        serverBaseUrl={agents.signIn.serverBaseUrl}
                        headlessClient={agents.signIn.headlessClient}
                        createSetupCode={agents.signIn.createSetupCode}
                    />
                {/key}
            </div>
        {:else if agents.blocked}
            {@render blockedStep(agents.blocked)}
        {/if}
        <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="agents-none-next">
            The steps for a graph show here once you have one.
        </p>
        {@render optional(null)}
        {#if agents.signIn}
            {@render agentsList(agents.signIn)}
        {/if}
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            <a href={GUIDE_URL} target="_blank" rel="noreferrer" class={LINK}>Read the guide</a>.
        </p>
    </div>
{/if}
