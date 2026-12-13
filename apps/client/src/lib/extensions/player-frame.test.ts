import { describe, expect, it } from 'vitest'

import { PLAYER_ADDRESS_RULES, playerAddress } from '@appsoftwareltd/etherpk-shared/frame-hosts'

import { PLAYER_FRAME_PATH, playerFrameAddress, playerFramePage, playerFramePolicy, playerFrameScript } from './player-frame'

/** Addresses a player may have, and addresses it may not, for the Client's rule and the page's own script alike. */
const ALLOWED = [
    'https://www.youtube-nocookie.com/embed/abcdefghijk',
    'https://www.youtube-nocookie.com/embed/abcdefghijk?start=90',
    'https://www.youtube-nocookie.com/embed/abc-DEF_123?start=90&autoplay=1',
    'https://player.vimeo.com/video/123456',
    'https://player.vimeo.com/video/123456?h=abc123&dnt=1&autoplay=1',
    // Where a Vimeo video starts is written in the fragment.
    'https://player.vimeo.com/video/123456?dnt=1&autoplay=1#t=90s',
    'https://player.vimeo.com/video/123456#t=1h2m3s',
]
const REFUSED = [
    'https://www.youtube.com/embed/abcdefghijk',
    'http://player.vimeo.com/video/1',
    'https://player.vimeo.com.example.com/video/1',
    'https://user:secret@player.vimeo.com/video/1',
    'blob:https://app.example.com/1',
    '/graph/sync/graph/d/Garden',
    'javascript:alert(1)',
    'not a link',
    // Words of a graph in the address: the path, a parameter, a parameter said twice, the fragment.
    'https://www.youtube-nocookie.com/embed/abcdefghijk/water-the-beans',
    'https://www.youtube-nocookie.com/collect?words=water-the-beans',
    'https://www.youtube-nocookie.com/embed/abcdefghijk?words=water-the-beans',
    'https://www.youtube-nocookie.com/embed/abcdefghijk?start=water',
    'https://www.youtube-nocookie.com/embed/abcdefghijk?start=1&start=2',
    'https://www.youtube-nocookie.com/embed/abcdefghijk#water-the-beans',
    'https://www.youtube-nocookie.com/embed/abcdefghijk#t=90s',
    'https://player.vimeo.com/video/123456#water-the-beans',
    'https://player.vimeo.com/video/123456#t=90s&note=water',
    'https://player.vimeo.com/video/123456?h=abc&note=water-the-beans',
    'https://player.vimeo.com/video/water',
    'https://www.youtube-nocookie.com/embed/abcdefghijk?constructor=1',
]

describe('a player’s address', () => {
    it.each(ALLOWED)('is one video’s: %s', (src) => {
        expect(playerAddress(src)).toBe(src)
    })
    it.each(REFUSED)('is nothing else: %s', (src) => {
        expect(playerAddress(src)).toBeNull()
    })
})

describe('the page a player is framed in', () => {
    /** The page's own check, run as the page runs it: its script, with a window and an address of its own. */
    function pageAddressCheck(): (src: string) => string | null {
        const window: { __playerAddress?: (src: string) => string | null } = {}
        // The script reads the fragment last, and stops there when it holds nothing to play.
        new Function('window', 'location', 'document', playerFrameScript())(window, { hash: '' }, {})
        return window.__playerAddress!
    }

    it('takes the addresses the Client’s rule takes, and no other', () => {
        const check = pageAddressCheck()
        for (const src of ALLOWED) expect(check(src), src).toBe(src)
        for (const src of REFUSED) expect(check(src), src).toBeNull()
    })

    it('puts the player in the page for a video’s address, with what a player needs and no way to the page around it', () => {
        const made: { attributes: Record<string, string>; title?: string; src?: string }[] = []
        const document = {
            createElement: () => {
                const frame = { attributes: {} as Record<string, string>, setAttribute: (name: string, value: string) => void (frame.attributes[name] = value) }
                return frame
            },
            body: { appendChild: (frame: (typeof made)[number]) => void made.push(frame) },
        }
        const hash = playerFrameAddress({ src: 'https://www.youtube-nocookie.com/embed/abcdefghijk?start=90', title: 'Garden tour' }).slice(PLAYER_FRAME_PATH.length)
        new Function('window', 'location', 'document', playerFrameScript())({}, { hash }, document)
        expect(made).toHaveLength(1)
        expect(made[0].src).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk?start=90')
        expect(made[0].title).toBe('Garden tour')
        expect(made[0].attributes.referrerpolicy).toBe('strict-origin-when-cross-origin')
        expect(made[0].attributes.sandbox.split(' ')).toEqual(expect.arrayContaining(['allow-scripts', 'allow-same-origin']))
        expect(made[0].attributes.sandbox).not.toContain('allow-top-navigation')
    })

    it.each(['', '#', '#not-json', `#${encodeURIComponent(JSON.stringify({ src: 'https://example.com/', title: 'x' }))}`, `#${encodeURIComponent(JSON.stringify({ src: 'https://www.youtube-nocookie.com/embed/abcdefghijk?words=beans', title: 'x' }))}`, `#${encodeURIComponent(JSON.stringify({ src: 5 }))}`])(
        'stays empty for the fragment %j',
        (hash) => {
            let appended = 0
            new Function('window', 'location', 'document', playerFrameScript())({}, { hash }, { createElement: () => ({ setAttribute() {} }), body: { appendChild: () => void appended++ } })
            expect(appended).toBe(0)
        },
    )

    it('answers with a policy that frames the players and nothing else, runs its one script by hash, and lets only the Client frame it', () => {
        const policy = new Map(playerFramePolicy('q1w2e3==').split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]))
        expect(policy.get('default-src')).toEqual(["'none'"])
        expect(policy.get('script-src')).toEqual(["'sha256-q1w2e3=='"])
        expect(policy.get('frame-src')).toEqual(PLAYER_ADDRESS_RULES.map((rule) => rule.origin))
        expect(policy.get('frame-ancestors')).toEqual(["'self'"])
        expect(policy.has('connect-src')).toBe(false)
        expect(() => playerFramePolicy("x' 'unsafe-inline")).toThrow('no hash')
    })

    it('holds its script once, and no closing tag inside it', () => {
        const script = playerFrameScript()
        expect(script).not.toMatch(/<\/script/i)
        expect(playerFramePage(script).match(/<script>/g)).toHaveLength(1)
    })

    it('writes what to play in the fragment, which no server is sent', () => {
        const address = playerFrameAddress({ src: 'https://player.vimeo.com/video/123456?h=abc', title: 'Kitchen & shed' })
        expect(address.startsWith(`${PLAYER_FRAME_PATH}#`)).toBe(true)
        expect(JSON.parse(decodeURIComponent(address.slice(address.indexOf('#') + 1)))).toEqual({ src: 'https://player.vimeo.com/video/123456?h=abc', title: 'Kitchen & shed' })
    })
})
