/**
 * Whether other people can read a synced graph's journal: what the [[Quick Note Dialog]] and the
 * Quick Note page say beside the box, since a quick note goes into the journal (ADR 0230).
 *
 * The server's roster is the answer, and only the Owner may read it: anyone else on the graph is
 * there because the Owner shared it, so for them it is shared. When the server cannot be asked
 * (offline, an old server), this device's copy of the root document is the fallback: a graph where
 * another member keeps lists of their own has another member.
 */
import type { GraphMember } from './sync-api'

export interface SharedSignals {
    /** This person owns the graph; null when the server could not say. */
    owner: boolean | null
    /** The Owner's roster, or null when it was not read. */
    members: readonly Pick<GraphMember, 'role' | 'status'>[] | null
    /** Another member keeps lists of their own in this device's copy of the graph. */
    otherLists: boolean
}

export function graphIsShared({ owner, members, otherLists }: SharedSignals): boolean {
    if (owner === false) return true
    // The Owner is on the roster too. Invited people have not joined yet: they cannot read anything.
    if (members) return members.some((member) => member.role !== 'owner' && member.status !== 'invited')
    return otherLists
}

/** The part of the Sync Server's API the answer reads. */
export interface SharedApi {
    listGraphs(): Promise<readonly { id: string; role: string }[]>
    graphMembers(graphId: string): Promise<readonly Pick<GraphMember, 'role' | 'status'>[]>
}

/** Ask the server, falling back on `otherLists` for whatever it cannot answer. Never throws. */
export async function readGraphShared(api: SharedApi, graphId: string, otherLists: boolean): Promise<boolean> {
    const owner = await api
        .listGraphs()
        .then((graphs) => {
            const listed = graphs.find((graph) => graph.id === graphId)
            return listed ? listed.role === 'owner' : null
        })
        .catch(() => null)
    const members = owner === true ? await api.graphMembers(graphId).catch(() => null) : null
    return graphIsShared({ owner, members, otherLists })
}
