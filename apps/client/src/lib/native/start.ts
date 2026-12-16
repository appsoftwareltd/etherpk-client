/**
 * Everything a Native App sets going as its page starts. Loaded by the root layout only where there
 * is a shell, so a browser downloads none of it.
 */
import type { NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'

import { goto } from '$app/navigation'
import { showNotice } from '#lib/activity/notices.js'
import { graphAddressOf } from '#lib/navigation/graph-address.js'
import { documentUrl, graphUrl } from '#lib/navigation/document-url.js'
import { launchedFiles } from '#lib/plain/launched-file.svelte.js'
import { launchedFolder } from '#lib/plain/launched-folder.svelte.js'
import { chosenPlainFolderState, plainFileUrl } from '#lib/plain/plain-address.js'
import { createIdbPlainFolderRegistry } from '#lib/plain/plain-folder-registry-idb.js'
import { createIdbGraphStoragePort } from '#lib/storage/graph-registry-idb.js'
import { chosenGraphState } from '#lib/workspace/chosen-graph.js'

import { closePrompt } from './close-guard.svelte.js'
import { nativeFolderRef } from './folder-ref.js'
import { DASHBOARD_PATH } from '#lib/navigation/dashboard-address.js'
import { listenForLaunches } from './launches.js'
import { showOpenedFile } from './opened-file.js'
import { watchExternalLinks } from './links.js'
import { watchDownloads } from './save-file.js'
import { watchTheme } from './theme.js'
import { appUpdates } from './updates.svelte.js'

const say = (text: string) => showNotice({ id: 'launch', tone: 'error', text })

/** Start it all. `first` says whether the app was opened with something that took it somewhere. */
export function startInstalledApp(bridge: NativeBridge): { first: Promise<boolean>; stop: () => void } {
    const launches = listenForLaunches(bridge, {
        goto: async (address) => void (await goto(address)),
        say,
        openFile: (file) =>
            showOpenedFile(file, {
                bridge,
                say,
                async keptFolders() {
                    const [graphs, plain] = await Promise.all([createIdbGraphStoragePort().getAll(), createIdbPlainFolderRegistry().list()])
                    return {
                        graphs: graphs.filter((graph) => graph.backend === 'filesystem').map((graph) => ({ record: graph, handle: graph.handle })),
                        plain: plain.map((folder) => ({ record: folder, handle: folder.handle })),
                    }
                },
                openPlain: (folder, path) => goto(plainFileUrl(folder.name, path), { state: chosenPlainFolderState(folder) }),
                openGraph: (graph, concept) => {
                    const address = graphAddressOf(graph)
                    return goto(concept === null ? graphUrl(address) : documentUrl(address, concept), { state: chosenGraphState(graph) })
                },
                async showAlone(file) {
                    // Asked before it is shown, so a file in a Local Mirror is read-only from the start.
                    const folder = await bridge.call('files.folder', { file: file.nativeId }).catch((error: unknown) => {
                        console.warn('[native] where an opened file is could not be told', error)
                        return null
                    })
                    // The desktop reaches the file's folder at once, so its pictures and links work (ADR 0234).
                    const reached = await bridge.call('files.reach', { file: file.nativeId }).catch((error: unknown) => {
                        console.warn('[native] the folder of an opened file could not be reached', error)
                        return null
                    })
                    const reach = reached && { folder: nativeFolderRef(reached.folder), path: reached.path.join('/'), readOnly: reached.readOnly }
                    // Files opened together are tabs of one window (ADR 0234): one that comes while
                    // others are shown joins them.
                    if (window.location.pathname === '/open-file' && launchedFiles.current.length > 0) return launchedFiles.add({ handle: file, folder, reach })
                    launchedFiles.set([{ handle: file, folder, reach }])
                    await goto('/open-file')
                },
            }),
        async openFolder(folder) {
            launchedFolder.set(nativeFolderRef(folder))
            await goto(DASHBOARD_PATH)
        },
    })
    const stops = [launches.stop, watchExternalLinks(), watchDownloads(), watchTheme(), closePrompt.listen(bridge), appUpdates.follow(bridge)]
    return { first: launches.first, stop: () => stops.forEach((stop) => stop()) }
}
