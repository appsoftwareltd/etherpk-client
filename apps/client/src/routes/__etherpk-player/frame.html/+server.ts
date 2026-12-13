import { createHash } from 'node:crypto'

import { playerFramePage, playerFramePolicy, playerFrameScript } from '#lib/extensions/player-frame.js'

import type { RequestHandler } from './$types'

/**
 * The page a video player is framed in (ADR 0137, ADR 0236). It answers with a policy of its own,
 * the only one in the Client that names the players' hosts in `frame-src`, and its one script puts
 * the player in the page for one video's address. The Client's own policy frames no other site.
 */
const script = playerFrameScript()
const policy = playerFramePolicy(createHash('sha256').update(script).digest('base64'))
const page = playerFramePage(script)

export const GET: RequestHandler = () =>
    new Response(page, {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': policy,
            'Referrer-Policy': 'strict-origin-when-cross-origin',
            'Cache-Control': 'no-cache',
        },
    })
