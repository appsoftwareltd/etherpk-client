/**
 * The device's Sync Connections (sync-connections.ts) resolved against this deployment: Managed
 * Sync's address comes from the environment and its token from the Client's own session; a custom
 * server brings its own address and access token. Every function names a server by its origin,
 * the connection's identity (ADR 0111).
 *
 * `managedBaseUrl` defaults to the deployment's Managed Sync URL; tests pass their own.
 *
 * A custom server's token is read from storage at each request, through the Device Passcode
 * (ADR 0129) which may hold it sealed: a token saved again, sealed, or opened in another tab is the
 * one the next request presents.
 */
import * as env from '$app/env/public'
import { managedBearerToken } from '#lib/auth/managed-token.js'
import { normaliseServerOrigin } from './account-scope'
import { DevicePasscodeLockedError, devicePasscode } from './device-passcode'
import { createSyncApi, type SyncApi } from './sync-api'
import { keepingVaultCopy } from './vault-copy'
import {
    connectionKey,
    MANAGED_SYNC_NAME,
    readStoredSyncConnections,
    removeStoredSyncConnection,
    serverName,
    storeSyncConnection,
    tokenSecretId,
    type SyncConnection,
} from './sync-connections'
import { isManagedSyncConfigured } from './sync-deployment'

export interface ResolvedSyncConnection {
    kind: SyncConnection['kind']
    /** The server's normalised origin: the connection's identity and its account partition. */
    origin: string
    serverBaseUrl: string
    /** Asked for at each request: Managed Sync's comes from the Client's session, a custom server's from storage. */
    token: () => Promise<string>
    /**
     * What tells one stored credential from another, for noticing that a connection changed: a custom
     * server's access token as this tab can read it. Null for Managed Sync, whose credential is the
     * Client's session, and for a token sealed by a Device Passcode this tab has not unlocked, which
     * is unknown rather than changed.
     */
    credential: string | null
}

/** The deployment's Managed Sync URL, or null where it offers none. */
export function managedSyncBaseUrl(): string | null {
    return isManagedSyncConfigured(env) ? env.PUBLIC_MANAGED_SYNC_URL!.trim() : null
}

/** A stored connection made usable, or null: Managed Sync on a deployment without it, or an unreadable address. */
export function resolveSyncConnection(
    connection: SyncConnection,
    managedBaseUrl: string | null = managedSyncBaseUrl(),
): ResolvedSyncConnection | null {
    try {
        if (connection.kind === 'custom') {
            const origin = normaliseServerOrigin(connection.serverBaseUrl)
            return {
                kind: 'custom',
                origin,
                serverBaseUrl: connection.serverBaseUrl,
                token: () => heldAccessToken(origin),
                credential: devicePasscode.reveal(tokenSecretId(origin), connection.token),
            }
        }
        if (!managedBaseUrl) return null
        const origin = normaliseServerOrigin(managedBaseUrl)
        return {
            kind: 'managed',
            origin,
            serverBaseUrl: managedBaseUrl.trim().replace(/\/$/, ''),
            token: managedBearerToken,
            credential: null,
        }
    } catch {
        return null
    }
}

/** Every connection this device holds that this deployment can use, in the order they were added. */
export function listSyncConnections(managedBaseUrl: string | null = managedSyncBaseUrl()): ResolvedSyncConnection[] {
    return resolvedEntries(managedBaseUrl).map((entry) => entry.resolved)
}

/** The connection to the server at `origin`, or null when this device holds none for it. */
export function syncConnectionFor(
    origin: string,
    managedBaseUrl: string | null = managedSyncBaseUrl(),
): ResolvedSyncConnection | null {
    let wanted: string
    try {
        wanted = normaliseServerOrigin(origin)
    } catch {
        return null
    }
    return listSyncConnections(managedBaseUrl).find((connection) => connection.origin === wanted) ?? null
}

/**
 * Whether this device holds a Sync Server besides the one at `origin`. Each server has a Recovery
 * Code of its own (ADR 0111), so only then is there another code to tell this server's apart from.
 */
export function holdsOtherSyncServer(origin: string, managedBaseUrl: string | null = managedSyncBaseUrl()): boolean {
    let named: string
    try {
        named = normaliseServerOrigin(origin)
    } catch {
        // An address that names no server: every held server is another one.
        named = origin
    }
    return listSyncConnections(managedBaseUrl).some((connection) => connection.origin !== named)
}

/**
 * The connection whose account stands for the device where one must (the header's account menu,
 * the dev gate's graphs): Managed Sync, the EtherPK account, when the device holds it, else the
 * first server added. Null when the device holds none.
 */
export function primarySyncConnection(managedBaseUrl: string | null = managedSyncBaseUrl()): ResolvedSyncConnection | null {
    const connections = listSyncConnections(managedBaseUrl)
    return connections.find((connection) => connection.kind === 'managed') ?? connections[0] ?? null
}

/**
 * Save a custom server's address and access token, replacing any connection this device holds to
 * the same server. Returns it resolved. The caller checks the token with the server first.
 *
 * With a Device Passcode set the token is stored sealed under it, so this tab must be unlocked:
 * rejects with {@link DevicePasscodeLockedError} otherwise, and stores nothing.
 */
export async function saveCustomSyncConnection(
    serverBaseUrl: string,
    token: string,
    managedBaseUrl: string | null = managedSyncBaseUrl(),
): Promise<ResolvedSyncConnection> {
    const origin = normaliseServerOrigin(serverBaseUrl)
    // A token written while locked could only wait in memory, and the connection it belongs to
    // would not be listed until then.
    if (devicePasscode.state() === 'locked') throw new DevicePasscodeLockedError()
    let saved: SyncConnection = { kind: 'custom', serverBaseUrl, token }
    await devicePasscode.store(tokenSecretId(origin), token, (stored) => {
        saved = { kind: 'custom', serverBaseUrl, token: stored }
        storeSyncConnection(saved, managedOrigin(managedBaseUrl))
    })
    return resolveSyncConnection(saved, managedBaseUrl)!
}

/** Hold a Managed Sync connection. Its credential is the Client's session, so nothing secret is stored. */
export function saveManagedSyncConnection(managedBaseUrl: string | null = managedSyncBaseUrl()): void {
    storeSyncConnection({ kind: 'managed' }, managedOrigin(managedBaseUrl))
}

/** The deployment's Managed Sync origin, or null where it offers none. */
export function managedSyncServerOrigin(managedBaseUrl: string | null = managedSyncBaseUrl()): string | null {
    return managedOrigin(managedBaseUrl)
}

/**
 * The server at `origin` as copy names it: "Sync+" for this deployment's Managed Sync, its host for
 * any other (`serverName`). Every heading, status line and dialog that names a Sync Server takes the
 * name from here, or from `name` on a `SyncServerView`.
 */
export function syncServerName(origin: string, managedBaseUrl: string | null = managedSyncBaseUrl()): string {
    return serverName(origin, managedOrigin(managedBaseUrl))
}

/**
 * The Dashboard's tab for sync, as its label and as copy names it: "Sync+" where this deployment
 * offers Managed Sync, and "Sync" where it offers none. A sentence that sends a person to the tab
 * takes the name from here, so it reads as the tab does.
 */
export function syncTabName(managedBaseUrl: string | null = managedSyncBaseUrl()): string {
    return managedOrigin(managedBaseUrl) === null ? 'Sync' : MANAGED_SYNC_NAME
}

/** Forget the connection to the server at `origin`. Nothing on the server changes. */
export function forgetSyncConnection(origin: string, managedBaseUrl: string | null = managedSyncBaseUrl()): void {
    const entry = entryFor(origin, managedBaseUrl)
    if (entry) removeStoredSyncConnection(entry.key)
}

/**
 * A Sync API over `connection`, whose refusals say which kind of credential was refused. Every
 * vault it reads or writes is kept as this device's copy, so a graph on that server opens when the
 * server cannot be reached (`vault-copy.ts`).
 */
export function syncApiFor(connection: ResolvedSyncConnection): SyncApi {
    return keepingVaultCopy(createSyncApi({ baseUrl: connection.serverBaseUrl, token: connection.token, kind: connection.kind }), connection.origin)
}

/** A Sync API for the server at `origin`, or null when this device holds no connection to it. */
export function createSyncApiFor(origin: string): SyncApi | null {
    const connection = syncConnectionFor(origin)
    return connection ? syncApiFor(connection) : null
}

/**
 * The access token this device holds for the custom server at `origin`, as stored now. Rejects with
 * {@link DevicePasscodeLockedError} while it is sealed and this tab is locked.
 */
async function heldAccessToken(origin: string): Promise<string> {
    const held = readStoredSyncConnections().connections.find(
        (connection) => connection.kind === 'custom' && connectionKey(connection) === origin,
    )
    if (held?.kind !== 'custom') throw new Error(`This device no longer holds a connection to ${syncServerName(origin)}.`)
    const token = devicePasscode.reveal(tokenSecretId(origin), held.token)
    if (token === null) throw new DevicePasscodeLockedError()
    return token
}

function managedOrigin(managedBaseUrl: string | null): string | null {
    if (!managedBaseUrl) return null
    try {
        return normaliseServerOrigin(managedBaseUrl)
    } catch {
        return null
    }
}

function resolvedEntries(managedBaseUrl: string | null): Array<{ key: string; resolved: ResolvedSyncConnection }> {
    const entries: Array<{ key: string; resolved: ResolvedSyncConnection }> = []
    for (const connection of readStoredSyncConnections().connections) {
        const resolved = resolveSyncConnection(connection, managedBaseUrl)
        if (resolved) entries.push({ key: connectionKey(connection), resolved })
    }
    return entries
}

function entryFor(origin: string, managedBaseUrl: string | null) {
    let wanted: string
    try {
        wanted = normaliseServerOrigin(origin)
    } catch {
        return null
    }
    return resolvedEntries(managedBaseUrl).find((entry) => entry.resolved.origin === wanted) ?? null
}
