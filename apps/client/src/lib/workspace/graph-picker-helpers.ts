/** Framework-free application helpers for the graph picker route. */
import { formatBytes, type SyncAccountSummary, type SyncPlanNotice } from '@appsoftwareltd/etherpk-shared'
import { fromBase64Url, type GraphKeyring, type KeyVault } from '#lib/crypto/index.js'
import { pinState, publishedIdentity } from '#lib/sync/pins.js'
import type { GraphRecord } from '#lib/storage/index.js'
import { openGraphName } from '#lib/sync/graph-name-envelope.js'
import { STORE_PLAN_TEXT, type StoreRules } from '#lib/native/store-rules.js'
import type { HandoutOutcome } from '#lib/sync/key-handouts.js'
import { describeKeyWait } from '#lib/sync/sync-indicator.js'
import type {
    GraphMember,
    GraphStorageFigures,
    OwnedStorageTotals,
    SyncApi,
} from '#lib/sync/sync-api.js'

/**
 * What the owner's pins say about a member's key (ADR 0126): compared and unchanged, never
 * compared (or only taken on first use), changed since it was compared, not checkable yet
 * because the member's EtherPK has not opened their keys since signing keys existed, or pinned
 * but shown without the signing key the pin records, which no Client takes away and no
 * fingerprint comparison can settle.
 */
export type MemberTrust = 'verified' | 'unverified' | 'changed' | 'not-upgraded' | 'signing-key-missing'

/** A member of an owned graph, or somebody invited to it (`status: 'invited'`). */
export interface SyncedMember extends GraphMember {
    /** Present only while the owner's keys are unlocked here: the pins are in the vault. */
    trust?: MemberTrust
}

/** What the pins in `vault` say about `member`'s published key; undefined for the owner and the keyless. */
export function memberTrust(member: GraphMember, vault: Pick<KeyVault, 'pins'>): MemberTrust | undefined {
    if (member.role === 'owner' || !member.identity) return undefined
    const identity = publishedIdentity(member.identity)
    if (!identity) return vault.pins?.[member.userId] ? 'signing-key-missing' : 'not-upgraded'
    const state = pinState(vault, member.userId, identity)
    return state.kind === 'verified' ? 'verified' : state.kind === 'changed' ? 'changed' : 'unverified'
}

export interface SyncedGraphView {
    id: string
    rootDocId: string
    name: string
    /**
     * Where `name` came from: this device's registry record; the server's name envelope read
     * with the vault keyring (ADR 0031, amended 2026-09-17); the graph's own root document,
     * read once because no envelope existed; or the id placeholder when none of those could
     * label it.
     */
    nameSource: 'device' | 'envelope' | 'document' | 'placeholder'
    /** Whether the server holds a name envelope for this graph, readable here or not. */
    hasNameEnvelope: boolean
    /**
     * The name the server's name envelope carries, when this device holds the key to read it: the
     * name every member's device publishes on a rename. Null with no envelope, or none readable.
     */
    envelopeName: string | null
    /** False when the server membership has not been registered on this device. */
    onDevice: boolean
    role: string
    /** Members and invitees, for the owner only; null also represents an unavailable member list. */
    members: SyncedMember[] | null
    /** Absent when an older sync service does not report storage figures. */
    storage?: GraphStorageFigures
    /** An owned graph is due a new Graph Key epoch, which this account's Client makes (ADR 0127). */
    rotationDue: boolean
}

/**
 * What a graph's row says about a copy of its newest key this account was handed and did not take
 * in (ADR 0127), and whether it offers to verify the owner. Null for a copy that needs no word.
 */
export function keyCopyNotice(outcome: HandoutOutcome): { text: string; verifyOwner: boolean } | null {
    switch (outcome.kind) {
        case 'owner-key-changed':
            return {
                text: `${outcome.ownerEmail ?? 'The owner'}’s security key changed, so EtherPK has not used the new key they sent for this graph. Compare security fingerprints with them, then select Verify.`,
                verifyOwner: true,
            }
        case 'unverifiable':
        case 'conflict':
            return { text: `EtherPK has not used the newest key for this graph. ${describeKeyWait(outcome)}`, verifyOwner: false }
        default:
            return null
    }
}

type SyncedOverviewApi = Pick<SyncApi, 'graphsOverview' | 'graphMembers'>

export interface LoadSyncedGraphViewsOptions {
    /**
     * The vault's keyrings, when it is unlocked here: a graph not on this device is then
     * labelled from the server's name envelope instead of the id placeholder.
     */
    keyrings?: readonly GraphKeyring[]
    /** The vault's pins, when it is unlocked here: each member of an owned graph then carries its trust. */
    pins?: Pick<KeyVault, 'pins'>
}

/**
 * Cross-reference blind server memberships with this device's encrypted-name cache, and with
 * the server's name envelope where the keyring to read it is held. One failed
 * owner-only member lookup must not hide an otherwise listable graph.
 */
export async function loadSyncedGraphViews(
    api: SyncedOverviewApi,
    folderGraphs: readonly GraphRecord[],
    options: LoadSyncedGraphViewsOptions = {},
): Promise<{ graphs: SyncedGraphView[]; ownedStorage: OwnedStorageTotals | null }> {
    const { graphs: serverGraphs, ownedStorage } = await api.graphsOverview()
    const localById = new Map(folderGraphs.map((graph) => [graph.id, graph]))
    const keyringById = new Map((options.keyrings ?? []).map((keyring) => [keyring.graphId, keyring]))
    const graphs = await Promise.all(
        serverGraphs.map(async (graph): Promise<SyncedGraphView> => {
            const local = localById.get(graph.id)
            const hasNameEnvelope = typeof graph.nameEnvelope === 'string' && graph.nameEnvelope !== ''
            // Read for a graph on this device too: its record's name is a copy, renewed when the
            // graph is opened here, and a rename made on another device arrives in the envelope
            // first ({@link namesToTake}).
            const keyring = keyringById.get(graph.id)
            const envelopeName = hasNameEnvelope && keyring ? await openGraphName(keyring, graph.id, fromBase64Url(graph.nameEnvelope!)) : null
            let members: SyncedMember[] | null = null
            if (graph.role === 'owner') {
                try {
                    const pins = options.pins
                    members = (await api.graphMembers(graph.id)).map((member) => {
                        const trust = pins ? memberTrust(member, pins) : undefined
                        return trust ? { ...member, trust } : member
                    })
                } catch {
                    // Membership visibility is supplementary to the graph list.
                    members = null
                }
            }
            return {
                id: graph.id,
                rootDocId: graph.rootDocId,
                name: local?.name ?? envelopeName ?? `Graph ${graph.id.slice(0, 8)}…`,
                nameSource: local ? 'device' : envelopeName ? 'envelope' : 'placeholder',
                hasNameEnvelope,
                envelopeName,
                onDevice: local !== undefined,
                role: graph.role,
                members,
                storage: graph.storage,
                rotationDue: graph.rotationDue === true,
            }
        }),
    )
    return { graphs, ownedStorage: ownedStorage ?? null }
}

/**
 * The records whose name the server's name envelope has moved on from: a graph on this device that
 * a member renamed elsewhere. Every listed graph is on the device once its keys are unlocked
 * (ADR 0244), so without this a rename would not show here until the graph was next opened here.
 * A record under the stand-in name is given the envelope's name the same way.
 */
export function namesToTake(views: readonly Pick<SyncedGraphView, 'id' | 'envelopeName'>[], records: readonly GraphRecord[]): Array<{ record: GraphRecord; name: string }> {
    const recordById = new Map(records.map((record) => [record.id, record]))
    const taken: Array<{ record: GraphRecord; name: string }> = []
    for (const view of views) {
        const record = recordById.get(view.id)
        const name = view.envelopeName?.trim()
        if (record && record.backend === 'server' && name && name !== record.name) taken.push({ record, name })
    }
    return taken
}

/**
 * The rows an unlocked device should read a name for from the graph itself, in list order: not
 * on this device, still labelled by the placeholder, and a key held for them. Each read
 * publishes the name envelope, so a graph appears here at most once across all devices.
 */
export function unlabelledGraphsToRead(
    views: readonly SyncedGraphView[],
    keyrings: readonly GraphKeyring[],
): Array<{ view: SyncedGraphView; keyring: GraphKeyring }> {
    const keyringById = new Map(keyrings.map((keyring) => [keyring.graphId, keyring]))
    const picked: Array<{ view: SyncedGraphView; keyring: GraphKeyring }> = []
    for (const view of views) {
        if (view.onDevice || view.nameSource !== 'placeholder') continue
        const keyring = keyringById.get(view.id)
        if (keyring) picked.push({ view, keyring })
    }
    return picked
}

/**
 * Produce an IndexedDB-safe record after a rename. Svelte deep-proxies the plain server handle and
 * account scope, so rebuild them. A browser-owned filesystem handle is an opaque class instance and
 * must retain its original identity.
 */
export function persistableGraphRecord(record: GraphRecord, name: string): GraphRecord {
    const handle =
        record.backend === 'server'
            ? { rootDocId: (record.handle as { rootDocId: string }).rootDocId }
            : record.handle
    return {
        id: record.id,
        name,
        backend: record.backend,
        createdAt: record.createdAt,
        handle,
        ...(record.serverScope
            ? { serverScope: { serverOrigin: record.serverScope.serverOrigin, principalId: record.serverScope.principalId } }
            : {}),
        ...(record.membershipActive === undefined ? {} : { membershipActive: record.membershipActive }),
        ...(record.toolbarColor ? { toolbarColor: record.toolbarColor } : {}),
        ...(record.where ? { where: record.where } : {}),
    }
}

/**
 * Where the account check on one Sync Server stands. `locked`: the device's access token for it is
 * sealed by a Device Passcode not yet entered in this browser session (ADR 0129), so nothing was asked.
 * The UI says the passcode is needed, never that the device is locked: Lock and Unlock name the
 * Protected Document states.
 */
export type ServerAuthState = 'checking' | 'authenticated' | 'signed-out' | 'unavailable' | 'locked'

/** What one server's account and plan allow a new synced graph, as the Dashboard gates it. */
export interface ServerPlanGate {
    /**
     * A managed account on Free: its Entitlement allows no owned graphs (ADR 0068), so creating or
     * importing a synced graph there would only be refused after the keys ritual.
     */
    syncPlusRequired: boolean
    /** Why a new synced graph cannot go on this server now, or null when it can. */
    createBlockedReason: string | null
}

/**
 * The gate on a new synced graph for one server (ADR 0111: each server's account and plan are its
 * own). A plan still being confirmed, or one that cannot be, has zero limits like Free but is not
 * Free, so it gets its own reason and never the Sync+ offer. The reasons name no trial: Checkout
 * gives one only to an account that never subscribed. A check still in flight blocks nothing:
 * callers wait for it before they decide.
 */
export function serverPlanGate(state: {
    authState: ServerAuthState
    kind: 'managed' | 'custom'
    /** The server as copy names it (`syncServerName`). */
    name: string
    account: SyncAccountSummary | null
    planNotice: SyncPlanNotice
    shownPlanNotice: SyncPlanNotice
    /** An app from a store that forbids sending people to Billing names the account site instead. */
    store: StoreRules | null
}): ServerPlanGate {
    const unsettled = state.planNotice === 'pending' || state.planNotice === 'unconfirmed'
    const syncPlusRequired =
        state.authState === 'authenticated' &&
        state.account?.authentication.mode === 'managed' &&
        !unsettled &&
        state.account.entitlement.limits.ownedGraphs === 0
    const reason = (): string | null => {
        if (state.authState === 'signed-out') {
            return state.kind === 'managed'
                ? `You are signed out of ${state.name}. Sign in to create a synced graph there.`
                : `${state.name} did not accept this device's access token. Add a new one to create a synced graph there.`
        }
        if (state.authState === 'unavailable') return `${state.name} could not be reached. Try again when it answers.`
        if (state.authState === 'locked') return `Enter this device's passcode to create a synced graph on ${state.name}.`
        if (syncPlusRequired) return syncPlusRequiredReason(state.planNotice === 'ended', state.store)
        if (state.shownPlanNotice === 'pending') {
            return 'EtherPK is still confirming your plan, so a synced graph can be created in a moment.'
        }
        if (unsettled) {
            return 'Your plan cannot be confirmed right now, so no synced graph can be created. This page keeps checking.'
        }
        return null
    }
    return { syncPlusRequired, createBlockedReason: reason() }
}

/**
 * Why an account without Sync+ cannot create a synced graph: Billing, where Sync+ starts, or in an app
 * from a store, which may not send anyone to Billing, the account site named in text.
 */
function syncPlusRequiredReason(ended: boolean, store: StoreRules | null): string {
    if (store) return ended ? STORE_PLAN_TEXT.createNeedsRestart(store.accountSite) : STORE_PLAN_TEXT.createNeedsSyncPlus(store.accountSite)
    return ended
        ? 'Synced graphs need Sync+. Restart it from Billing to create one.'
        : 'Synced graphs need Sync+. Start it from Billing to create one.'
}

/**
 * Whether the Graphs tab shows a server's group. A browser that already has graphs sees every
 * server it holds, empty or not. On a first visit the first-run card offers the way in (signing in,
 * a first graph), so a group appears only when it has something the card cannot say: rows, an
 * invite, a list that failed, a server not answering, a custom server refusing its token or holding
 * it sealed by the Device Passcode, or a plan standing in the way.
 */
export function serverGroupVisible(group: {
    firstRun: boolean
    rows: number
    invites: number
    failed: boolean
    authState: ServerAuthState
    kind: 'managed' | 'custom'
    planLine: boolean
}): boolean {
    if (!group.firstRun) return true
    return (
        group.rows > 0 ||
        group.invites > 0 ||
        group.failed ||
        group.planLine ||
        group.authState === 'unavailable' ||
        group.authState === 'locked' ||
        (group.authState === 'signed-out' && group.kind === 'custom')
    )
}

/** What a synced graph is called while its name cannot be read: the account's keys are locked here. */
export const LOCKED_GRAPH_NAME = 'Locked graph'

/**
 * The name on a synced graph's row: the one this device holds for it, else the one read for the
 * row. While the server's Encryption Keys are locked on this device no name can be read, so a row
 * with none reads as a locked graph, never as a piece of its id (the id placeholder a row carries
 * while its name is still being read with the keys unlocked).
 */
export function syncedRowName(
    row: {
        id: string
        record: Pick<GraphRecord, 'name'> | null
        view: Pick<SyncedGraphView, 'name' | 'nameSource'> | null
    },
    keysLocked: boolean,
): string {
    if (row.record) return row.record.name
    if (keysLocked && (!row.view || row.view.nameSource === 'placeholder')) return LOCKED_GRAPH_NAME
    return row.view?.name ?? row.id
}

/**
 * What tells one locked graph from another, for the question before deleting or leaving one whose
 * name cannot be read: the account's role, how much the graph holds and, for its owner, who else
 * is in it. Only what the server said; a member list that could not be read claims nothing.
 */
export function lockedGraphDetails(view: Pick<SyncedGraphView, 'role'> & Partial<Pick<SyncedGraphView, 'storage' | 'members'>>): string[] {
    const details = [view.role === 'owner' ? 'You own it' : 'You are a Player in it']
    if (view.storage) details.push(`${formatBytes(view.storage.docBytes)} notes · ${formatBytes(view.storage.assetBytes)} assets`)
    if (view.role === 'owner' && view.members) {
        const others = view.members.filter((member) => member.role !== 'owner').map((member) => member.email)
        if (others.length === 0) details.push('No other members')
        else {
            const named = others.slice(0, 3)
            const rest = others.length - named.length
            const list = rest > 0 ? `${named.join(', ')} and ${rest} more` : named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0]
            details.push(`Shared with ${list}`)
        }
    }
    return details
}

/**
 * Whether the Sync tab shows the sign-in and nothing else: this Client offers Managed Sync and the
 * device has no account yet. That is a device holding no server, or holding only Managed Sync
 * signed out. Managed Sync being checked for the first time counts while no account was ever
 * confirmed on it here, so a signed-out device is not shown a server's controls for the moment
 * the check takes; a device with a confirmed account keeps its sub-tab while it is checked again.
 * A custom server is added with an address and a token, so holding one always shows the servers.
 */
export function syncTabSignInOnly(state: {
    /** This Client offers Managed Sync. Where it does not, the server form is the way in. */
    managedOffered: boolean
    servers: ReadonlyArray<{
        kind: 'managed' | 'custom'
        authState: ServerAuthState
        /** An account was confirmed on this server from this device and not signed out since. */
        accountKnown: boolean
    }>
}): boolean {
    if (!state.managedOffered) return false
    return state.servers.every(
        (server) =>
            server.kind === 'managed' &&
            (server.authState === 'signed-out' || (server.authState === 'checking' && !server.accountKnown)),
    )
}

/**
 * The held server a synced copy in this browser belongs to: the origin its account scope names,
 * when this device still holds a connection there. Null for a server the device has forgotten, and
 * for a copy that names none; those are removed from the Sync tab's This browser section.
 */
export function copyServer(record: GraphRecord, heldOrigins: readonly string[]): string | null {
    const origin = record.serverScope?.serverOrigin
    return origin && heldOrigins.includes(origin) ? origin : null
}

/**
 * The records the "Synced graphs in this browser" section counts, and its Remove takes: a graph
 * with a downloaded copy, and every record of a graph that nothing will list here again. With the
 * keys unlocked each listed graph has a record (ADR 0244), which holds no notes and comes straight
 * back if removed, so it counts only once something of the graph was downloaded. A record under a
 * signed-out, locked or forgotten account stays until it is removed, and holds the graph's name,
 * so it counts whether or not anything was downloaded.
 */
export function storedCopies(records: readonly GraphRecord[], downloaded: ReadonlySet<string>, listedAgain: (record: GraphRecord) => boolean): GraphRecord[] {
    return records.filter((record) => record.backend === 'server' && (downloaded.has(record.id) || !listedAgain(record)))
}

/** How many synced copies this browser holds per held server, and how many belong to none. */
export function countCopiesByServer(
    records: readonly GraphRecord[],
    heldOrigins: readonly string[],
): { perServer: Record<string, number>; unheld: number } {
    const perServer: Record<string, number> = {}
    let unheld = 0
    for (const record of records) {
        if (record.backend !== 'server') continue
        const origin = copyServer(record, heldOrigins)
        if (origin) perServer[origin] = (perServer[origin] ?? 0) + 1
        else unheld += 1
    }
    return { perServer, unheld }
}
