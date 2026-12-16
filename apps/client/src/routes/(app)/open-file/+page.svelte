<script lang="ts">
    /**
     * `/open-file`: files opened from the device's file manager (the manifest's `file_handlers`, or a
     * Native App's launch), each shown on its own as a [[Single File]], in a tab (ADR 0234).
     *
     * The system hands over the files and no folder, so each can be edited and saved and nothing beside
     * it reached. **Open the folder** gets the folder of the file in front: a Native App's shell names it
     * and asks the person in a dialog of its own, and a browser asks the person to choose it. A folder
     * graph opens as that graph, at the file's page, and any other folder is added as a [[Plain Folder]]
     * and opens at the same file, where its pictures and links work.
     */
    import { goto } from '$app/navigation'

    import { showNotice } from '#lib/activity/notices.js'
    import { nativeBridge } from '#lib/native/bridge.js'
    import { isNativeFile, releaseFile } from '#lib/native/file-ref.js'
    import { type FileHandle, type FolderHandle, nativeFolderRef } from '#lib/native/folder-ref.js'
    import { conceptOfGraphFile } from '#lib/native/known-place.js'
    import { documentUrl, graphUrl } from '#lib/navigation/document-url.js'
    import { graphAddressOf } from '#lib/navigation/graph-address.js'
    import { readKnownGraphFolders } from '#lib/storage/folder-ownership.js'
    import { isPickerCancel } from '#lib/storage/fs/picker-cancel.js'
    import { createIdbGraphRegistry } from '#lib/storage/graph-registry-idb.js'
    import { pickFolder, treeAdapterFor } from '#lib/storage/folder-access.js'
    import { appHeaderHiddenOnPhone } from '#lib/workspace/app-header.svelte.js'
    import { chosenGraphState } from '#lib/workspace/chosen-graph.js'
    import { openChosenFolder } from '#lib/workspace/open-chosen-folder.js'
    import { chosenFolderRefusal, examineChosenFolder, registerPlainFolder } from '#lib/plain/choose-folder.js'
    import { FolderTooLargeToSearch, pathInFolder } from '#lib/plain/launched-file.js'
    import { describeChosenFolderFailure } from '#lib/workspace/folder-open-copy.js'
    import { launchedFiles } from '#lib/plain/launched-file.svelte.js'
    import { chosenPlainFolderState, plainFileUrl } from '#lib/plain/plain-address.js'
    import { createIdbPlainFolderRegistry } from '#lib/plain/plain-folder-registry-idb.js'
    import PlainFolderWorkspace from '#lib/plain/ui/PlainFolderWorkspace.svelte'

    const files = $derived(launchedFiles.current)
    /** The workspace is made for the first files, and takes those opened after it as tabs. */
    const first = $derived(files[0] ?? null)
    let busy = $state(false)
    /** Said where the app says everything else that went wrong, so it is read wherever the person is looking. */
    const say = (text: string) => showNotice({ id: 'open-file', tone: 'error', text })

    /** The folder of `file`, and where the file is in it when that is known without looking. */
    async function folderOf(file: FileHandle): Promise<{ folder: FolderHandle; path: string | null }> {
        const bridge = nativeBridge()
        if (bridge && isNativeFile(file)) {
            // The shell names the folder and asks the person, in a dialog the page cannot answer (ADR 0234).
            const { folder, path } = await bridge.call('files.openFolder', { file: file.nativeId })
            return { folder: nativeFolderRef(folder), path: path === null ? null : path.map((name) => name.normalize('NFC')).join('/') }
        }
        return { folder: await pickFolder(), path: null }
    }

    /** Where the file is in its folder: as the shell said, or by looking. Undefined when it was said why not. */
    async function placeIn(folder: FolderHandle, opened: FileHandle, known: string | null): Promise<string | undefined> {
        if (known !== null) return known
        const path = await pathInFolder(folder, opened).catch((error: unknown) => {
            if (!(error instanceof FolderTooLargeToSearch)) throw error
            say(`${folder.name} has too many files to search for ${opened.name}. Choose the folder the file is in.`)
            return undefined
        })
        if (path === null) say(`That folder does not hold ${opened.name}. Choose the folder the file is in, or one above it.`)
        return path ?? undefined
    }

    /** Open the folder as what it is, at the file. False when it was refused, and said why. */
    async function openAt(folder: FolderHandle, path: string): Promise<boolean> {
        const registry = createIdbPlainFolderRegistry()
        const chosen = await examineChosenFolder(folder, { plainFolders: () => registry.list(), knownFolders: () => readKnownGraphFolders(), treeOf: treeAdapterFor })
        // A Local Mirror's folder is refused too: a file edited there is put back by the mirror's next pass.
        const refusal = chosenFolderRefusal(chosen, folder.name)
        if (refusal) {
            say(refusal)
            return false
        }
        if (chosen.kind === 'folder-graph') {
            const outcome = await openChosenFolder(folder, createIdbGraphRegistry())
            if (outcome.kind === 'refused') {
                say(outcome.message)
                return false
            }
            const address = graphAddressOf(outcome.graph)
            const concept = conceptOfGraphFile(path)
            await goto(concept === null ? graphUrl(address) : documentUrl(address, concept), { state: chosenGraphState(outcome.graph) })
            return true
        }
        const held = chosen.kind === 'plain-folder' ? chosen.folder : await registerPlainFolder(folder, registry, () => crypto.randomUUID(), Date.now)
        await goto(plainFileUrl(held.name, path), { state: chosenPlainFolderState(held) })
        return true
    }

    /** Get the folder of the file in front, and go to the file there. */
    async function openItsFolder(opened: FileHandle): Promise<void> {
        if (busy) return
        busy = true
        try {
            const { folder, path: known } = await folderOf(opened)
            const path = await placeIn(folder, opened, known)
            if (path === undefined || !(await openAt(folder, path))) return
            // The file is reached through its folder now. The navigation waited for its saves
            // (leave-guard.ts), so the shell can let go of the file it was opened as.
            launchedFiles.remove(opened)
            releaseFile(opened)
        } catch (error) {
            // Closing the picker, or saying no to the shell's question, is a choice: nothing is said.
            if (isPickerCancel(error)) return
            console.error('[open-file] the folder of an opened file could not be opened', error)
            say(describeChosenFolderFailure(error))
        } finally {
            busy = false
        }
    }
</script>

<svelte:head><title>{first ? first.handle.name : 'Open a file'} - EtherPK</title></svelte:head>

{#if first}
    {#key first.handle}
        <div class={['workspace-host', { 'no-header-on-phone': appHeaderHiddenOnPhone.current }]}>
            <PlainFolderWorkspace id={`file:${first.handle.name}`} name={first.handle.name} {files} onopenfolder={(file) => void openItsFolder(file)} />
        </div>
    {/key}
{:else}
    <div class="none" data-testid="open-file-none">
        <p>No file is open here. A file opened from your device’s file manager is shown on this page, once: a reload has no file to show.</p>
        <p><a class="gk-button gk-button--primary" href="/dashboard">Go to Dashboard</a></p>
    </div>
{/if}

<style>
    .workspace-host {
        --workspace-top: 3.5rem;
    }
    @media not all and (min-width: 1024px) {
        .workspace-host.no-header-on-phone {
            --workspace-top: 0px;
        }
    }
    .none {
        padding: 5rem 1.25rem 1rem;
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .none p {
        max-width: 40rem;
        margin: 0 0 0.75rem;
    }
</style>
