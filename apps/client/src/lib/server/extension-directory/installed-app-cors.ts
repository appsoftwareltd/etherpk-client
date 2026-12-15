/**
 * The Release Store's answers for the desktop and Android apps (ADR 0243). An installed app has no
 * server of its own, so it reads the Extension Directory's list and its releases' files from the
 * Release Store of the deployment it belongs to, from its own origin (ADR 0211).
 *
 * Only that origin is let read: no web page has it, since its address is answered inside the app.
 * Every other origin is refused as before, so a site cannot read what this server serves. Nothing here
 * takes a cookie or a credential: the list and the files are the same for everyone.
 */
import { INSTALLED_APP_ORIGIN } from '@appsoftwareltd/etherpk-shared'

/** The response, readable from the installed apps' origin when `origin` is theirs, and by no other. */
export function withInstalledAppAccess(response: Response, origin: string | null): Response {
    // Every answer can differ by the origin asking, so a cache keeps one for each.
    response.headers.append('Vary', 'Origin')
    if (origin === INSTALLED_APP_ORIGIN) response.headers.set('Access-Control-Allow-Origin', origin)
    return response
}
