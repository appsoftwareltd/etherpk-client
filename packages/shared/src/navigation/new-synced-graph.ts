/**
 * The address at the end of the way from "I want a synced graph" to naming one, across the
 * managed service's two origins. It is built from an origin the deployment configures; nothing a
 * request carries goes into it.
 *
 * - The Client's Synced Graph panel sends someone without Sync+ to the account site's pricing
 *   page (`buildPricingUrl`), where a plan is chosen.
 * - The account site takes them through registration and Checkout, and once Sync+ is active sends
 *   the browser back to the Client's Dashboard with `new=synced`, which opens the dialog that
 *   names a new synced graph.
 */
import { buildClientGraphsUrl } from '../deployment-navigation'

/** The Dashboard parameter that asks for a new graph, and its one value. */
export const NEW_GRAPH_PARAM = 'new'
export const NEW_GRAPH_SYNCED = 'synced'

/** The Client's Dashboard, opening the dialog that names a new synced graph. */
export function buildClientNewSyncedGraphUrl(clientOrigin: string): string {
    const url = new URL(buildClientGraphsUrl(clientOrigin))
    url.searchParams.set(NEW_GRAPH_PARAM, NEW_GRAPH_SYNCED)
    return url.href
}
