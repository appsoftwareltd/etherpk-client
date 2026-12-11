<script lang="ts">
    /**
     * A text file of a [[Plain Folder]] in a tab: the editor, under a bar that says where the file is
     * and which editor it is open in (FileBar.svelte, ADR 0204), and under a notice when the file is not
     * simply open and editable (ADR 0196).
     *
     * The editor is the graph's own `DocumentView`, running its plain profile. What it cannot say
     * for itself, this View says above it: nothing is at the path, the file was removed by another
     * program, or it opened read-only because it is not UTF-8 or is over the editing limit. Each
     * notice names what happened and what the person can do next.
     */
    import { untrack } from 'svelte'

    import { prefersMobileLayout, viewKey } from '#lib/layout/index.js'
    import DocumentView from '#lib/document/view/DocumentView.svelte'
    import type { ViewProps } from '#lib/layout/index.js'

    import { type PlainFileState } from '../plain-folder-store'
    import { plainSession } from '../plain-session.svelte'
    import { baseName, directoryHolding } from '../plain-path'
    import FileBar from './FileBar.svelte'
    import { workspaceService } from '#lib/workspace/workspace-services.js'

    let { view, panelId, visibility }: ViewProps = $props()

    const session = $derived(plainSession.current)

    /** The file's path now: it follows the file when the tree moves it. */
    let path = $state(untrack(() => view.target))
    let fileState = $state.raw<PlainFileState | null>(null)
    let busy = $state(false)
    /** The directory holding a graph of its own that this file is in, when it is in one. */
    const graphDirectory = $derived(directoryHolding(session?.graphFolders ?? [], path))
    let failure = $state<string | null>(null)

    // The store tells every tab when a file's state changes; this one reads its own.
    $effect(() => {
        const store = session?.store
        if (!store) return
        const read = () => (fileState = store.stateOf(path))
        read()
        const offState = store.onStateChanged((changed) => {
            if (changed === path) read()
        })
        const offRename = store.onDocumentRenamed((from, to) => {
            if (from === path) {
                path = to
                read()
            }
        })
        return () => {
            offState()
            offRename()
        }
    })

    // A tab whose file has unsaved edits asks before it closes (ADR 0235): the question is the
    // workspace's, so tabs closed together are asked about once.
    $effect(() => {
        const unsaved = session?.unsaved
        const layout = workspaceService('layout')
        if (!unsaved || !layout || !unsaved.has(path)) return
        // Closed again by its own panel id once answered: the tab the person closed, whatever instance it is.
        const panel = panelId ?? viewKey(view)
        // Another tab still shows the file (a second pane, or the tab a move opened under the new
        // name): closing this one loses nothing, so it asks nothing, as in VS Code.
        const shownElsewhere = () => {
            const regions = layout.serialize().model.regions
            return Object.values(regions).some((region) =>
                region.panes.some((pane) => pane.views.some((other) => other.panelId !== panel && other.view.kind === 'document' && other.view.target === path)),
            )
        }
        return layout.guardClose(view, () => shownElsewhere() || unsaved.guardTab(path, () => layout.closePanel(panel)))
    })

    /** What the editor is mounted for: it reads whether it is read-only once, as it mounts. */
    const editorKey = $derived(`${fileState?.readOnly ?? 'editable'}:${graphDirectory ?? ''}`)

    let root = $state<HTMLElement>()
    let documentView = $state<DocumentView>()
    /** The caret's line, which says which headings the file bar shows. */
    let caretLine = $state(0)

    // The file's editor was switched, here or by a change of the default: the editor is built again
    // as the other one. It gets the keys back when they were on this file, the bar above it included,
    // and not when the change was made elsewhere (Settings, another file's menu). A phone gives
    // none: the keyboard would rise over what is being read.
    $effect(() => session?.editors.subscribe(followEditor))

    function followEditor(): void {
        // Moved: this tab is about to close, and the file's new one asks for itself.
        if (path !== view.target || !documentView) return
        const hadKeys = root?.contains(document.activeElement) === true
        if (documentView.reopen() && hadKeys && !prefersMobileLayout()) documentView.editorView()?.focus()
    }

    function megabytes(bytes: number): string {
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    async function run(action: () => Promise<void> | void): Promise<void> {
        if (busy) return
        busy = true
        failure = null
        try {
            await action()
        } catch (error) {
            failure = error instanceof Error ? error.message : String(error)
        } finally {
            busy = false
        }
    }
</script>

<div class="plain-document" data-testid="plain-document" data-path={path} bind:this={root}>
    <FileBar {path} line={caretLine} switchChord={session?.switchEditorChord} />
    {#if fileState?.missing}
        <div class="notice" role="status" data-testid="plain-file-missing">
            <p>No file is at <span class="path">{path}</span>.</p>
            <button type="button" class="gk-button gk-button--small" aria-disabled={busy} onclick={() => run(() => session?.store.restore(path))}>Create it</button>
        </div>
    {:else if fileState?.removedElsewhere}
        <div class="notice" role="status" data-testid="plain-file-removed">
            <p>
                {baseName(path)} was deleted outside EtherPK. {fileState.dirty ? 'Your unsaved changes are kept in this tab.' : 'Its text is kept in this tab.'}
            </p>
            <button type="button" class="gk-button gk-button--small" data-testid="plain-file-restore" aria-disabled={busy} onclick={() => run(() => session?.store.restore(path))}
                >Restore the file</button
            >
        </div>
    {:else if graphDirectory !== null}
        <div class="notice" role="status" data-testid="plain-file-in-graph">
            <p>This file belongs to the graph kept in <span class="path">{graphDirectory}</span>, so it is shown read-only here. Open the graph to edit it.</p>
            <button type="button" class="gk-button gk-button--small" data-testid="plain-file-open-graph" onclick={() => session?.openAsGraph(graphDirectory)}>Open as a graph</button>
        </div>
    {:else if fileState?.readOnly === 'not-utf8'}
        <div class="notice" role="status" data-testid="plain-file-read-only">
            <p>This file is not UTF-8 text, so it is shown read-only. Saving it here would change bytes you did not edit.</p>
        </div>
    {:else if fileState?.readOnly === 'too-large'}
        <div class="notice" role="status" data-testid="plain-file-too-large">
            <p>This file is {megabytes(fileState.size)}, over the 2 MB EtherPK edits comfortably, so it is not loaded.</p>
            <button type="button" class="gk-button gk-button--small" data-testid="plain-file-edit-anyway" onclick={() => session?.store.editAnyway(path)}>Open it anyway</button>
        </div>
    {:else if fileState && !fileState.loaded && fileState.error}
        <div class="notice" role="alert" data-testid="plain-file-unreadable">
            <p>Could not read {baseName(path)}: {fileState.error instanceof Error ? fileState.error.message : String(fileState.error)}</p>
            <button type="button" class="gk-button gk-button--small" aria-disabled={busy} onclick={() => run(() => session?.store.reconcile())}>Try again</button>
        </div>
    {/if}
    {#if failure}
        <p class="failure" role="alert">{failure}</p>
    {/if}
    <div class="editor">
        {#if fileState?.readOnly !== 'too-large'}
            {#key editorKey}
                <DocumentView bind:this={documentView} {view} {panelId} {visibility} oncaret={(line) => (caretLine = line)} />
            {/key}
        {/if}
    </div>
</div>

<style>
    .plain-document {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
    }
    .editor {
        flex: 1;
        min-height: 0;
    }
    .notice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 0.75rem;
        padding: 0.5rem 0.75rem;
        border-bottom: 1px solid var(--gk-border-soft);
        background: var(--gk-warning-surface);
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .notice p {
        flex: 1 1 16rem;
        margin: 0;
    }
    .path {
        font-family: ui-monospace, monospace;
    }
    .failure {
        margin: 0;
        padding: 0.5rem 0.75rem;
        color: var(--gk-text-danger);
        font-size: 0.875rem;
    }
</style>
