/**
 * The hosts whose video players a document may show through an extension (ADR 0137, ADR 0236). The
 * Client frames none of them itself: its player page (`apps/client/src/lib/extensions/player-frame.ts`)
 * frames one, and its policy names these hosts alone. The frame builder
 * (`apps/client/src/lib/extensions/frames.ts`) reads the same list, so the two can never disagree.
 * These are cross-origin pages that inherit nothing from the app.
 */
export const PLAYER_FRAME_HOSTS: readonly string[] = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com']

/**
 * What a player's address may be, for each host: the path of one video and the few parameters a
 * player takes. A frame can be sent to any address its page's policy allows, with whatever the
 * sender chose written in it, so the page that frames a player takes nothing but a video's own
 * address. `path`, each parameter's value and `fragment` are regular expressions, as text. A
 * player with no `fragment` takes an address with none.
 */
export interface PlayerAddressRule {
    origin: string
    path: string
    params: Record<string, string>
    /** What may follow `#`, where the player reads something there, as Vimeo reads where to start. */
    fragment?: string
}

export const PLAYER_ADDRESS_RULES: readonly PlayerAddressRule[] = [
    { origin: 'https://www.youtube-nocookie.com', path: '^/embed/[A-Za-z0-9_-]{6,20}$', params: { start: '^[0-9]{1,6}$', autoplay: '^1$' } },
    { origin: 'https://player.vimeo.com', path: '^/video/[0-9]{1,20}$', params: { h: '^[A-Za-z0-9]{1,40}$', dnt: '^1$', autoplay: '^1$' }, fragment: '^t=[0-9hms]{1,12}$' },
]

/**
 * A player's address, normalised, or null for anything else: another host, another scheme, a name
 * and password, a path that is not one video's, a parameter the player's rule does not name or a
 * value it does not allow, or a fragment the rule does not allow.
 */
export function playerAddress(src: string, rules: readonly PlayerAddressRule[] = PLAYER_ADDRESS_RULES): string | null {
    let url: URL
    try {
        url = new URL(src)
    } catch {
        return null
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
    const rule = rules.find((candidate) => candidate.origin === url.origin)
    if (!rule || !new RegExp(rule.path).test(url.pathname) || !paramsAllowed(url.searchParams, rule) || !fragmentAllowed(url.hash, rule)) return null
    return url.href
}

/** Whether an address's fragment (`#…`, or nothing) is one the rule allows. */
function fragmentAllowed(hash: string, rule: PlayerAddressRule): boolean {
    if (hash === '') return true
    return rule.fragment !== undefined && new RegExp(rule.fragment).test(hash.slice(1))
}

/** Whether every parameter is one the rule names, given once, with a value the rule allows. */
function paramsAllowed(params: URLSearchParams, rule: PlayerAddressRule): boolean {
    const seen = new Set<string>()
    for (const [name, value] of params) {
        if (seen.has(name) || !Object.hasOwn(rule.params, name) || !new RegExp(rule.params[name]).test(value)) return false
        seen.add(name)
    }
    return true
}
