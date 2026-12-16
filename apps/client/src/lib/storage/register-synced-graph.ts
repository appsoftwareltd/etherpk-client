/**
 * Register a Server Backend graph on this device: the one write that makes a graph the
 * Sync Server lists visible in the local registry, and therefore openable here.
 *
 * Shared by the Graphs page, which registers the graphs a Sync Server lists
 * (synced-graphs-on-device.ts), and by "Set it up here" on a workspace that found no usable record
 * (see graph-availability.ts). Because `insertGraph` replaces on id,
 * this is also the repair for a record stranded under a previous account scope: the new
 * record carries the current scope and the stale one is simply overwritten.
 */
import type { GraphRecord, GraphRegistry, ServerGraphScope } from './graph-registry'

/**
 * Shown until the first open reads the real Graph Name out of the encrypted meta map
 * (ADR 0031). The Sync Server never knows a graph's name, so nothing else can supply one.
 */
export const PLACEHOLDER_SYNCED_GRAPH_NAME = 'Synced graph'

export interface RegisterSyncedGraphDeps {
    registry: Pick<GraphRegistry, 'insertGraph'>
    /** The Authenticated Server Account Partition the record is stamped with. */
    scope: ServerGraphScope
    now?: () => number
}

type ListedGraph = { id: string; rootDocId: string; name?: string }

function syncedGraphRecord(graph: ListedGraph, scope: ServerGraphScope, now: () => number = Date.now): GraphRecord {
    return {
        id: graph.id,
        name: graph.name?.trim() || PLACEHOLDER_SYNCED_GRAPH_NAME,
        backend: 'server',
        createdAt: now(),
        handle: { rootDocId: graph.rootDocId },
        serverScope: scope,
        membershipActive: true,
    }
}

export async function registerSyncedGraphOnDevice(graph: ListedGraph, deps: RegisterSyncedGraphDeps): Promise<GraphRecord> {
    const record = syncedGraphRecord(graph, deps.scope, deps.now)
    await deps.registry.insertGraph(record)
    return record
}

/**
 * Register a graph only when this device holds no record of it, and resolve the record written, or
 * null when one was there. For a graph added without being asked for (synced-graphs-on-device.ts):
 * a record a person or another tab wrote meanwhile holds its colour and its place in the list, and
 * is never replaced by this one.
 */
export async function registerSyncedGraphIfAbsent(
    graph: ListedGraph,
    deps: { registry: Pick<GraphRegistry, 'insertGraphIfAbsent'>; scope: ServerGraphScope; now?: () => number },
): Promise<GraphRecord | null> {
    const record = syncedGraphRecord(graph, deps.scope, deps.now)
    return (await deps.registry.insertGraphIfAbsent(record)) ? record : null
}
