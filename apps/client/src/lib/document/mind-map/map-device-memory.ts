/**
 * Where this device keeps what it remembers of a [[Mind Map]]: where it was left
 * (`map-view-memory.ts`) and which [[Node]]s are folded (`map-folds.svelte.ts`). Neither is part of
 * the page, and neither is synced.
 *
 * Each is a `localStorage` entry under the graph and the page's name, so two graphs with a page of
 * one name share nothing, and removing a graph from the device removes its maps' entries
 * (`graph-device-memory.ts`). The workspace names the graph it has open
 * ({@link setMapMemoryGraph}); a map with no graph open round it keeps nothing.
 *
 * Kept free of `#lib` imports, so an e2e fixture can import it.
 */

export const MAP_VIEW_KEY_PREFIX = 'etherpk:mindmap-view:'
export const MAP_FOLDS_KEY_PREFIX = 'etherpk:mindmap-folds:'

/** The start of every key of one graph's maps under `prefix`. The id is encoded, so no graph's keys start with another's. */
const graphPrefix = (prefix: string, graphId: string): string => `${prefix}${encodeURIComponent(graphId)}:`

const keyOf = (prefix: string, graphId: string | null, target: string): string | null => (graphId === null ? null : graphPrefix(prefix, graphId) + encodeURIComponent(target))

/** The key of where the map of the page `target` was left, or null with no graph open. */
export const mapViewKey = (graphId: string | null, target: string): string | null => keyOf(MAP_VIEW_KEY_PREFIX, graphId, target)

/** The key of the folds of the map of the page `target`, or null with no graph open. */
export const mapFoldsKey = (graphId: string | null, target: string): string | null => keyOf(MAP_FOLDS_KEY_PREFIX, graphId, target)

/** Every `localStorage` key holding what the device keeps for a graph's maps. */
export function mapMemoryKeysIn(storage: Pick<Storage, 'length' | 'key'>, graphId: string): string[] {
    const starts = [graphPrefix(MAP_VIEW_KEY_PREFIX, graphId), graphPrefix(MAP_FOLDS_KEY_PREFIX, graphId)]
    const out: string[] = []
    for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (key !== null && starts.some((start) => key.startsWith(start))) out.push(key)
    }
    return out
}

/** The graph the workspace has open, whose maps the memory is kept for. */
let openGraph: string | null = null

/** The workspace opened the graph `graphId`. */
export function setMapMemoryGraph(graphId: string): void {
    openGraph = graphId
}

/** The workspace closed the graph `graphId`: a later graph's is left alone. */
export function releaseMapMemoryGraph(graphId: string): void {
    if (openGraph === graphId) openGraph = null
}

/** The graph a map opened now keeps its memory under, or null with none open. */
export function mapMemoryGraph(): string | null {
    return openGraph
}
