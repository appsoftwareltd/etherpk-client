/** Keep signed-in account state compact enough for the shared application navbar. */
export const NAV_EMAIL_MAX_CHARACTERS = 28

/**
 * The published user docs. One site for every deployment, managed or standalone, which is why
 * it is a constant rather than deployment configuration like the origins below.
 */
export const PUBLIC_DOCS_URL = 'https://docs.etherpk.com'

/**
 * The EtherPK blog, linked beneath the docs on the landing page and after them in Corporate's
 * header. One site for every deployment.
 */
export const PUBLIC_BLOG_URL = 'https://blog.etherpk.com'

/**
 * Where the Client's source is published: its source-available Public Repository (ADR 0096).
 */
export const CLIENT_REPOSITORY_URL = 'https://github.com/appsoftwareltd/etherpk-client'

/**
 * EtherPK's community server on Discord, linked beneath the Client's repository on the landing
 * page. The invite never expires. The user docs and every README carry the same link, the npm
 * package's included, so a new invite means changing each of them.
 */
export const COMMUNITY_DISCORD_URL = 'https://discord.gg/m9vScxQzvp'

export interface ApplicationNavigationItem {
    href: string
    label: 'Sync+ Pricing' | 'Sync Server' | 'Dashboard' | 'Graphs and Folders' | 'Docs' | 'Blog'
    current: boolean
}

/** The Client's menu of graphs and folders, as the header names it. The Client hangs its menu on the item with this label. */
export const GRAPHS_MENU_LABEL = 'Graphs and Folders' satisfies ApplicationNavigationItem['label']

export interface ApplicationNavigationOptions {
    /**
     * A managed deployment (Corporate in front) has no Sync Server link for someone signed in:
     * what a person does with Managed Sync is on the Client's Dashboard. A standalone one links
     * its Sync Server, which keeps pages of its own.
     */
    managed: boolean
    /**
     * Whether someone is signed in. Signed out on the managed service, the header links the
     * pricing page, named "Sync+ Pricing" for the page it opens.
     */
    signedIn: boolean
    syncServerUrl?: string | null
    /** Corporate's pricing page, on the managed service. */
    pricingUrl?: string | null
    /**
     * The Client's Dashboard. The link is named "Dashboard" on every origin, after the page it
     * opens.
     */
    graphsUrl: string
    /**
     * Add the item the Client hangs its menu of graphs and folders on, after Dashboard. Only the
     * Client asks for it: the other origins have no menu to show, so there the Dashboard link
     * stands alone.
     */
    graphsMenu?: boolean
    /**
     * Add the public blog after the docs. Only Corporate, the managed service's public site, asks
     * for it: the Sync Server and the Client are working tools, and their headers stay as they are.
     */
    blog?: boolean
    /** `sync-server` marks the Sync Server link, or the pricing link where that stands in its place. */
    current?: 'sync-server' | 'dashboard' | null
}

/**
 * Keep the cross-application destinations in one deliberate order on every origin: the Sync
 * Server or the pricing page (where the deployment shows one), the Dashboard, the Client's menu of
 * graphs and folders (Client only), the public docs, then (Corporate only) the blog. This tier is
 * only ever cross-application. An application's own signed-in home belongs in its section
 * navigation, and the person's Account, Billing and administration pages belong in the account
 * menu (`buildAccountMenu`), so neither appears here and the two never repeat each other.
 */
export function buildApplicationNavigation(
    options: ApplicationNavigationOptions,
): ApplicationNavigationItem[] {
    const items: ApplicationNavigationItem[] = []

    const syncItem = syncServerItem(options)
    if (syncItem) items.push(syncItem)
    items.push({
        href: options.graphsUrl,
        label: 'Dashboard',
        current: options.current === 'dashboard',
    })
    // Never the current page: it is a menu, and the page it would name is the Dashboard's link.
    if (options.graphsMenu) items.push({ href: options.graphsUrl, label: GRAPHS_MENU_LABEL, current: false })
    // Last: it leaves the deployment, and it is never the current page. One site for every
    // deployment, so it is not an option.
    items.push({ href: PUBLIC_DOCS_URL, label: 'Docs', current: false })
    // After the docs, for the same reasons.
    if (options.blog) items.push({ href: PUBLIC_BLOG_URL, label: 'Blog', current: false })

    return items
}

/**
 * The header's first link: a standalone deployment's Sync Server, or the managed service's
 * pricing page for someone signed out. Someone signed in to the managed service gets none.
 */
function syncServerItem(options: ApplicationNavigationOptions): ApplicationNavigationItem | null {
    const current = options.current === 'sync-server'
    if (!options.managed) {
        // A standalone Server sells nothing, so its link always opens the Server.
        return options.syncServerUrl ? { href: options.syncServerUrl, label: 'Sync Server', current } : null
    }
    if (options.signedIn || !options.pricingUrl) return null
    // Named for the page it opens, so nobody expects the Sync Server behind it.
    return { href: options.pricingUrl, label: 'Sync+ Pricing', current }
}

/**
 * Truncate by JavaScript characters, including the three trailing dots in the fixed limit.
 * The full email remains available to navigation components through their accessible label/title.
 */
export function truncateNavigationEmail(
    email: string,
    maxCharacters = NAV_EMAIL_MAX_CHARACTERS,
): string {
    if (email.length <= maxCharacters) return email
    if (maxCharacters <= 3) return '.'.repeat(Math.max(0, maxCharacters))
    return `${email.slice(0, maxCharacters - 3)}...`
}

/**
 * Navigation targets are deployment configuration, not arbitrary redirect URLs. Restrict them to
 * an HTTPS origin, while retaining ordinary loopback HTTP support for local development.
 */
export function parseNavigationOrigin(value: string, name: string): string {
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        throw new Error(`${name} must be an absolute HTTP or HTTPS URL`)
    }

    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
        throw new Error(`${name} must use HTTPS except on localhost`)
    }
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
        throw new Error(`${name} must be an origin without a path, query, or fragment`)
    }
    return url.origin
}

export function buildClientGraphsUrl(clientOrigin: string): string {
    return new URL('/dashboard', `${parseNavigationOrigin(clientOrigin, 'CLIENT_PUBLIC_URL')}/`).href
}

/** The Agents tab of the Client's Dashboard, where a person sets up an agent and revokes one. */
export function buildClientAgentsUrl(clientOrigin: string): string {
    return `${buildClientGraphsUrl(clientOrigin)}?tab=agents`
}

/** The Client's Demo Graph entry (ADR 0069), linked from the marketing home. */
export function buildClientDemoUrl(clientOrigin: string): string {
    return new URL('/demo', `${parseNavigationOrigin(clientOrigin, 'CLIENT_PUBLIC_URL')}/`).href
}

export function buildAccountUrl(corporateOrigin: string): string {
    return new URL('/account', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/** Corporate's billing page: where a Free account starts its Sync+ Trial (ADR 0068). */
export function buildBillingUrl(corporateOrigin: string): string {
    return new URL('/billing', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/** Corporate's page on how to have an EtherPK Account deleted, which an app's account menu links to. */
export function buildDeleteAccountUrl(corporateOrigin: string): string {
    return new URL('/delete-account', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/** Corporate's user administration: the managed service's Users page (the EtherPK accounts). */
export function buildAdminUsersUrl(corporateOrigin: string): string {
    return new URL('/admin/users', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/** The Sync Server's storage administration, which Corporate's account menu lists too. */
export function buildSyncStorageAdminUrl(serverOrigin: string): string {
    return new URL('/admin/storage', `${parseNavigationOrigin(serverOrigin, 'Sync Server origin')}/`).href
}

/** The Sync Server's Access tokens page, which every app's account menu links to. */
export function buildSyncAccessTokensUrl(serverOrigin: string): string {
    return new URL('/account/tokens', `${parseNavigationOrigin(serverOrigin, 'Sync Server origin')}/`).href
}

/** Corporate's public pricing page, linked from the Client's own landing page. */
export function buildPricingUrl(corporateOrigin: string): string {
    return new URL('/pricing', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/**
 * Corporate's public home. The Client serves the same landing page on its own origin, so a
 * managed Client names this as the page's canonical URL and search engines index one copy;
 * a standalone Client has no Corporate and names none.
 */
export function buildHomeUrl(corporateOrigin: string): string {
    return new URL('/home', `${parseNavigationOrigin(corporateOrigin, 'Corporate origin')}/`).href
}

/**
 * The Client's public home. A standalone deployment has no Corporate, so this is where the Sync
 * Server's EtherPK logo leads and where signing out of the Sync Server lands.
 */
export function buildClientHomeUrl(clientOrigin: string): string {
    return new URL('/home', `${parseNavigationOrigin(clientOrigin, 'CLIENT_PUBLIC_URL')}/`).href
}

/**
 * Where every managed sign-out finishes, whichever app it started in: Corporate's home, the
 * managed service's one public home. `managed=signed-out` makes the page say once that this
 * browser is signed out, and the page then takes it off the address.
 */
export function buildManagedSignedOutUrl(corporateOrigin: string): string {
    const url = new URL(buildHomeUrl(corporateOrigin))
    url.searchParams.set('managed', 'signed-out')
    return url.href
}

export function buildSyncServerUrl(serverOrigin: string): string {
    return new URL('/', `${parseNavigationOrigin(serverOrigin, 'Sync Server origin')}/`).href
}

function isLoopback(hostname: string): boolean {
    return hostname === 'localhost'
        || hostname.endsWith('.localhost')
        || hostname === '127.0.0.1'
        || hostname === '[::1]'
}
