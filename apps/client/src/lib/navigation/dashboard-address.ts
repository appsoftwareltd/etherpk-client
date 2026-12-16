/**
 * The address of the Dashboard: the page that lists a person's graphs, with its tabs for sync,
 * agents and the device. It has no imports, because the service worker reads it too.
 */

/** Where the Dashboard is. */
export const DASHBOARD_PATH = '/dashboard'

/**
 * Where the Dashboard was while it was the Graphs page. A page there sends on to the Dashboard, so a
 * saved link, and a link an earlier Sync Server or Headless Client wrote, still arrives (MAINTENANCE.md).
 */
export const FORMER_DASHBOARD_PATH = '/graphs'

/** The Dashboard address a former address leads to: the same query and the same fragment. */
export function movedDashboardAddress(location: Pick<Location, 'search' | 'hash'>): string {
    return `${DASHBOARD_PATH}${location.search}${location.hash}`
}
