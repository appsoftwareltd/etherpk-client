/**
 * Property tests for an app from a store (`store-rules.ts`): whatever state the device's Sync Servers
 * and accounts are in, nothing the Graphs page, the Import to Sync+ dialog or a refused write offers
 * leads to Billing, pricing or a trial. Google Play's Payments policy rejects a build that does.
 */

import { quotaErrorCodeSchema, type SyncAccountSummary, type SyncPlanNotice } from '@appsoftwareltd/etherpk-shared'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { describeWriteRefusal } from '#lib/sync/write-refusal.js'
import { graphChoicePanels } from '#lib/workspace/graph-choice-panels.js'
import { serverPlanGate, type ServerAuthState } from '#lib/workspace/graph-picker-helpers.js'

import type { StoreRules } from './store-rules'

/** A fixed seed keeps CI deterministic; `STORE_FUZZ_SEED` and `STORE_FUZZ_RUNS` hunt for more. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.STORE_FUZZ_SEED
    return { numRuns: Number(process.env.STORE_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261201 : Number(seed) }
}

const STORE: StoreRules = { store: 'google-play', accountSite: 'example.test' }

/** Words that offer Sync+ or send someone to buy it. Plain status ("Sync+ is not active") is allowed. */
const SELLING = /billing|pricing|price|trial|checkout/i
const SELLING_LABELS = new Set(['Start free trial', 'Get Sync+', 'Restart Sync+', 'Fix payment', 'Open Billing', 'See pricing', 'See Sync+ pricing'])

const planNoticeArb = fc.constantFrom<SyncPlanNotice>(null, 'upsell', 'ended', 'payment_failed', 'payment_overdue', 'pending', 'unconfirmed')
const authStateArb = fc.constantFrom<ServerAuthState>('checking', 'authenticated', 'signed-out', 'unavailable', 'locked')

function account(plan: string, ownedGraphs: number, mode: 'managed' | 'standalone'): SyncAccountSummary {
    return {
        principal: { id: 'p1', email: 'someone@example.test', name: null, image: null },
        authentication: mode === 'managed' ? { mode: 'managed', method: 'oidc' } : { mode: 'standalone', method: 'pat' },
        entitlement: {
            plan,
            status: 'active',
            limits: { ownedGraphs, ownedStorageBytes: 0, playersPerGraph: 0, assetBytes: 0, assetChunks: 0 },
            usage: { ownedGraphs: 0, ownedStorageBytes: 0 },
        },
    } as SyncAccountSummary
}

/** One Sync Server the device holds, as the Graphs page sees it in a store build. */
const serverArb = fc
    .record({
        kind: fc.constantFrom('managed' as const, 'custom' as const),
        authState: authStateArb,
        plan: fc.constantFrom('free', 'sync_plus', 'remote-pending', 'remote-unavailable'),
        ownedGraphs: fc.constantFrom(0, 25),
        planNotice: planNoticeArb,
        shownPlanNotice: planNoticeArb,
    })
    .map((server) => {
        const gate = serverPlanGate({
            authState: server.authState,
            kind: server.kind,
            host: 'sync.example.test',
            account: account(server.plan, server.ownedGraphs, server.kind === 'managed' ? 'managed' : 'standalone'),
            planNotice: server.planNotice,
            shownPlanNotice: server.shownPlanNotice,
            store: STORE,
        })
        return {
            kind: server.kind,
            authState: server.authState,
            syncPlusRequired: gate.syncPlusRequired,
            planEnded: server.planNotice === 'ended',
            createBlockedReason: gate.createBlockedReason,
        }
    })

describe('a store build of the Graphs page', () => {
    it('offers no link, pricing or trial in the synced panel or the Import to Sync+ dialog, whatever the servers say', () => {
        fc.assert(
            fc.property(fc.boolean(), fc.boolean(), fc.array(serverArb, { maxLength: 3 }), (folderSupported, managedOffered, servers) => {
                // The layout data of a store build: no account-site address and no offer (layout-data.ts).
                const { synced } = graphChoicePanels({ folderSupported, managedOffered, servers, trialUrl: null, billingUrl: null, pricingUrl: null, offer: null, storeSite: STORE.accountSite })
                for (const button of [synced.primary, synced.secondary]) {
                    if (button === null) continue
                    expect(button.action.kind).not.toBe('link')
                    expect(SELLING_LABELS.has(button.label)).toBe(false)
                }
                expect(synced.plan?.pricingUrl ?? null).toBe(null)
                for (const text of [synced.plan?.text, synced.reason, ...servers.map((server) => server.createBlockedReason)]) {
                    if (text) expect(text).not.toMatch(SELLING)
                }
            }),
            fuzz(500),
        )
    })

    it('names the account site wherever a managed account needs Sync+ to create a graph', () => {
        fc.assert(
            fc.property(serverArb, (server) => {
                if (server.syncPlusRequired) expect(server.createBlockedReason).toContain(STORE.accountSite)
            }),
            fuzz(300),
        )
    })
})

describe('a store build\'s refused write', () => {
    it('offers no Billing link and no Billing page, whoever owns the graph and whatever the plan', () => {
        fc.assert(
            fc.property(
                fc.constantFrom(...quotaErrorCodeSchema.options),
                fc.constantFrom(true, false, null),
                planNoticeArb,
                fc.boolean(),
                (quotaCode, owner, plan, managed) => {
                    const copy = describeWriteRefusal({ refusal: { quotaCode }, owner, plan, managed, store: STORE })
                    expect(copy.billing).toBe(null)
                    expect(`${copy.reason} ${copy.next}`).not.toMatch(/billing/i)
                },
            ),
            fuzz(300),
        )
    })
})
