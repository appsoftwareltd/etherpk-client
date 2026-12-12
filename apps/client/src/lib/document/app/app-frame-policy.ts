/**
 * The address and policies of an App Frame (ADR 0219): the one place code from a graph runs.
 *
 * An App Block is anyone's script. A member of a shared graph, an import or an agent can write one, so
 * the frame is built for a hostile app:
 *
 * - **No origin.** The page's own response sandboxes it without `allow-same-origin`, so its document
 *   has an opaque origin: no storage, no cookies, and no way to read the page around it. The Client
 *   hands a document only to a frame that speaks with no origin (`fromAppFrame`, app-frame-protocol.ts).
 *   In a Native App and on a published page the frame's `sandbox` attribute says the same again
 *   ({@link appFrameSandboxAttribute}).
 * - **No network.** `default-src 'none'` and `connect-src 'none'`. Script runs from the block itself
 *   (`'unsafe-inline'`) and from `blob:` addresses the frame makes of the app's kept imports, and from
 *   nowhere else.
 * - **No side doors.** A policy does not govern everything that reaches the network. WebRTC is one such
 *   door, so the script that starts every app's document takes its constructors away before the app's
 *   own script runs (app-document.ts), and a frame inside an app has an origin of its own, so it
 *   cannot hand them back. DNS prefetching is another, and the page and the document turn it off.
 * - **No way out.** No popups, forms, downloads, dialogs or navigation of the page around it. In the
 *   Client the app cannot navigate its own frame away either: the Client's `frame-src` decides where a
 *   frame may go, and it names the Client's own origin and two video players. Every page of the
 *   Client but this one and the page an EBook reads in refuses to be framed (`frame-ancestors 'none'`).
 *
 * A published page has no response headers of its own, so there the same directives go in a `meta` tag
 * inside the app's document and the `sandbox` attribute does the rest.
 */

/** The page an App Frame opens, on the Client's own origin. It takes one document from the Client and becomes it. */
export const APP_FRAME_PATH = '/__etherpk-app/frame.html'

/** What an App Frame is sandboxed to, in the page's response and in a `sandbox` attribute. Scripts, and nothing else. */
export const APP_FRAME_SANDBOX = 'allow-scripts'

/**
 * The `sandbox` attribute of the frame in the Client, or null where the frame carries none.
 *
 * A browser asks no service worker for the page of a frame whose attribute leaves it no origin, so
 * with the attribute an app would not start with no network. In a browser the frame carries none:
 * the page's response sandboxes it ({@link appFramePolicy}), and the worker answers for the page. The
 * shell of a Native App answers for the page whatever the frame carries, so there the attribute stays.
 */
export function appFrameSandboxAttribute(place: { nativeApp: boolean }): string | null {
    return place.nativeApp ? APP_FRAME_SANDBOX : null
}

/** The frame's `allow` attribute: no camera, microphone, location or any other permission. */
export const APP_FRAME_ALLOW = ''

/** What holds in the Client and on a site alike. */
const APP_DIRECTIVES = [
    "default-src 'none'",
    "script-src 'unsafe-inline' blob:",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    // A worker is the app's own script on another thread, under this same policy.
    'worker-src blob:',
    "base-uri 'none'",
    "form-action 'none'",
]

/** The policy of the page at {@link APP_FRAME_PATH}, in its response. */
export function appFramePolicy(): string {
    return [
        // The response sandboxes itself: in a browser the frame has no `sandbox` attribute to do it.
        `sandbox ${APP_FRAME_SANDBOX}`,
        ...APP_DIRECTIVES,
        // Only the Client can frame it, so only the Client can hand it an app.
        "frame-ancestors 'self'",
    ].join('; ')
}

/**
 * The policy written into an app's own document as a `meta` tag. A `meta` tag cannot carry `sandbox`
 * or `frame-ancestors`, which a browser reads from a response alone.
 */
export function appDocumentPolicy(): string {
    return APP_DIRECTIVES.join('; ')
}

/** The headers the page at {@link APP_FRAME_PATH} answers with, besides its type. */
export function appFrameHeaders(): Record<string, string> {
    return {
        'Content-Security-Policy': appFramePolicy(),
        // A name looked up is a name told to whoever runs its name server.
        'X-DNS-Prefetch-Control': 'off',
        'Referrer-Policy': 'no-referrer',
    }
}

/**
 * The page at {@link APP_FRAME_PATH}. It tells the Client it is ready, and writes the one document the
 * Client answers with over itself. `document.open` drops this listener, so a second document is never taken.
 */
export const APP_FRAME_PAGE = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>App</title><script>',
    "addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d||d.etherpkApp!==1||d.type!=='document'||typeof d.html!=='string')return;document.open();document.write(d.html);document.close()});",
    "parent.postMessage({etherpkApp:1,type:'ready'},'*')",
    '</script></head><body></body></html>',
].join('')
