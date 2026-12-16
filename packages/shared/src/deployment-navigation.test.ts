import { describe, expect, it } from 'vitest'

import {
    NAV_EMAIL_MAX_CHARACTERS,
    PUBLIC_BLOG_URL,
    PUBLIC_DOCS_URL,
    buildApplicationNavigation,
    buildAccountUrl,
    buildAdminUsersUrl,
    buildBillingUrl,
    buildDeleteAccountUrl,
    buildHomeUrl,
    buildPricingUrl,
    buildClientDemoUrl,
    buildClientAgentsUrl,
    buildClientGraphsUrl,
    GRAPHS_MENU_LABEL,
    buildClientHomeUrl,
    buildManagedSignedOutUrl,
    buildSyncAccessTokensUrl,
    buildSyncServerUrl,
    buildSyncStorageAdminUrl,
    parseNavigationOrigin,
    truncateNavigationEmail,
} from './deployment-navigation'

describe('deployment navigation', () => {
    it('keeps a short signed-in email unchanged', () => {
        expect(truncateNavigationEmail('person@example.com')).toBe('person@example.com')
    })

    it('uses three ASCII dots while keeping the display to the fixed character limit', () => {
        const email = 'a-very-long-account-name@example.com'
        const displayed = truncateNavigationEmail(email)

        expect(displayed).toBe('a-very-long-account-name@...')
        expect(displayed).toHaveLength(NAV_EMAIL_MAX_CHARACTERS)
    })

    it('builds the Client graphs destination from a validated application origin', () => {
        expect(buildClientGraphsUrl('https://app.example.com')).toBe('https://app.example.com/dashboard')
        expect(buildClientGraphsUrl('http://localhost:5174')).toBe('http://localhost:5174/dashboard')
    })

    it('builds the Client demo destination from the same origin', () => {
        expect(buildClientDemoUrl('https://app.example.com')).toBe('https://app.example.com/demo')
        expect(() => buildClientDemoUrl('https://app.example.com/path')).toThrow('CLIENT_PUBLIC_URL')
    })

    it('builds shared Account and Sync Server navigation destinations', () => {
        expect(buildAccountUrl('https://www.example.com')).toBe('https://www.example.com/account')
        expect(buildBillingUrl('https://www.example.com')).toBe('https://www.example.com/billing')
        expect(buildDeleteAccountUrl('https://www.example.com')).toBe('https://www.example.com/delete-account')
        expect(buildPricingUrl('https://www.example.com')).toBe('https://www.example.com/pricing')
        expect(buildSyncServerUrl('https://sync.example.com')).toBe('https://sync.example.com/')
        expect(buildSyncServerUrl('http://sync.localhost:5273')).toBe('http://sync.localhost:5273/')
    })

    // The administrator's pages on the managed service: Users is Corporate's, Storage the Server's.
    it('builds the administrator destinations on each origin', () => {
        expect(buildAdminUsersUrl('https://www.example.com')).toBe('https://www.example.com/admin/users')
        expect(buildSyncStorageAdminUrl('https://sync.example.com')).toBe('https://sync.example.com/admin/storage')
        expect(() => buildSyncStorageAdminUrl('https://sync.example.com/path')).toThrow('Sync Server origin')
    })

    // Where a person on Managed Sync revokes an agent's token: a tab of the Client's Dashboard.
    it('builds the address of the Dashboard\'s Agents tab', () => {
        expect(buildClientAgentsUrl('https://app.example.com')).toBe('https://app.example.com/dashboard?tab=agents')
        expect(() => buildClientAgentsUrl('https://app.example.com/path')).toThrow('CLIENT_PUBLIC_URL')
    })

    // A standalone Sync Server's own page.
    it('builds the Sync Server access tokens destination', () => {
        expect(buildSyncAccessTokensUrl('https://sync.example.com')).toBe('https://sync.example.com/account/tokens')
        expect(() => buildSyncAccessTokensUrl('https://sync.example.com/path')).toThrow('Sync Server origin')
    })

    it('builds the public home that the Client names as its canonical marketing page', () => {
        expect(buildHomeUrl('https://www.example.com')).toBe('https://www.example.com/home')
        expect(buildHomeUrl('http://localhost:5275')).toBe('http://localhost:5275/home')
        expect(() => buildHomeUrl('https://www.example.com/home')).toThrow('Corporate origin')
    })

    // A standalone deployment has no Corporate, so the Sync Server's logo and sign-out lead here.
    it("builds the Client's public home from its validated origin", () => {
        expect(buildClientHomeUrl('https://app.example.com')).toBe('https://app.example.com/home')
        expect(buildClientHomeUrl('http://localhost:5173')).toBe('http://localhost:5173/home')
        expect(() => buildClientHomeUrl('https://app.example.com/home')).toThrow('CLIENT_PUBLIC_URL')
    })

    // Every managed sign-out finishes on Corporate's home, whichever app it started in, and the
    // page says once that the browser is signed out.
    it('builds the one landing every managed sign-out finishes on', () => {
        expect(buildManagedSignedOutUrl('https://www.example.com'))
            .toBe('https://www.example.com/home?managed=signed-out')
        expect(() => buildManagedSignedOutUrl('https://www.example.com/home')).toThrow('Corporate origin')
    })

    // Account and Billing belong to the person, so they are in the account menu, never up here.
    // Signed in on the managed service there is no Sync Server link either: what a person does
    // with Managed Sync is on the Dashboard.
    it('carries only cross-application destinations, never Account or an application-local page', () => {
        expect(buildApplicationNavigation({
            managed: true,
            signedIn: true,
            syncServerUrl: 'https://sync.example.com/',
            pricingUrl: 'https://www.example.com/pricing',
            graphsUrl: 'https://app.example.com/dashboard',
        })).toEqual([
            { href: 'https://app.example.com/dashboard', label: 'Dashboard', current: false },
            { href: PUBLIC_DOCS_URL, label: 'Docs', current: false },
        ])
    })

    it('ends with the public docs on every origin, managed or standalone', () => {
        for (const managed of [true, false]) {
            expect(buildApplicationNavigation({ managed, signedIn: false, graphsUrl: '/dashboard' }).at(-1))
                .toEqual({ href: 'https://docs.etherpk.com', label: 'Docs', current: false })
        }
    })

    // Only Corporate asks for the blog, so every other origin ends at Docs, as above.
    it('adds the blog after the docs when asked, and only then', () => {
        const links = (blog?: boolean) => buildApplicationNavigation({
            managed: true,
            signedIn: false,
            graphsUrl: '/dashboard',
            blog,
        }).slice(-2)
        expect(links(true)).toEqual([
            { href: PUBLIC_DOCS_URL, label: 'Docs', current: false },
            { href: PUBLIC_BLOG_URL, label: 'Blog', current: false },
        ])
        expect(links(true)[1]?.href).toBe('https://blog.etherpk.com')
        expect(links(false).at(-1)?.label).toBe('Docs')
        expect(links(undefined).at(-1)?.label).toBe('Docs')
    })

    it('keeps Sync Server, Dashboard and Docs in standalone mode and marks the current one', () => {
        expect(buildApplicationNavigation({
            managed: false,
            signedIn: true,
            syncServerUrl: 'https://sync.example.com/',
            graphsUrl: '/dashboard',
            current: 'dashboard',
        })).toEqual([
            { href: 'https://sync.example.com/', label: 'Sync Server', current: false },
            { href: '/dashboard', label: 'Dashboard', current: true },
            { href: PUBLIC_DOCS_URL, label: 'Docs', current: false },
        ])
    })

    const firstLink = (managed: boolean, signedIn: boolean, pricingUrl: string | null = managed ? 'https://www.example.com/pricing' : null) =>
        buildApplicationNavigation({
            managed,
            signedIn,
            syncServerUrl: 'https://sync.example.com/',
            pricingUrl,
            graphsUrl: '/dashboard',
            current: 'sync-server',
        })[0]

    // A standalone Server sells nothing and keeps pages of its own, so its link always opens the
    // Server. The full name stays: a bare "Sync" would read as the Dashboard's own Sync tab.
    it('links a standalone Sync Server, signed in or out', () => {
        for (const signedIn of [true, false]) {
            expect(firstLink(false, signedIn)).toEqual({ href: 'https://sync.example.com/', label: 'Sync Server', current: true })
        }
    })

    // Someone signed out has no Sync+ account yet, so on the managed service the first link shows
    // what Sync+ costs, and is named for the page it opens.
    it('links the pricing page for a signed-out visitor to the managed service', () => {
        expect(firstLink(true, false)).toEqual({ href: 'https://www.example.com/pricing', label: 'Sync+ Pricing', current: true })
    })

    // The managed Sync Server has no pages for a person, so nothing in the header leads there:
    // not for someone signed in, and not in place of a pricing page the deployment did not name.
    it('never links the managed Sync Server', () => {
        expect(firstLink(true, true)?.label).toBe('Dashboard')
        expect(firstLink(true, false, null)?.label).toBe('Dashboard')
        for (const signedIn of [true, false]) {
            for (const pricingUrl of ['https://www.example.com/pricing', null]) {
                const hrefs = buildApplicationNavigation({
                    managed: true,
                    signedIn,
                    syncServerUrl: 'https://sync.example.com/',
                    pricingUrl,
                    graphsUrl: '/dashboard',
                }).map((item) => item.href)
                expect(hrefs).not.toContain('https://sync.example.com/')
            }
        }
    })

    // One name on every origin, after the page the link opens.
    it('names the Client link "Dashboard" on every origin', () => {
        expect(buildApplicationNavigation({ managed: true, signedIn: true, graphsUrl: 'https://app.example.com/dashboard' })[0])
            .toEqual({ href: 'https://app.example.com/dashboard', label: 'Dashboard', current: false })
        expect(buildApplicationNavigation({ managed: false, signedIn: false, graphsUrl: '/dashboard' })[0])
            .toEqual({ href: '/dashboard', label: 'Dashboard', current: false })
    })

    // The Client alone has a menu of graphs and folders. Its item follows Dashboard, opens the same
    // page, and is never marked current: the Dashboard link is the one that names the page.
    it('adds the Graphs and Folders item after Dashboard only when asked', () => {
        const labels = (graphsMenu?: boolean) =>
            buildApplicationNavigation({ managed: true, signedIn: true, graphsUrl: '/dashboard', graphsMenu, current: 'dashboard' })
        expect(labels(true)).toEqual([
            { href: '/dashboard', label: 'Dashboard', current: true },
            { href: '/dashboard', label: GRAPHS_MENU_LABEL, current: false },
            { href: PUBLIC_DOCS_URL, label: 'Docs', current: false },
        ])
        expect(GRAPHS_MENU_LABEL).toBe('Graphs and Folders')
        for (const without of [false, undefined]) {
            expect(labels(without).map((item) => item.label)).toEqual(['Dashboard', 'Docs'])
        }
    })

    it('rejects unsafe or ambiguous navigation origins', () => {
        expect(() => parseNavigationOrigin('http://app.example.com', 'CLIENT_PUBLIC_URL'))
            .toThrow('CLIENT_PUBLIC_URL must use HTTPS except on localhost')
        expect(() => parseNavigationOrigin('https://app.example.com/subpath', 'CLIENT_PUBLIC_URL'))
            .toThrow('CLIENT_PUBLIC_URL must be an origin without a path, query, or fragment')
    })
})
