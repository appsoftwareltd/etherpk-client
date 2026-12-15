/**
 * The frame pages of the extensions a Native App installed from the Extension Directory (ADR 0243).
 *
 * A Built-in Extension's frame page is a file of the Installed Build, with its policy beside it. A
 * directory release is installed while the app runs, so its frame page cannot be in the build. The
 * page writes it with the app's own Frame Runtime and the policy its release's manifest gives, by the
 * same code the Client's server answers a browser with (`frame-policy.ts`), and hands both to the
 * shell (`extensionFrames.put`). The shell keeps them while it runs and answers the frame page's
 * address with them, as it answers a Built-in Extension's page. The page hands each one again as the
 * app starts, so nothing is kept on disk.
 *
 * The shell writes no policy of its own and changes none. It does refuse one that would let a frame
 * have an origin, leave the sandbox, or be framed by another site: the desktop and Android shells and
 * the in-memory one all hold to {@link checkedFramePage}, against `test-vectors/extension-frame-pages.json`.
 */

/** Where the frame pages are on the app's own host, as the Client names them (`frame-policy.ts`). */
export const EXTENSION_FRAME_PREFIX = '__etherpk-extension/'
const PAGE_NAME = 'frame.html'

/** An extension's id or a release's key: the Client's own rule for a part of a frame page's address. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
/** The page is the Frame Runtime and an empty body: a few hundred kilobytes at most. */
const LONGEST_PAGE = 2_000_000
const LONGEST_POLICY = 8_192
/** What a frame may be sandboxed to. Neither token gives a document an origin. */
const SANDBOX_TOKENS = new Set(['allow-scripts', 'allow-forms'])

export interface ExtensionFramePage {
    id: string
    key: string
    /** The HTML of the page. */
    page: string
    /** Its Content-Security-Policy, one line. */
    policy: string
}

/** A frame page as `extensionFrames.put` was sent it, when the shell may keep it, or null. */
export function checkedFramePage(value: unknown): ExtensionFramePage | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const { id, key, page, policy } = value as Record<string, unknown>
    if (!isSegment(id) || !isSegment(key)) return null
    if (typeof page !== 'string' || page.length > LONGEST_PAGE || !/^<!doctype html>/i.test(page)) return null
    if (!isFramePolicy(policy)) return null
    return { id, key, page, policy }
}

/** A release named by `extensionFrames.remove`, or null. */
export function checkedRelease(value: unknown): { id: string; key: string } | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const { id, key } = value as Record<string, unknown>
    return isSegment(id) && isSegment(key) ? { id, key } : null
}

function isSegment(value: unknown): value is string {
    return typeof value === 'string' && SEGMENT.test(value)
}

/**
 * Whether a policy keeps a frame where the Client's own policy puts it: sandboxed with no origin
 * (`sandbox` with only `allow-scripts` and `allow-forms`), framed by the app alone
 * (`frame-ancestors 'self'`), and nothing allowed by default (`default-src 'none'`). One line, so it
 * cannot add a header of its own.
 */
export function isFramePolicy(value: unknown): value is string {
    if (typeof value !== 'string' || value.length === 0 || value.length > LONGEST_POLICY) return false
    // eslint-disable-next-line no-control-regex -- control characters, a line break among them, are what is refused here
    if (/[\u0000-\u001f\u007f]/.test(value)) return false
    const directives = new Map<string, string[]>()
    for (const written of value.split(';')) {
        const [name, ...tokens] = written.trim().split(/\s+/)
        if (!name) continue
        const lower = name.toLowerCase()
        // A directive named twice is read by its first, by a browser: refuse it rather than guess.
        if (directives.has(lower)) return false
        directives.set(lower, tokens)
    }
    const sandbox = directives.get('sandbox')
    if (!sandbox || sandbox.some((token) => !SANDBOX_TOKENS.has(token.toLowerCase()))) return false
    const ancestors = directives.get('frame-ancestors')
    if (!ancestors || ancestors.length !== 1 || ancestors[0] !== "'self'") return false
    const fallback = directives.get('default-src')
    return fallback !== undefined && fallback.length === 1 && fallback[0] === "'none'"
}

/** The release a request's path (`/__etherpk-extension/<id>/<key>/frame.html`, as sent) names, or null. */
export function framePageRelease(path: string): { id: string; key: string } | null {
    let decoded: string
    try {
        decoded = decodeURIComponent(path)
    } catch {
        return null
    }
    const rest = decoded.replace(/^\//, '')
    if (!rest.startsWith(EXTENSION_FRAME_PREFIX)) return null
    const parts = rest.slice(EXTENSION_FRAME_PREFIX.length).split('/')
    if (parts.length !== 3 || parts[2] !== PAGE_NAME) return null
    const [id, key] = parts
    return isSegment(id) && isSegment(key) ? { id, key } : null
}

/** The frame pages a shell keeps while it runs, by release. */
export class ExtensionFramePages {
    private readonly pages = new Map<string, ExtensionFramePage>()

    put(page: ExtensionFramePage): void {
        this.pages.set(`${page.id}/${page.key}`, page)
    }

    remove(release: { id: string; key: string }): void {
        this.pages.delete(`${release.id}/${release.key}`)
    }

    /** The page a request's path is for, or null. GET and HEAD only: a frame page is read, never written. */
    answerFor(request: { method: string; path: string }): ExtensionFramePage | null {
        if (request.method !== 'GET' && request.method !== 'HEAD') return null
        const release = framePageRelease(request.path)
        return release ? (this.pages.get(`${release.id}/${release.key}`) ?? null) : null
    }

    get size(): number {
        return this.pages.size
    }
}
