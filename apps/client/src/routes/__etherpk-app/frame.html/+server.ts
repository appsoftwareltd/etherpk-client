import { APP_FRAME_PAGE, appFrameHeaders } from '#lib/document/app/app-frame-policy.js'

import type { RequestHandler } from './$types'

/**
 * The page an App Frame opens (ADR 0219). It answers with a policy of its own, not the app's: sandboxed
 * with no origin, and with no network. The Client hands it one app's document, which it becomes. The
 * service worker keeps a copy with this version's files, so an app runs offline.
 */
export const GET: RequestHandler = () =>
    new Response(APP_FRAME_PAGE, {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ...appFrameHeaders(),
            'Cache-Control': 'no-cache',
        },
    })
