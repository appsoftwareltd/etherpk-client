/**
 * Content-Security-Policy directives for the three apps, built at config load time.
 *
 * CSP belongs in `kit.csp` rather than at the ingress: SvelteKit emits inline scripts of its
 * own and only it can nonce or hash them. It matters most on the Client,
 * where the keys that decrypt every graph are held in this origin's storage and memory, and
 * untrusted document content is rendered through Mermaid and KaTeX. Without a CSP, one renderer escape
 * or one compromised dependency is a total disclosure of the account's encrypted data.
 *
 * `app.html` carries a hand-written inline script (the pre-paint theme bootstrap) which
 * SvelteKit does not know about and therefore does not hash. Rather than pasting a hash that
 * silently rots the next time somebody edits that script, {@link inlineScriptHashes} reads
 * the template and derives them. A nonce and a hash may both appear in `script-src`; a script
 * matching either is allowed.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

/** Inline `<script>` blocks, ignoring those with a `src` (which `script-src 'self'` covers). */
const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g

/** The programs on the person's own device a page may reach. */
function loopbackSources(options: Pick<CspOptions, 'allowLoopbackHttp' | 'allowGitBridge'>): string[] {
    return [
        // No `http://[::1]:*`: CSP's host grammar has no IPv6 literal, so browsers drop it as invalid.
        ...(options.allowLoopbackHttp ? ['http://localhost:*', 'http://127.0.0.1:*'] : []),
        // An `http:` source does not cover a WebSocket, and the Client opens one to this address alone.
        ...(options.allowGitBridge ? ['ws://127.0.0.1:*'] : []),
    ]
}

/**
 * sha256 source expressions for every inline script in an `app.html`. Hashing the exact
 * bytes between the tags is what the CSP specification requires, so this must not normalise
 * whitespace.
 */
export function inlineScriptHashes(appHtmlPath: string): string[] {
    const template = readFileSync(appHtmlPath, 'utf8')
    return [...template.matchAll(INLINE_SCRIPT)].map(
        (match) => `sha256-${createHash('sha256').update(match[1]).digest('base64')}`,
    )
}

export interface CspOptions {
    /** Path to the app's `src/app.html`. */
    appHtmlPath: string
    /**
     * The Client talks to whichever Sync Server the user configured, which may be any
     * self-hosted origin, so it cannot pin `connect-src`. The Server and Corporate apps only
     * talk to themselves.
     */
    allowArbitrarySyncOrigins?: boolean
    /**
     * The Client's Agent Chat talks to a model server the person runs on their own machine, such
     * as Ollama or LM Studio, which listens on plain HTTP on a loopback address (ADR 0147). Only
     * `localhost` and `127.0.0.1` are added, any port, never the whole `http:` scheme, so the
     * page can still reach no other plain-HTTP host. Browsers treat loopback as a secure origin, so
     * an HTTPS page may fetch from it. Only the Client sets this.
     */
    allowLoopbackHttp?: boolean
    /**
     * The Client opens a WebSocket to the Git Bridge, a program the person starts on their own
     * device, which listens on a loopback address (ADR 0202). Only `127.0.0.1` is added, any port,
     * never the whole `ws:` scheme. Only the Client sets this.
     */
    allowGitBridge?: boolean
    /**
     * The Client renders documents that may embed images from anywhere on the web
     * (`![alt](https://…)`), which the base policy blocks. Only the Client sets this: the
     * Server and Corporate apps render no user documents. Loading a remote image tells its
     * host the reader's address and the time of reading, which is the ordinary trade every
     * markdown editor makes; the graph's own assets never leave the sync bucket and are
     * unaffected (`blob:`).
     */
    allowRemoteImages?: boolean
    /**
     * The other sites the app may frame besides its own origin, for the Client the video players'
     * (`PLAYER_FRAME_HOSTS`, frame-hosts.ts), shown in frames it builds itself (ADR 0137). Only the
     * Client sets it. https origins only, so never `blob:` (ADR 0055) or a whole scheme. Passed in
     * rather than imported, because the config loader runs this file directly in Node.
     */
    frameHosts?: readonly string[]
    /**
     * Development needs `ws:` for Vite's HMR socket and plain `http:` for a Sync Server on
     * localhost. Neither belongs in a production policy.
     */
    dev?: boolean
    /**
     * The deployment itself is served over plain HTTP on loopback names (docker/staging), so
     * its Sync Server is reached over `http:` / `ws:` and `http:` images are not mixed content.
     * Decided at build time because these directives are baked into the image; a production
     * image never sets it. Development implies it.
     */
    plaintext?: boolean
    /**
     * Enforce Trusted Types, allowing only these policy names (ADR 0130): HTML and script URLs then
     * reach the page's sinks only through a named policy. The Client sets it, since it holds the
     * keys and renders untrusted documents; the Sync Server and Corporate do not.
     */
    trustedTypesPolicies?: readonly string[]
    /** Where the browser reports violations of the policy, as a path on the app's own origin. */
    reportUri?: string
}

export function cspDirectives(options: CspOptions): Record<string, string[]> {
    // blob: lets the app READ its own object URLs. Asset bytes already reach <img> and <video>
    // as blob: URLs (img-src / media-src below), and this is the same bytes through a different
    // API - pdf.js fetches the PDF it is given rather than being handed a buffer. A blob: URL is
    // same-origin, is minted by this app, and addresses nothing outside it, so allowing it here
    // exfiltrates nothing; refusing it only decided that an asset could be displayed but not
    // parsed. It is NOT a relaxation of the framing rule in ADR 0055 - frame-src and object-src
    // are untouched, and nothing is framed.
    const connectSrc = ["'self'", 'blob:']
    if (options.allowArbitrarySyncOrigins) connectSrc.push('https:', 'wss:')
    connectSrc.push(...loopbackSources(options))
    if (options.dev || options.plaintext) connectSrc.push('ws:', 'http:')

    // blob: is how decrypted assets are handed to <img>; data: covers inline SVG icons. The
    // Client adds any HTTPS origin for images embedded from the web; plain http: images only
    // where the app itself is served over http (development), since a browser blocks them as
    // mixed content on an https page regardless of this policy.
    const imgSrc = ["'self'", 'data:', 'blob:']
    if (options.allowRemoteImages) {
        imgSrc.push('https:')
        if (options.dev || options.plaintext) imgSrc.push('http:')
    }

    const directives: Record<string, string[]> = {
        'default-src': ["'self'"],
        // The inline hashes cover app.html's theme bootstrap; SvelteKit nonces its own.
        // 'wasm-unsafe-eval' is required by the SQLite build the document index runs on:
        // WebAssembly compilation is governed by script-src, and without it the index worker
        // never starts. It permits WASM compilation only, not eval() or new Function(), so it
        // is a far narrower grant than 'unsafe-eval'.
        'script-src': [
            "'self'",
            "'wasm-unsafe-eval'",
            ...inlineScriptHashes(options.appHtmlPath),
        ],
        // 'unsafe-inline' for styles is deliberate and much weaker than the script equivalent:
        // Mermaid and KaTeX inject stylesheets at runtime, Svelte emits inline style
        // attributes, and app.html's own body wrapper carries one. Script injection is what
        // this policy exists to stop.
        'style-src': ["'self'", "'unsafe-inline'"],
        // Inter is bundled with each app (@fontsource-variable/inter), so no page asks Google
        // Fonts or any other host for a font. data: covers inline fonts.
        'font-src': ["'self'", 'data:'],
        'img-src': imgSrc,
        'media-src': ["'self'", 'blob:'],
        'connect-src': connectSrc,
        // The import converter and the document index both run in bundled module workers.
        'worker-src': ["'self'", 'blob:'],
        'manifest-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'frame-ancestors': ["'none'"],
        // No form-action, deliberately.
        //
        // Chrome enforces it across a form submission's whole redirect chain, and managed sign
        // out is a same-origin form POST whose response redirects to Corporate's first-party
        // sign-out route on another origin. 'self' therefore breaks global sign out in all three apps,
        // which the three-origin e2e suite demonstrated.
        //
        // It cannot be expressed correctly either: the federation partner's origin is runtime
        // configuration read from the environment, and these directives are built once when the
        // image is. Listing it would mean baking one deployment's Corporate origin into an image
        // meant to be self-hosted anywhere. 'self' https: would allow every HTTPS origin, which
        // buys almost nothing over omitting it.
        //
        // What form-action guards against is an injected form exfiltrating to an attacker
        // origin, and script-src above is what stops the injection in the first place.
    }
    // Without frame-src, frames fall back to default-src 'self': the app's own origin, which the
    // Theme editor's preview is framed from (its service worker's route), and never `blob:`
    // (ADR 0055). A frame-src replaces that fallback, so it keeps 'self' and adds the hosts.
    if (options.frameHosts && options.frameHosts.length > 0) {
        const refused = options.frameHosts.filter((host) => !/^https:\/\/[a-z0-9.-]+$/.test(host))
        if (refused.length > 0) throw new Error(`frame-src takes only https origins, not ${refused.join(', ')} (ADR 0055).`)
        directives['frame-src'] = ["'self'", ...options.frameHosts]
    }
    if (options.trustedTypesPolicies) {
        // SvelteKit quotes `script` itself. 'allow-duplicates' lets a policy be created again
        // under its name: Vite re-evaluates a module in development, and a bundle that carries its
        // own Svelte creates `svelte-trusted-html` a second time.
        directives['require-trusted-types-for'] = ['script']
        directives['trusted-types'] = [...options.trustedTypesPolicies, "'allow-duplicates'"]
    }
    if (options.reportUri) directives['report-uri'] = [options.reportUri]
    return directives
}
