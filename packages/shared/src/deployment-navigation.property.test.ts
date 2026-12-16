import { describe, expect, it } from 'vitest'

import { buildApplicationNavigation, GRAPHS_MENU_LABEL, PUBLIC_DOCS_URL } from './deployment-navigation'

/**
 * Whatever a deployment passes, the header has one Dashboard link, never links a managed Sync
 * Server, and keeps its order. This package has no fast-check, and the options are few enough to
 * walk whole (1,296 combinations), which beats sampling them.
 */

const SYNC = 'https://sync.example.test/'
const PRICING = 'https://www.example.test/pricing'
const DASHBOARD = 'https://app.example.test/dashboard'

type Options = Parameters<typeof buildApplicationNavigation>[0]

function everyOption(): Options[] {
    const all: Options[] = []
    for (const managed of [true, false]) {
        for (const signedIn of [true, false]) {
            for (const syncServerUrl of [SYNC, null, undefined]) {
                for (const pricingUrl of [PRICING, null, undefined]) {
                    for (const graphsMenu of [true, false, undefined]) {
                        for (const blog of [true, false, undefined]) {
                            for (const current of ['sync-server', 'dashboard', null, undefined] as const) {
                                all.push({ managed, signedIn, syncServerUrl, pricingUrl, graphsUrl: DASHBOARD, graphsMenu, blog, current })
                            }
                        }
                    }
                }
            }
        }
    }
    return all
}

const ORDER = ['Sync+ Pricing', 'Sync Server', 'Dashboard', GRAPHS_MENU_LABEL, 'Docs', 'Blog']

describe('buildApplicationNavigation', () => {
    it('has one Dashboard link, in the fixed order, with at most one current item', () => {
        for (const given of everyOption()) {
            const items = buildApplicationNavigation(given)
            const labels = items.map((item) => item.label)
            expect(labels.filter((name) => name === 'Dashboard')).toHaveLength(1)
            expect(new Set(labels).size).toBe(labels.length)
            expect(labels).toEqual([...labels].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)))
            expect(items.find((item) => item.label === 'Dashboard')?.href).toBe(DASHBOARD)
            expect(items.find((item) => item.label === 'Docs')?.href).toBe(PUBLIC_DOCS_URL)
            expect(items.filter((item) => item.current).length).toBeLessThanOrEqual(1)
            expect(labels.includes(GRAPHS_MENU_LABEL)).toBe(given.graphsMenu === true)
        }
    })

    it('never links the Sync Server on the managed service, and links pricing only signed out', () => {
        for (const given of everyOption()) {
            const items = buildApplicationNavigation({ ...given, managed: true })
            expect(items.map((item) => item.href)).not.toContain(SYNC)
            expect(items.some((item) => item.label === 'Sync Server')).toBe(false)
            expect(items.some((item) => item.label === 'Sync+ Pricing')).toBe(!given.signedIn && Boolean(given.pricingUrl))
        }
    })

    it('links a standalone Sync Server whenever the deployment names one, and never pricing', () => {
        for (const given of everyOption()) {
            const items = buildApplicationNavigation({ ...given, managed: false })
            expect(items.some((item) => item.label === 'Sync Server')).toBe(Boolean(given.syncServerUrl))
            expect(items.some((item) => item.label === 'Sync+ Pricing')).toBe(false)
        }
    })
})
