/**
 * The address and policy of the page an extension's frame opens (ADR 0236).
 *
 * An extension from the Extension Directory is anyone's code, and a Built-in Extension bundles
 * libraries of other people's, so the frame is built for hostile code, as an App Frame is
 * (`document/app/app-frame-policy.ts`):
 *
 * - **No origin.** The page's own response sandboxes it without `allow-same-origin`, so its document
 *   has an opaque origin: no storage, no cookies, no request with the person's session, and no way to
 *   read the page around it. The Client hands code only to a frame that speaks with no origin
 *   (`fromFrame`, frame-protocol.ts). In a Native App the frame's `sandbox` attribute says the same
 *   again ({@link extensionFrameSandboxAttribute}).
 * - **Declared hosts and no others.** `default-src 'none'`, with `connect-src`, `img-src` and
 *   `media-src` naming the hosts the release's manifest declares. The hosts come from the manifest the
 *   Client's server holds for the release an address names, never from the address itself, which a
 *   frame can change.
 * - **Script from the Frame Runtime and from `blob:` addresses.** The runtime is the one inline script,
 *   allowed by its hash. Never by a nonce: a script's `import()` carries the nonce of the script that
 *   imports, so a nonce would let an extension load script from any host. The extension's own code is
 *   handed over by the Client and run from a `blob:` address the runtime makes.
 * - **No way out.** No frames, popups or navigation of the page around it, a form posts nowhere
 *   (`form-action 'none'`), and only the Client may frame the page.
 */
import { isDeclaredHost } from '@appsoftwareltd/etherpk-extension-api'

/** Where the frame pages are, on the Client's own origin: `<prefix><id>/<key>/frame.html`. */
export const EXTENSION_FRAME_PREFIX = '/__etherpk-extension/'

/** The last segment of every frame page's address. */
export const EXTENSION_FRAME_PAGE_NAME = 'frame.html'

/**
 * What a frame is sandboxed to, in the page's response and in a `sandbox` attribute: scripts, and
 * forms. Neither gives the document an origin. A browser does not fire a form's `submit` event in a
 * frame without `allow-forms`, so an extension's own handler for its form, which takes the submit
 * and sends nothing, would never run. A form that does send goes nowhere: the page's policy says
 * `form-action 'none'`.
 */
export const EXTENSION_FRAME_SANDBOX = 'allow-scripts allow-forms'

/** The frame's `allow` attribute: no permission. Location, the clipboard and sign-in are members of the API. */
export const EXTENSION_FRAME_ALLOW = ''

/** A part of a frame page's address: an extension's id, or the key of one of its releases. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * The address of the page a release's frames open. `key` is what the release's files are served
 * under: its version for a Built-in Extension, the key of its hash for one from the Extension
 * Directory (`releaseKey`).
 */
export function extensionFramePath(id: string, key: string): string {
    if (!SEGMENT.test(id) || !SEGMENT.test(key)) throw new Error(`"${id}/${key}" does not name a release of an extension.`)
    return `${EXTENSION_FRAME_PREFIX}${id}/${key}/${EXTENSION_FRAME_PAGE_NAME}`
}

/** The release a frame page's address names, or null for any other address. */
export function releaseOfFramePath(pathname: string): { id: string; key: string } | null {
    if (!pathname.startsWith(EXTENSION_FRAME_PREFIX)) return null
    const parts = pathname.slice(EXTENSION_FRAME_PREFIX.length).split('/')
    if (parts.length !== 3 || parts[2] !== EXTENSION_FRAME_PAGE_NAME) return null
    const [id, key] = parts
    return SEGMENT.test(id) && SEGMENT.test(key) ? { id, key } : null
}

/** The release whose files are served under `base` (`/extensions/<id>/<key>/`), as a frame page's address names it. */
export function extensionFramePathForBase(base: string): string {
    const [id, key] = base.replace(/^\/extensions\//, '').split('/')
    return extensionFramePath(id ?? '', key ?? '')
}

/**
 * The `sandbox` attribute of a frame in the Client, or null where the frame carries none. A browser
 * asks no service worker for the page of a frame whose attribute leaves it no origin, so with the
 * attribute an extension would not start with no network. The shell of a Native App answers for the
 * page whatever the frame carries, so there the attribute stays.
 */
export function extensionFrameSandboxAttribute(place: { nativeApp: boolean }): string | null {
    return place.nativeApp ? EXTENSION_FRAME_SANDBOX : null
}

/**
 * The policy a frame page answers with, for a release whose manifest declares `hosts` and whose
 * runtime script has the SHA-256 `runtimeHash` (base64). A host that is not one a manifest may name
 * is left out, so nothing a manifest holds can add a directive.
 */
export function extensionFramePolicy(options: { hosts: readonly string[]; runtimeHash: string; clientOrigin?: string }): string {
    if (!/^[A-Za-z0-9+/]+=*$/.test(options.runtimeHash)) throw new Error('The Frame Runtime has no hash to be allowed by.')
    const hosts = [...new Set(reachableHosts(options.hosts, options.clientOrigin))]
    const reach = (first: string) => [first, ...hosts].join(' ')
    return [
        // The response sandboxes itself: in a browser the frame has no `sandbox` attribute to do it.
        `sandbox ${EXTENSION_FRAME_SANDBOX}`,
        "default-src 'none'",
        // The runtime by its hash, and the extension's code from the `blob:` addresses the runtime makes.
        `script-src 'sha256-${options.runtimeHash}' blob:`,
        "style-src 'unsafe-inline'",
        `img-src ${reach('data: blob:')}`,
        'font-src data: blob:',
        `media-src ${reach('data: blob:')}`,
        `connect-src ${hosts.length > 0 ? hosts.join(' ') : "'none'"}`,
        "frame-src 'none'",
        // A worker is the extension's own script on another thread, under this same policy.
        'worker-src blob:',
        "base-uri 'none'",
        "form-action 'none'",
        // Only the Client can frame it, so only the Client can hand it code.
        "frame-ancestors 'self'",
    ].join('; ')
}

/**
 * Whether a declared host names the Client's own origin, itself or under a wildcard. An extension
 * reaches the Client only through the Extension API, so such a host is left out of what its frames
 * may reach and of the links it may open.
 */
export function coversOrigin(host: string, origin: string): boolean {
    let client: URL
    try {
        client = new URL(origin)
    } catch {
        return false
    }
    const match = /^https:\/\/(\*\.)?([^/:]+)(?::(\d+))?$/.exec(host)
    if (!match) return false
    const [, wildcard, name, port] = match
    if ((port ?? '') !== client.port || client.protocol !== 'https:') return false
    return wildcard ? client.hostname.endsWith(`.${name}`) : client.hostname === name
}

/** The declared hosts an extension's frames may reach: well formed, and not the Client's own origin. */
export function reachableHosts(hosts: readonly string[], clientOrigin: string | undefined): string[] {
    return hosts.filter((host) => isDeclaredHost(host) && !(clientOrigin && coversOrigin(host, clientOrigin)))
}

/** The headers a frame page answers with, besides its type. */
export function extensionFrameHeaders(options: { hosts: readonly string[]; runtimeHash: string; clientOrigin?: string }): Record<string, string> {
    return {
        'Content-Security-Policy': extensionFramePolicy(options),
        // A name looked up is a name told to whoever runs its name server.
        'X-DNS-Prefetch-Control': 'off',
        'Referrer-Policy': 'no-referrer',
    }
}

/** The frame page: the Frame Runtime as its one script, and an empty body for a surface to draw on. */
export function extensionFramePage(runtimeScript: string): string {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Extension</title><script>${runtimeScript}</script></head><body></body></html>`
}
