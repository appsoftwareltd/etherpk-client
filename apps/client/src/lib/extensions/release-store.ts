/**
 * Where this Client reads the Extension Directory and its releases from: the [[Release Store]] of its
 * deployment (ADR 0123, ADR 0243). In a browser that is the page's own server, written as no origin
 * at all, so every address stays the page's own. A Native App has no server of its own: a published app
 * uses the web Client it was built with (`INSTALLED_WEB_CLIENT_URL`), and an app an organisation pointed
 * at its own Sync Server uses the web Client set beside it (`ShellInfo.releaseStore`), or none.
 */
import { nativeBridge } from '#lib/native/bridge.js'
import { shellSyncServerInUse } from '#lib/sync/shell-sync-server.js'

export interface ReleaseStorePlace {
    native: boolean
    /** The shell keeps frame pages (`extensionFrames.*`), without which no directory extension can start. */
    extensionFrames: boolean
    /** The Sync Server the person set for the app in place of the build's, or null. */
    syncServer: string | null
    /** The web Client set beside that Sync Server, as the shell says it. */
    shellReleaseStore: string | null | undefined
    /** The web Client the app was built with, or null. */
    builtWebClient: string | null
}

/** The Release Store's origin: `''` for the page's own server, or null where this Client has none. */
export function releaseStoreOriginOf(place: ReleaseStorePlace): string | null {
    if (!place.native) return ''
    if (!place.extensionFrames) return null
    if (place.syncServer !== null) return place.shellReleaseStore ?? null
    return place.builtWebClient
}

/** This Client's Release Store, as {@link releaseStoreOriginOf} reads it from where the page runs. */
export function releaseStoreOrigin(): string | null {
    const bridge = nativeBridge()
    return releaseStoreOriginOf({
        native: bridge !== null,
        extensionFrames: bridge?.info.features.extensionFrames ?? false,
        syncServer: shellSyncServerInUse(),
        shellReleaseStore: bridge?.info.releaseStore,
        builtWebClient: typeof __INSTALLED_BUILD__ === 'undefined' ? null : (__INSTALLED_BUILD__?.webClientUrl ?? null),
    })
}
