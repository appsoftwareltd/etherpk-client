/**
 * The frame page of an extension a Native App installed from the Extension Directory (ADR 0243).
 *
 * A Built-in Extension's frame page is a file of the Installed Build. A directory release arrives while
 * the app runs, so the page writes its frame page here and hands it to the shell, which answers the
 * page's address with it (`extensionFrames.put`). It is written exactly as the Client's server writes it
 * for a browser: the Frame Runtime this app was built with, under the policy `extensionFramePolicy` gives
 * the release's declared hosts. The runtime is the app's own, never a server's, so the page and its frames
 * always speak the same version of the frame messages. Nothing is fetched, so it works offline.
 */
import type { NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'

import { releaseKeyOfBase } from '../directory-format'
import { extensionFramePage, extensionFramePolicy } from './frame-policy'
import type { FramedEntry } from './framed-extension'

/** The page and policy for an entry's frames, with the release they belong to. */
export async function framePageOf(entry: FramedEntry, clientOrigin: string): Promise<{ id: string; key: string; page: string; policy: string }> {
    const { hash, script } = await import('virtual:etherpk-extension-frame')
    const key = releaseKeyOfBase(entry.base)
    if (key === null) throw new Error(`${entry.base} is not where a release's files are.`)
    return {
        id: entry.id,
        key,
        page: extensionFramePage(script),
        policy: extensionFramePolicy({ hosts: entry.package.manifest.hosts ?? [], runtimeHash: hash, clientOrigin }),
    }
}

/** Hand the shell an entry's frame page, before any of its frames asks for it. */
export async function provideFramePage(bridge: NativeBridge, entry: FramedEntry, clientOrigin: string): Promise<void> {
    await bridge.call('extensionFrames.put', await framePageOf(entry, clientOrigin))
}
