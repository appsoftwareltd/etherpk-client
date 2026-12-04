/**
 * What a Native App built for an app store may say about Sync+, and which Built-in Extensions it
 * leaves out.
 *
 * Google Play's Payments policy forbids an app on Play to lead people to pay anywhere but Play: no
 * price, no offer of a plan, and no link to a page that sells one. EtherPK sells Sync+ only on its
 * account site, so the Play build of the Android app sells none of it. The page leaves out every
 * pricing, Billing and account-site link (`layout-data.ts`) and, where the web offers Sync+, states
 * the account's plan and names the account site in plain text, which Google allows an app that
 * sells nothing.
 *
 * Google Play's AI-Generated Content policy asks an app that generates content with AI to let people
 * report an answer from inside the app. Agent Chat calls the person's own model provider and has no
 * such report, so an app from a store leaves Agent Chat out (`extensionsLeftOut`): no chat, no Agent
 * button, no Agent Chats View and no Model Connections. The apps downloaded directly and the web keep it.
 *
 * The shell says which store it was built for in `ShellInfo.store`. Read once, as the bridge is.
 */
import type { ShellInfo } from '@appsoftwareltd/etherpk-native-bridge'

import { nativeBridge } from './bridge.js'

export interface StoreRules {
    /** The store the shell named. */
    store: string
    /** The account site as a sentence names it, such as `example.com`. Never a link. */
    accountSite: string
}

/**
 * The rules the page follows, or null where it sells as the web does: in a browser, in an app
 * downloaded directly, and in a build with no account site, which has no Sync+ to sell.
 *
 * A store this page does not know is still a store: its rules are followed rather than guessed at.
 * Exported for tests.
 */
export function storeRulesOf(info: ShellInfo | null, accountIssuer: string | null): StoreRules | null {
    const store = info?.store
    if (store === undefined || store === null || accountIssuer === null) return null
    return { store, accountSite: siteName(accountIssuer) }
}

/** `https://www.example.com` reads as `example.com`. */
function siteName(issuer: string): string {
    return new URL(issuer).hostname.replace(/^www\./, '')
}

const shellInfo = nativeBridge()?.info ?? null
// The build's settings are read only inside a Native App: the Headless Client bundles this module
// and defines no `__INSTALLED_BUILD__`.
const rules = shellInfo?.store ? storeRulesOf(shellInfo, __INSTALLED_BUILD__?.accountIssuer ?? null) : null

/** The store rules this page follows, or null where none apply. */
export function storeRules(): StoreRules | null {
    return rules
}

/** The ids of the Built-in Extensions an app from a store leaves out. */
export const STORE_LEFT_OUT_EXTENSIONS: readonly string[] = ['agent-chat']

/**
 * The Built-in Extensions the app in this shell leaves out: none in a browser and in an app
 * downloaded directly. Unlike `storeRulesOf`, it does not depend on an account site, since a build
 * with no Sync+ to sell is still an app from the store.
 *
 * A store this page does not know is still a store: its rules are followed rather than guessed at.
 * Exported for tests.
 */
export function extensionsLeftOutOf(info: ShellInfo | null): readonly string[] {
    const store = info?.store
    return store === undefined || store === null ? [] : STORE_LEFT_OUT_EXTENSIONS
}

/** The ids of the Built-in Extensions this page leaves out (`built-ins.ts`). */
export function extensionsLeftOut(): readonly string[] {
    return extensionsLeftOutOf(shellInfo)
}

/**
 * What a store build says in place of each offer the web makes. One wording for each state, used
 * wherever that state is shown: the Graphs page, the Sync tab, the Import to Sync+ dialog and a
 * graph's sync status.
 */
export const STORE_PLAN_TEXT = {
    /** A Free account, wherever the web offers Sync+ or links to Billing. */
    inactive: (site: string) => `Sync+ is not active for this account. You can start Sync+ at ${site}.`,
    /** Why a Free account cannot create a synced graph. */
    createNeedsSyncPlus: (site: string) =>
        `Synced graphs need Sync+, which is not active for this account. You can start Sync+ at ${site}.`,
    /** Why an account whose Sync+ has ended cannot create a synced graph. */
    createNeedsRestart: (site: string) =>
        `Synced graphs need Sync+, and this account's subscription has ended. You can restart Sync+ at ${site}.`,
    /** Under the notice that an account's Sync+ has ended. */
    restart: (site: string) => `You can restart Sync+ at ${site}.`,
    /** Under the notice that others cannot share a graph with an address not yet verified. */
    verifyEmail: (site: string) => `You can verify the address at ${site}.`,
    /** The Graphs page's short line under a failed payment. */
    fixPayment: (site: string) => `You can fix the payment at ${site}.`,
    payment_failed: (site: string) =>
        `Your last Sync+ payment failed. Fix the payment at ${site} to keep syncing: if it is not paid, the graphs you own become read-only.`,
    payment_overdue: (site: string) =>
        `A Sync+ payment is overdue, so the graphs you own are read-only. You can still open, export and delete them. Fix the payment at ${site} to make them writable again.`,
} as const
