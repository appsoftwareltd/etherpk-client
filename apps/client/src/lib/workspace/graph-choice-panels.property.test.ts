/**
 * Property tests for the ways into Sync+ the Dashboard's Synced Graph panel offers
 * (`graph-choice-panels.ts`): whatever Sync Servers the device holds and whatever the account
 * site's addresses and terms are, a button that leaves for the account site leads to the pricing
 * page or to Billing, each on its own job, and the panel never links the same page twice.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { graphChoicePanels, syncPlusWayIn, type ChoiceServer } from './graph-choice-panels'
import type { ServerAuthState } from './graph-picker-helpers'

/** A fixed seed keeps CI deterministic; `PANEL_FUZZ_SEED` and `PANEL_FUZZ_RUNS` hunt for more. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.PANEL_FUZZ_SEED
    return { numRuns: Number(process.env.PANEL_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261217 : Number(seed) }
}

const PRICING = 'https://www.example.test/pricing'
const BILLING = 'https://www.example.test/billing'

const serverArb: fc.Arbitrary<ChoiceServer> = fc
    .record({
        kind: fc.constantFrom('managed' as const, 'custom' as const),
        authState: fc.constantFrom<ServerAuthState>('checking', 'authenticated', 'signed-out', 'unavailable', 'locked'),
        syncPlusRequired: fc.boolean(),
        planEnded: fc.boolean(),
        blocked: fc.boolean(),
    })
    .map(({ blocked, ...server }) => ({
        ...server,
        // Only a managed account can need Sync+, and one that does cannot take a graph.
        syncPlusRequired: server.kind === 'managed' && server.syncPlusRequired,
        createBlockedReason: blocked || (server.kind === 'managed' && server.syncPlusRequired) ? 'Something stands in the way.' : null,
    }))

const offerArb = fc.option(
    fc.record({
        billingEnabled: fc.boolean(),
        monthlyPriceDisplay: fc.constant('¤12.34'),
        billedYearly: fc.boolean(),
        priceIsLowest: fc.boolean(),
        trialDays: fc.constantFrom(0, 9),
    }),
    { nil: null },
)

const inputArb = fc.record({
    folderSupported: fc.boolean(),
    managedOffered: fc.boolean(),
    servers: fc.array(serverArb, { maxLength: 3 }),
    pricingUrl: fc.constantFrom(PRICING, null),
    billingUrl: fc.constantFrom(BILLING, null),
    offer: offerArb,
    storeSite: fc.constant(null),
})

describe('the Synced Graph panel, over any servers and account-site addresses', () => {
    it('sends a first subscription to the pricing page and a restart to Billing, and nowhere else', () => {
        fc.assert(
            fc.property(inputArb, (input) => {
                const { synced } = graphChoicePanels(input)
                for (const button of [synced.primary, synced.secondary]) {
                    if (button?.action.kind !== 'link') continue
                    // An address this Client was given, never one built here.
                    expect([PRICING, BILLING]).toContain(button.action.href)
                    if (button.label === 'Restart Sync+') expect(button.action.href).toBe(BILLING)
                    // Where a plan is chosen, whenever this Client knows that page.
                    else if (input.pricingUrl) expect(button.action.href).toBe(PRICING)
                }
            }),
            fuzz(1000),
        )
    })

    it('links the pricing page once: not beside a button that already leads there', () => {
        fc.assert(
            fc.property(inputArb, (input) => {
                const { synced } = graphChoicePanels(input)
                const primaryHref = synced.primary.action.kind === 'link' ? synced.primary.action.href : null
                if (primaryHref === PRICING) expect(synced.plan?.pricingUrl ?? null).toBeNull()
                // A link beside the sentence is the pricing page this Client was given, or none.
                expect([PRICING, null]).toContain(synced.plan?.pricingUrl ?? null)
            }),
            fuzz(1000),
        )
    })

    it('offers a way into Sync+ whenever a managed account needs it and this Client knows the page', () => {
        fc.assert(
            fc.property(inputArb, (input) => {
                const { synced } = graphChoicePanels(input)
                const canCreate = input.servers.some((server) => server.authState === 'checking' || (server.authState === 'authenticated' && server.createBlockedReason === null))
                const managed = input.servers.find((server) => server.kind === 'managed')
                if (canCreate || !managed?.syncPlusRequired) return
                const wayIn = syncPlusWayIn({ ended: managed.planEnded, pricingUrl: input.pricingUrl, billingUrl: input.billingUrl })
                if (wayIn === null) expect(synced.primary.action.kind).toBe('create-synced')
                else expect(synced.primary.action).toEqual({ kind: 'link', href: wayIn })
            }),
            fuzz(1000),
        )
    })
})

describe('syncPlusWayIn', () => {
    it('never sends an ended subscription to the pricing page, and is null only with no page to give', () => {
        fc.assert(
            fc.property(fc.boolean(), fc.constantFrom(PRICING, null), fc.constantFrom(BILLING, null), (ended, pricingUrl, billingUrl) => {
                const wayIn = syncPlusWayIn({ ended, pricingUrl, billingUrl })
                if (ended) expect(wayIn).toBe(billingUrl)
                else expect(wayIn).toBe(pricingUrl ?? billingUrl)
            }),
            fuzz(50),
        )
    })
})
