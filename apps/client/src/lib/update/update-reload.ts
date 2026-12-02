/**
 * The notice after an update loads the page again.
 *
 * A tab that learns of a newer build loads its next page in full, so it stops running the code of
 * the build before (the root layout's `beforeNavigate`). The open graph closes and opens again,
 * which looks like a fault when nothing says why. So the page that leaves records the build it
 * ran, and the page that loads next reads the record, once, and says what happened.
 *
 * The record is in sessionStorage: it belongs to this tab, and it outlives the page load. A
 * browser that refuses session storage shows no notice, and the update goes on as before.
 */

/** What tells one build from the next (`BuildInfo` in the shared package's build stamp). */
export interface RunningBuild {
    /** The release version a person knows the build by. */
    version: string
    /** The commit the build was made from, or `unknown`. */
    commit: string
    /** When the build was made, which differs between two builds of one commit. */
    builtAt: string
}

/** The id of the notice, so a second one replaces the first. */
export const UPDATE_RELOAD_NOTICE = 'update-reload'

const KEY = 'etherpk.update-reload'

/** The tab's session storage. Reading the property itself throws where the browser blocks site data. */
type TabStorage = () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function isRunningBuild(value: unknown): value is RunningBuild {
    if (typeof value !== 'object' || value === null) return false
    const { version, commit, builtAt } = value as Record<string, unknown>
    return typeof version === 'string' && typeof commit === 'string' && typeof builtAt === 'string'
}

/** Record that the page is about to load again for an update, with the build it leaves. */
export function markUpdateReload(storage: TabStorage, leaving: RunningBuild): void {
    try {
        const { version, commit, builtAt } = leaving
        storage().setItem(KEY, JSON.stringify({ version, commit, builtAt }))
    } catch (error) {
        console.warn('[update] could not record the reload for an update, so no notice will follow it', error)
    }
}

/**
 * The build that left when an update loaded this page, or null when no update did. The record is
 * removed as it is read, so a reload the person makes afterwards says nothing.
 */
export function takeUpdateReload(storage: TabStorage): RunningBuild | null {
    try {
        const tab = storage()
        const kept = tab.getItem(KEY)
        if (kept === null) return null
        tab.removeItem(KEY)
        const left: unknown = JSON.parse(kept)
        return isRunningBuild(left) ? left : null
    } catch (error) {
        console.warn('[update] could not read whether an update loaded this page', error)
        return null
    }
}

/** What the notice says: `left` is the build the page ran before it loaded again, `now` the one it runs. */
export function updateReloadText(left: RunningBuild, now: RunningBuild): string {
    if (left.version !== now.version) {
        return `EtherPK was updated to version ${now.version}. The page loaded again to use the new version.`
    }
    // The same files as before: the server announced a build and then answered with the old one,
    // or the page came from this device's kept copy because the server did not answer in time.
    if (left.commit === now.commit && left.builtAt === now.builtAt) {
        return `EtherPK loaded the page again to update, but the new version did not load. This tab still runs version ${now.version}. To try again, reload the page.`
    }
    // A build between two releases carries the version of the release before it.
    return `EtherPK was updated, and its version is still ${now.version}. The page loaded again to use the update.`
}
