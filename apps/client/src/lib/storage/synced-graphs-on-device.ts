/**
 * Which synced graphs are on this device: every graph a Sync Server lists for the account, once
 * its Encryption Keys are unlocked here (ADR 0244).
 *
 * A graph is "on this device" when the registry holds a record of it (register-synced-graph.ts).
 * The record is a name and two ids: nothing is downloaded until the graph is opened, so there is
 * no reason to make a person ask for each one. The Graphs page calls {@link addListedGraphs} with
 * each list a server answers with, and the graphs then show in the page, the header's Graphs menu
 * and everywhere else that reads the registry.
 *
 * Tabs: the list is read before the record is written, and another tab may write a record for the
 * same graph in between (it created the graph, imported into it or accepted its invite). A record
 * is therefore added only when none has its id (`insertGraphIfAbsent`), one step that no other
 * tab's write can come between, so the record another tab wrote is never replaced.
 */
import type { GraphRegistry, ServerGraphScope } from './graph-registry'
import { registerSyncedGraphIfAbsent } from './register-synced-graph'

/** A graph as a Sync Server's list shows it, as far as adding it needs. */
export interface ListedGraph {
    id: string
    rootDocId: string
    name: string
    /** `placeholder`: no name could be read yet, so `name` is a stand-in made from the id. */
    nameSource: 'device' | 'envelope' | 'document' | 'placeholder'
    onDevice: boolean
}

/**
 * The listed graphs to add: not on this device, and named. A graph whose name could not be read
 * yet waits for it, since a record written under a stand-in name would show that name everywhere
 * until the graph is next opened.
 */
export function graphsToAdd(listed: readonly ListedGraph[]): ListedGraph[] {
    return listed.filter((graph) => !graph.onDevice && graph.nameSource !== 'placeholder')
}

export interface ListedGraphsDeps {
    registry: Pick<GraphRegistry, 'insertGraphIfAbsent'>
    now?: () => number
}

/**
 * Add the graphs `scope`'s server listed that this device holds no record of, and resolve the ids
 * added. The caller holds the server's Encryption Keys: a locked device adds nothing, since it can
 * name nothing.
 */
export async function addListedGraphs(listed: readonly ListedGraph[], scope: ServerGraphScope, deps: ListedGraphsDeps): Promise<string[]> {
    const added: string[] = []
    for (const graph of graphsToAdd(listed)) {
        const record = await registerSyncedGraphIfAbsent(graph, { registry: deps.registry, scope, now: deps.now })
        if (record) added.push(graph.id)
    }
    return added
}
