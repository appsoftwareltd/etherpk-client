/**
 * Whether anyone but this person can write to the open graph (ADR 0219). In a graph of one, an app in
 * a document is the person's own, or an agent's they let in, and it starts by itself. In a graph with
 * other members it waits for Run.
 */
import type { GraphMember, ServerGraphRecord } from '#lib/sync/sync-api.js'

/** True with other members, false alone, null when it cannot be told just now (offline, a refusal). */
export type GraphSharing = () => Promise<boolean | null>

export interface GraphSharingDeps {
    /** `server` for a synced graph. A graph kept on this device has one writer. */
    backend(): 'filesystem' | 'server' | undefined
    graphId(): string | undefined
    /** The Sync Server's answers, or null with no connection to ask. */
    api(): { listGraphs(): Promise<ServerGraphRecord[]>; graphMembers(graphId: string): Promise<GraphMember[]> } | null
    now?(): number
}

/** How long an answer stands before the server is asked again. */
const ANSWER_MS = 5 * 60_000

export function createGraphSharing(deps: GraphSharingDeps): GraphSharing {
    const now = deps.now ?? (() => Date.now())
    let held: { graphId: string; shared: boolean; at: number } | null = null

    async function ask(graphId: string): Promise<boolean | null> {
        const api = deps.api()
        if (!api) return null
        try {
            const listed = (await api.listGraphs()).find((graph) => graph.id === graphId)
            if (!listed) return null
            // A Player is in somebody else's graph, so it has an owner besides them.
            if (listed.role !== 'owner') return true
            const members = await api.graphMembers(graphId)
            // Somebody invited cannot write until they accept.
            return members.some((member) => member.role !== 'owner' && member.status !== 'invited')
        } catch {
            return null
        }
    }

    return async () => {
        if (deps.backend() !== 'server') return false
        const graphId = deps.graphId()
        if (graphId === undefined) return null
        if (held && held.graphId === graphId && now() - held.at < ANSWER_MS) return held.shared
        const shared = await ask(graphId)
        if (shared !== null) held = { graphId, shared, at: now() }
        return shared
    }
}
