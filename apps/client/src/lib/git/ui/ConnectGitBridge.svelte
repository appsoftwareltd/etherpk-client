<script lang="ts">
    /**
     * Connecting the [[Git Bridge]] (ADR 0202): the command to run, what it lets EtherPK do, and the
     * code it prints. Shown in the Git View until the Git Bridge serves the folder.
     */
    import { tick } from 'svelte'

    import { GIT_BRIDGE_PORT } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import { DESKTOP_ONLY, FOLDER_NOT_SERVED } from '../errors'
    import { ON_PHONE } from '../device'
    import { gitWorkspace } from '../git-session.svelte'
    import type { ConnectProblem } from '../git-session-core'
    import { isPort } from '../bridge/bridge-memory'
    import { servedLabel } from '../model'

    const git = $derived(gitWorkspace.current)
    const bridge = $derived(git?.state.bridge)
    const connecting = $derived(bridge?.kind === 'connecting')

    let code = $state('')
    /** The port this browser last reached the Git Bridge on. */
    const lastPort = gitWorkspace.current?.session.port() ?? GIT_BRIDGE_PORT
    let port = $state(String(lastPort))
    let portOpen = $state(lastPort !== GIT_BRIDGE_PORT)
    let codeError = $state<string | null>(null)
    let portError = $state<string | null>(null)
    let copied = $state(false)
    let codeInput = $state<HTMLInputElement>()
    let portInput = $state<HTMLInputElement>()

    /** A Client served from anywhere else has to be named when the Git Bridge starts. */
    const MANAGED_ORIGIN = 'https://app.etherpk.com'
    const command = $derived.by(() => {
        const origin = location.origin === MANAGED_ORIGIN ? '' : ` --origin ${location.origin}`
        return `npx @appsoftwareltd/etherpk-mcp git "/path/to/${git?.name ?? 'folder'}"${origin}`
    })

    const PROBLEMS: Record<ConnectProblem, string> = {
        unreachable: "EtherPK could not reach the Git Bridge. Check that the Git Bridge is still running in the terminal, and that the browser's site permissions let EtherPK reach this device, then press Connect.",
        code: 'That code was not accepted. A code works once. Check the terminal for the current code.',
        'code-expired': 'That code has expired or was already used. Type pair in the terminal and press Enter for another code.',
        token: 'The Git Bridge is no longer paired with this browser. Enter a new code.',
        protocol: 'This Git Bridge is not the version EtherPK uses. Update and restart the Git Bridge, or reload EtherPK.',
    }
    const problem = $derived(codeError ?? (git?.state.problem ? PROBLEMS[git.state.problem] : null))

    /** Whether both fields can be sent. The first that cannot says why, and has the keyboard. */
    async function filledIn(chosen: number): Promise<boolean> {
        codeError = code.trim() === '' ? 'Enter the code the Git Bridge printed.' : null
        portError = isPort(chosen) ? null : 'Enter the port the Git Bridge printed, a number from 1024 to 65535.'
        if (codeError) codeInput?.focus()
        else if (portError) {
            portOpen = true
            await tick()
            portInput?.focus()
        }
        return codeError === null && portError === null
    }

    async function connect(event: SubmitEvent): Promise<void> {
        event.preventDefault()
        if (!git || connecting) return
        const chosen = Number(port)
        if (!(await filledIn(chosen))) return
        await git.session.pair(code, chosen)
        // A code that was refused stays, to be put right.
        if (git.state.problem === null) code = ''
        else codeInput?.focus()
    }

    async function copy(): Promise<void> {
        try {
            await navigator.clipboard.writeText(command)
            copied = true
            setTimeout(() => (copied = false), 2000)
        } catch {
            // The command is on screen to be selected by hand.
        }
    }
</script>

<section class="connect" aria-labelledby="git-connect-heading" data-testid="git-connect">
    <h3 id="git-connect-heading">{bridge?.kind === 'choose' ? 'Choose the folder' : 'Connect the Git Bridge'}</h3>
    {#if bridge?.kind === 'choose'}
        <p role="status" data-testid="git-choose">The Git Bridge serves {bridge.folders.length} folders that look like the folder you have open. Choose the folder you have open.</p>
        {#each bridge.folders as folder (folder.id)}
            <button type="button" class="gk-button w-full max-w-full whitespace-normal" data-testid="git-choose-folder" onclick={() => git?.session.chooseFolder(folder.id)}>{servedLabel(folder, bridge.folders)}</button>
        {/each}
        <button type="button" class="gk-link self-start" data-testid="git-disconnect" onclick={() => git?.session.disconnect()}>Disconnect</button>
    {:else if ON_PHONE}
        <p data-testid="git-desktop-only">{DESKTOP_ONLY}</p>
    {:else}
        {#if bridge?.kind === 'not-served'}
            <p role="status" data-testid="git-not-served">{FOLDER_NOT_SERVED}</p>
            <button type="button" class="gk-link self-start" data-testid="git-disconnect" onclick={() => git?.session.disconnect()}>Disconnect</button>
        {/if}
        <p>The Git Bridge is part of the EtherPK Headless Client, and connects EtherPK in your browser to the Git installed on this device. The Git Bridge needs no login, and does not use your account or Encryption Keys.</p>
        <!-- What it lets EtherPK do, before how to let it. -->
        <p class="gk-hint">
            While the Git Bridge is running, EtherPK can run Git as you in the folders you name, with your keys and sign-ins. Stop the Git Bridge when you have finished.
        </p>
        <p class="gk-hint">Git hooks stay off unless you turn hooks on for a folder when you start the Git Bridge.</p>
        <ol>
            <li>
                <p>Run this command in a terminal, naming the folders EtherPK can use:</p>
                <code class="command" data-testid="git-bridge-command">{command}</code>
                <button type="button" class="gk-button gk-button--small" onclick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
            </li>
            <li>
                <form onsubmit={(event) => void connect(event)} novalidate>
                    <div class="gk-field">
                        <label class="gk-label" for="git-bridge-code">Enter the code the Git Bridge prints</label>
                        <input
                            id="git-bridge-code"
                            class="gk-input"
                            data-testid="git-bridge-code"
                            autocomplete="off"
                            autocapitalize="characters"
                            spellcheck="false"
                            placeholder="ABCD-EFGH"
                            bind:value={code}
                            bind:this={codeInput}
                            aria-invalid={problem ? 'true' : undefined}
                            aria-describedby={problem ? 'git-bridge-problem' : undefined}
                            oninput={() => (codeError = null)}
                        />
                        {#if problem}<p class="gk-error" id="git-bridge-problem" role="alert" data-testid="git-bridge-problem">{problem}</p>{/if}
                    </div>
                    <details bind:open={portOpen}>
                        <summary>Port</summary>
                        <div class="gk-field">
                            <input
                                class="gk-input"
                                inputmode="numeric"
                                aria-label="Port the Git Bridge printed"
                                data-testid="git-bridge-port"
                                bind:value={port}
                                bind:this={portInput}
                                aria-invalid={portError ? 'true' : undefined}
                                aria-describedby={portError ? 'git-bridge-port-problem' : undefined}
                                oninput={() => (portError = null)}
                            />
                            {#if portError}<p class="gk-error" id="git-bridge-port-problem" role="alert" data-testid="git-bridge-port-problem">{portError}</p>{/if}
                        </div>
                    </details>
                    <button type="submit" class="gk-button gk-button--primary" aria-busy={connecting} aria-disabled={connecting} data-testid="git-bridge-connect">
                        {connecting ? 'Connecting…' : 'Connect'}
                    </button>
                </form>
            </li>
        </ol>
    {/if}
</section>

<style>
    .connect {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        padding: 0.75rem;
        border-top: 1px solid var(--gk-border-soft);
        overflow-wrap: anywhere;
    }
    @media (pointer: coarse) {
        .connect .gk-link {
            display: inline-flex;
            align-items: center;
            min-height: 2.75rem;
        }
        summary {
            min-height: 2.75rem;
            align-content: center;
        }
    }
    h3 {
        margin: 0;
        color: var(--gk-text-strong);
        font-size: 0.875rem;
        font-weight: 500;
    }
    p {
        margin: 0;
    }
    ol {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        margin: 0;
        padding-left: 1.25rem;
        list-style: decimal;
    }
    li {
        padding-left: 0.25rem;
    }
    .command {
        display: block;
        margin: 0.375rem 0;
        padding: 0.5rem;
        border-radius: 0.375rem;
        background: var(--gk-surface-2);
        color: var(--gk-text-strong);
        font-family: var(--gk-mono, ui-monospace, monospace);
        font-size: 0.875rem;
        user-select: all;
    }
    form {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.75rem;
    }
    form .gk-field,
    details {
        width: 100%;
    }
    summary {
        cursor: pointer;
        color: var(--gk-text-muted);
    }
    details .gk-input {
        margin-top: 0.375rem;
    }
</style>
