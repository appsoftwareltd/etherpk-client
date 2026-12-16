/**
 * What an account's plan allows each graph it owns, as the Sync tab's account card says it under
 * what the account uses: how many players a graph takes, and how large one file can be. The card
 * is the one place a person on Managed Sync reads these.
 */
import { formatBytes, UNLIMITED_ALLOWANCE, type SyncAccountSummary } from '@appsoftwareltd/etherpk-shared'

type Limits = Pick<SyncAccountSummary['entitlement']['limits'], 'ownedGraphs' | 'playersPerGraph' | 'assetBytes'>

/**
 * "10 players per graph · files up to 512 MiB". A part with no limit is left out, and the line is
 * null where nothing is limited (a self-hosted server) or the account may own no graph.
 */
export function graphAllowanceLine(limits: Limits): string | null {
    if (limits.ownedGraphs === 0) return null
    const parts: string[] = []
    if (limits.playersPerGraph < UNLIMITED_ALLOWANCE) {
        parts.push(`${limits.playersPerGraph.toLocaleString('en-US')} ${limits.playersPerGraph === 1 ? 'player' : 'players'} per graph`)
    }
    if (limits.assetBytes < UNLIMITED_ALLOWANCE) parts.push(`files up to ${formatBytes(limits.assetBytes)}`)
    if (parts.length === 0) return null
    const line = parts.join(' · ')
    return line.charAt(0).toUpperCase() + line.slice(1)
}
