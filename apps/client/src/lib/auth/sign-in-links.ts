/**
 * Links that send a person to sign in or connect, and bring them back to the page they were on.
 * `/auth/login` carries `redirect` through the OAuth transaction and checks it with
 * `safeReturnPath`; the Graphs page checks `return` the same way once a connection is saved.
 */

/** The page the browser is on, as a same-origin path to come back to. */
export function currentReturnPath(location: Pick<Location, 'pathname' | 'search'>): string {
    return location.pathname + location.search
}

/**
 * The Graphs page to come back to after a sign-in started on it: the same address, tab and server
 * sub-tab included, with `managed=connected` so the page says the sign-in worked. Notices left by an
 * earlier arrival (`managed`, `sync`) are dropped, so only this one shows.
 */
export function returnHereSignedIn(location: Pick<Location, 'pathname' | 'search'>): string {
    const query = new URLSearchParams(location.search)
    query.delete('managed')
    query.delete('sync')
    query.set('managed', 'connected')
    return `${location.pathname}?${query}`
}

/**
 * The pages that only say what EtherPK is: the home page. A sign-in begun on one has nothing to come
 * back to, since the person came for their graphs. (`/privacy` and `/terms` send the browser to the
 * account site's pages, so they have no header with a Sign in.)
 */
export const SIGNED_OUT_PAGES: readonly string[] = ['/home']

/**
 * Where a sign-in begun from the header ends: the Graphs page, marked as signed in, from a page that
 * only says what EtherPK is, and otherwise the page it began on, so a document someone was about to
 * open is not lost.
 */
export function signInReturnPath(location: Pick<Location, 'pathname' | 'search'>): string {
    const pathname = location.pathname.length > 1 ? location.pathname.replace(/\/$/, '') : location.pathname
    return SIGNED_OUT_PAGES.includes(pathname) ? '/graphs?managed=connected' : currentReturnPath(location)
}

/** Managed sign-in, coming back to `returnPath` when given. */
export function managedSignInHref(returnPath?: string | null): string {
    return returnPath ? `/auth/login?${new URLSearchParams({ redirect: returnPath })}` : '/auth/login'
}

/** Sync settings on the Graphs page, coming back to `returnPath` once connected. */
export function syncConnectHref(returnPath?: string | null): string {
    const query = new URLSearchParams({ sync: 'connect' })
    if (returnPath) query.set('return', returnPath)
    return `/graphs?${query}`
}
