/**
 * The release files of this Native App, read from the device and fetched from its Release Store
 * (ADR 0243): one store for the page, which the frames that start a directory extension read through,
 * and which forgets a release the Directory or the person took away. Null in a browser, where the
 * page's own server and its service worker keep the files, and in an app with no Release Store.
 */
import { isNativeApp, nativeBridge } from '#lib/native/bridge.js'

import { createReleaseFiles, indexedDbTextStore, type ReleaseFiles } from './release-files'
import { releaseStoreOrigin } from './release-store'

let files: ReleaseFiles | null | undefined

export function appReleaseFiles(): ReleaseFiles | null {
    if (files !== undefined) return files
    const origin = isNativeApp() ? releaseStoreOrigin() : null
    files = origin ? createReleaseFiles({ origin, store: indexedDbTextStore() }) : null
    return files
}

/**
 * A release is no longer needed on this device: its files are forgotten and its frame page taken from
 * the shell. Nothing waits on either, and a failure is logged: the files are the release's own, kept under
 * its hash, so one left behind is never read for another release.
 */
export function forgetAppRelease(id: string, key: string): void {
    appReleaseFiles()
        ?.forget(id, key)
        .catch((error: unknown) => console.error(`[extensions] ${id}: the files of release ${key} could not be forgotten.`, error))
    nativeBridge()
        ?.call('extensionFrames.remove', { id, key })
        .catch((error: unknown) => console.error(`[extensions] ${id}: the frame page of release ${key} could not be taken from the shell.`, error))
}
