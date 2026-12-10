<script lang="ts">
    /**
     * What **Open folder** says about a [[Local Mirror]]'s folder that this device does not know,
     * found by the marker the mirror leaves in it (mirror-marker.ts): the folder is a one-way copy
     * of a synced graph, and the mirror overwrites edits made there. There is no "open anyway",
     * because the mirror would undo the person's work on its next pass without a word. The way to
     * an editable copy is Import, which copies the files into a new graph and leaves this folder as
     * it is. A folder with a stale marker (no device mirrors to it any more) is opened after the
     * person deletes the marker, which the hint says.
     */
    import Dialog from '@appsoftwareltd/etherpk-shared/dialog'

    import { MIRROR_MARKER_PATH, type MirrorMarker, syncedGraphPhrase } from '#lib/storage/synced/mirror-marker.js'

    let {
        name,
        marker,
        onimport,
        onclose,
    }: {
        /** The folder's own name. */
        name: string
        marker: MirrorMarker
        onimport: () => void
        onclose: () => void
    } = $props()

    const graph = $derived(syncedGraphPhrase(marker))
</script>

<Dialog
    open
    title={marker.name ? `This folder is a mirror of “${marker.name}”` : 'This folder is a mirror of a synced graph'}
    testId="mirror-folder-dialog"
    {onclose}
    onsubmit={onimport}
>
    {#snippet body()}
        <p class="rounded-lg bg-(--gk-warning-surface) px-3 py-2 text-sm text-(--gk-text-warning)" role="status" data-testid="mirror-folder-warning">
            EtherPK writes “{name}” as a one-way copy of {graph}. Each time the mirror runs, EtherPK overwrites changes made in the folder and deletes pages added to the folder.
        </p>
        <p class="text-sm text-(--gk-text-default)">To edit a copy of these notes, import the folder into a new graph. The import leaves “{name}” as it is.</p>
        <p class="gk-hint" data-testid="mirror-folder-stale">
            When no device mirrors to “{name}” any more, delete <code>{MIRROR_MARKER_PATH}</code> from the folder, and the folder opens as a folder graph.
        </p>
    {/snippet}
    {#snippet footer()}
        <button type="button" class="gk-button" onclick={onclose} data-testid="mirror-folder-cancel">Cancel</button>
        <button type="submit" class="gk-button gk-button--primary" data-testid="mirror-folder-import">Import into a new graph</button>
    {/snippet}
</Dialog>
