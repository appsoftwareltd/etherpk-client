/**
 * How this copy of EtherPK runs, as `app_opened` reports it (ADR 0187): a browser tab, a web app
 * installed from the browser, or one of the Native Apps, with the Android app named by where it came
 * from. One value of a fixed list, built from what the page knows of its shell, so it says which apps
 * are used without saying anything about the person using one.
 */
import type { AppStore, ShellPlatform } from '@appsoftwareltd/etherpk-native-bridge'

export const APP_RUNTIMES = ['browser', 'web-app', 'android-play', 'android-direct', 'windows', 'macos', 'linux'] as const
export type AppRuntime = (typeof APP_RUNTIMES)[number]

export interface RuntimeFacts {
    /** The Native App's system, or null in a browser. */
    platform: ShellPlatform | null
    /** The app store the Native App was built for, or null for one downloaded directly. */
    store: AppStore | null
    /** The page shows in its own window rather than a browser tab (display mode `standalone`). */
    standalone: boolean
}

export function appRuntime({ platform, store, standalone }: RuntimeFacts): AppRuntime {
    if (platform === null) return standalone ? 'web-app' : 'browser'
    if (platform === 'android') return store === 'google-play' ? 'android-play' : 'android-direct'
    return platform
}
