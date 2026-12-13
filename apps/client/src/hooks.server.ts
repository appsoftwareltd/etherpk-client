import type { RequestEvent } from '@sveltejs/kit'
import type { Handle, ServerInit } from '@sveltejs/kit/hooks'
import { hostname } from 'node:os'
import { building } from '$app/env'
import { SIGNED_IN_STATUS_PATH, applySecurityHeaders } from '@appsoftwareltd/etherpk-shared'
import { createHandleError, logRequest } from '@appsoftwareltd/etherpk-shared/server/request-log'
import * as env from '$app/env/private'
import { APP_FRAME_PATH } from '#lib/document/app/app-frame-policy.js'
import { EBOOK_FRAME_PATH } from '#lib/document/ebook/ebook-frame-policy.js'
import { releaseOfFramePath } from '#lib/extensions/frame/frame-policy.js'
import { PLAYER_FRAME_PATH } from '#lib/extensions/player-frame.js'
import { initLoggerFromEnv, logger, shutdownLogger } from '#lib/server/logger.js'
import { parseOptionalManagedClientAuthConfig } from '#lib/server/auth/config.js'
import {
    clearManagedCookies,
    isClientSsoChecked,
    isClientSsoSuppressed,
    takeClientSsoAttempted,
} from '#lib/server/auth/cookies.js'
import {
    buildManagedClientSsoCheckUrl,
    managedClientSsoCheckResponse,
    shouldAskWhetherSignedInElsewhere,
    shouldAttemptManagedClientSso,
} from '#lib/server/auth/managed-routing.js'
import {
    decryptSessionCookie,
    isManagedSession,
    MANAGED_SESSION_COOKIE,
} from '#lib/server/auth/session-cookie.js'
import { SETTINGS_COOKIE_NAME, parseSettings } from '#lib/settings.js'
import {
    THEME_COOKIE_NAME,
    decorateHtmlWithTheme,
    normalizeThemePreference,
    resolveTheme,
} from '@appsoftwareltd/etherpk-shared/theme'
import { buildStampComment, decorateHtmlWithBuildStamp } from '@appsoftwareltd/etherpk-shared/build-stamp'

// Which build is serving this page: the first line of every page source, so `view-source:`
// answers it against `git log` without a shell on the box (see build-stamp.ts).
const buildStamp = buildStampComment('etherpk-client', __BUILD_INFO__)

const appHostname = hostname()

/**
 * Runs once as the server starts. A partial managed sign-in configuration stops the process here,
 * with the settings it lacks, instead of every page answering 500 with the same error.
 */
export const init: ServerInit = () => {
    if (building) return
    parseOptionalManagedClientAuthConfig(env)
}

// The same structured logger Corporate and the Sync Server use. With OPENOBSERVE_URL unset, as
// on a standalone deployment, it writes JSON lines to stdout only.
initLoggerFromEnv({
    logLevel: env.LOG_LEVEL,
    openObserveUrl: env.OPENOBSERVE_URL,
    openObserveAuth: env.OPENOBSERVE_AUTH,
})

// adapter-node closes the server on SIGTERM or SIGINT and then emits 'sveltekit:shutdown'. The
// process exits once nothing is pending, so the last OpenObserve batch ships first. Registered
// once per process: a module re-evaluated by Vite's HMR must not add a second listener.
const LOGGER_SHUTDOWN_HOOKED = Symbol.for('etherpk.client.logger-shutdown')
const processGlobals = globalThis as unknown as Record<symbol, boolean | undefined>
if (!building && !processGlobals[LOGGER_SHUTDOWN_HOOKED]) {
    processGlobals[LOGGER_SHUTDOWN_HOOKED] = true
    process.once('sveltekit:shutdown', () => void shutdownLogger())
}

/**
 * Unexpected errors and missing routes. Only a 5xx is logged, at error with its stack; the rest
 * are on the request line. Replaces SvelteKit's default, which prints ANSI-coloured text such
 * as '[404] GET /favicon.ico' into an otherwise JSON log.
 */
export const handleError = createHandleError({ logger, hostname: appHostname })

/** One JSON request line per request that reaches the server (static assets never do). */
export const handle: Handle = async ({ event, resolve }) => {
    const start = performance.now()
    const response = await respond(event, resolve)
    await logRequest({ logger, hostname: appHostname }, event, response, { durationMs: performance.now() - start })
    return response
}

/**
 * The app frames the page an EBook reads in, the page an App Frame opens, the page a video player is
 * held in and the pages an extension's frames open, and only the app: each page's own policy says so
 * too (ADR 0181, ADR 0219, ADR 0236).
 */
function letAppFrameItsOwnPages(pathname: string, response: Response): void {
    if (pathname === EBOOK_FRAME_PATH || pathname === APP_FRAME_PATH || pathname === PLAYER_FRAME_PATH || releaseOfFramePath(pathname) !== null) response.headers.set('X-Frame-Options', 'SAMEORIGIN')
}

async function respond(event: RequestEvent, resolve: Parameters<Handle>[0]['resolve']): Promise<Response> {
    const themePreference = normalizeThemePreference(event.cookies.get(THEME_COOKIE_NAME))
    const systemPrefersDark = event.request.headers.get('sec-ch-prefers-color-scheme') === 'dark'
    const resolvedTheme = resolveTheme(themePreference, systemPrefersDark)

    event.locals.themePreference = themePreference
    event.locals.resolvedTheme = resolvedTheme
    // Chrome settings (sidebar collapsed, …) read server-side so the workspace
    // renders the correct collapsed state without a first-paint flash.
    event.locals.settings = parseSettings(event.cookies.get(SETTINGS_COOKIE_NAME))

    const managedAuthConfig = parseOptionalManagedClientAuthConfig(env)
    let managedSessionAvailable = false
    if (managedAuthConfig) {
        const encryptedSession = event.cookies.get(MANAGED_SESSION_COOKIE)
        if (encryptedSession) {
            try {
                const session = await decryptSessionCookie<unknown>(
                    encryptedSession,
                    managedAuthConfig.sessionSecret,
                    'managed-session',
                )
                managedSessionAvailable = isManagedSession(session) && session.expiresAt > Date.now()
            } catch {
                managedSessionAvailable = false
            }
            if (!managedSessionAvailable) clearManagedCookies(event.cookies, managedAuthConfig)
        }
    }
    event.locals.managedSessionAvailable = managedSessionAvailable

    const ssoRequest = {
        configured: managedAuthConfig !== null,
        method: event.request.method,
        pathname: event.url.pathname,
        acceptsHtml: event.request.headers.get('accept')?.includes('text/html') ?? false,
        sessionAvailable: managedSessionAvailable,
        suppressed: isClientSsoSuppressed(event.cookies),
        attempted: takeClientSsoAttempted(event.cookies),
        checked: isClientSsoChecked(event.cookies),
        arrivedFromAnotherOrigin: ['same-site', 'cross-site'].includes(event.request.headers.get('sec-fetch-site') ?? ''),
    }
    if (shouldAttemptManagedClientSso(ssoRequest)) {
        return managedClientSsoCheckResponse(event.url)
    }
    // Skipped only because a check missed recently: the page asks the account site whether the
    // browser has signed in there since, and checks on a yes. The Client's policy already lets a
    // page reach any https: origin, for self-hosted Sync Servers, so the account site's is allowed.
    event.locals.signedInElsewhereCheck = managedAuthConfig && shouldAskWhetherSignedInElsewhere(ssoRequest)
        ? {
              statusUrl: `${managedAuthConfig.issuer}${SIGNED_IN_STATUS_PATH}`,
              checkUrl: buildManagedClientSsoCheckUrl(event.url),
          }
        : null

    const response = await resolve(event, {
        transformPageChunk: ({ html }) =>
            decorateHtmlWithBuildStamp(
                decorateHtmlWithTheme(html, themePreference, resolvedTheme),
                buildStamp,
            ),
    })

    response.headers.set('Accept-CH', 'Sec-CH-Prefers-Color-Scheme')
    // The CSP itself comes from kit.csp, which is the only thing that can nonce SvelteKit's
    // own inline scripts. Everything static is set here. A Map Block may ask for the device's
    // location (its Current location button), so the Client's pages may ask the browser for it.
    applySecurityHeaders(response, { https: event.url.protocol === 'https:', geolocation: true })
    letAppFrameItsOwnPages(event.url.pathname, response)
    return response
}
