/** The Android app's Digital Asset Links statement, for its passkeys (`#lib/server/asset-links.ts`). */
import * as env from '$app/env/private'
import { assetLinksResponse } from '#lib/server/asset-links.js'
import type { RequestHandler } from './$types'

export const GET: RequestHandler = () => assetLinksResponse(env.ANDROID_APP_CERT_SHA256)
