/**
 * The links a fence of an extension in frames takes when one is pasted on a line of its own (ADR
 * 0236), as a video's link becomes a video.
 *
 * An extension in the page answers each paste with a function (`fromPaste`). A paste is decided at
 * once, before the browser's own paste applies, and a frame cannot be asked and answer in that
 * time. So a fence in frames declares the addresses it takes, and the Client decides here. The
 * extension is never told of a paste: it sees the link only once it is the body of its own fence.
 */

/** The most addresses one fence may declare, and the longest each may be. */
export const PASTED_LINKS_MAX = 60
const DECLARED_LENGTH_MAX = 200
/** The longest pasted text that is read as a link. */
const PASTED_LENGTH_MAX = 2000

const refused = (why: string) => new Error(`A fence's fromPaste names links as https addresses, such as "https://video.example.com/watch": ${why}.`)

/** In a declared address, a path segment that is a number, as a video's is on some sites. */
const DIGITS = '{digits}'

/** `probe` read as a plain https address with no query or fragment. Throws, naming `raw`, when it is not one. */
function plainAddress(probe: string, raw: string): URL {
    let url: URL
    try {
        url = new URL(probe)
    } catch {
        throw refused(`"${raw}" is not an address`)
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') throw refused(`"${raw}" is not a plain https address`)
    if (url.search !== '' || url.hash !== '') throw refused(`"${raw}" carries a query or a fragment`)
    return url
}

/** One declared address, as an origin and the start of a path. Throws when it is not one. */
function declaredLink(raw: unknown): string {
    if (typeof raw !== 'string') throw refused('an entry is not text')
    if (raw.length > DECLARED_LENGTH_MAX) throw refused(`"${raw.slice(0, 40)}…" is longer than ${DECLARED_LENGTH_MAX} characters`)
    // Read with a digit where a number goes, so the rest is checked as the address it is.
    const url = plainAddress(raw.replaceAll(DIGITS, '7'), raw)
    const slash = raw.indexOf('/', 'https://'.length)
    const path = slash === -1 ? '/' : raw.slice(slash)
    if (raw.slice(0, slash === -1 ? raw.length : slash).includes('{')) throw refused(`"${raw}" has {digits} in the name of the site, and only a path may hold {digits}`)
    // Written as the browser reads it: no "..", nothing to encode, and no brace but a number's.
    if (path.replaceAll(DIGITS, '7') !== url.pathname) throw refused(`the path of "${raw}" is not written plainly`)
    return `${url.origin}${path}`
}

/** What a fence's `fromPaste.links` declares, checked. Throws, saying why, when it is not a list of https addresses. */
export function declaredLinks(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length === 0) throw refused('it must be a list with at least one address')
    if (raw.length > PASTED_LINKS_MAX) throw refused(`it names more than ${PASTED_LINKS_MAX}`)
    return raw.map(declaredLink)
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether an address starts as `declared` does. A number's place takes digits and no more of the
 * segment, so "https://clip.example/{digits}" takes "/9" and "/9/more" and leaves "/9lives". Built
 * from literal text and digits alone, so it is read in one pass whatever was pasted.
 */
function startsAs(declared: string): (href: string) => boolean {
    if (!declared.includes(DIGITS)) return (href) => href.startsWith(declared)
    const pattern = new RegExp(`^${declared.split(DIGITS).map(escaped).join('[0-9]+')}${declared.endsWith(DIGITS) ? '(?=[/?#]|$)' : ''}`)
    return (href) => pattern.test(href)
}

/**
 * The pasted text when it is one https link under a declared address, without the space around it,
 * or null: other words beside the link, two links, another site, a name and password.
 */
export function pastedLink(text: string, links: readonly string[]): string | null {
    const link = text.trim()
    if (link === '' || link.length > PASTED_LENGTH_MAX || /\s/.test(link)) return null
    let url: URL
    try {
        url = new URL(link)
    } catch {
        return null
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
    return links.some((declared) => startsAs(declared)(url.href)) ? link : null
}
