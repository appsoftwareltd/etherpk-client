import { INSTALLED_APP_ORIGIN } from '@appsoftwareltd/etherpk-shared'
import { describe, expect, it } from 'vitest'

import { withInstalledAppAccess } from './installed-app-cors'

describe('withInstalledAppAccess', () => {
    it('lets the desktop and Android apps read the answer, naming their origin', () => {
        const response = withInstalledAppAccess(new Response('{}'), INSTALLED_APP_ORIGIN)
        expect(response.headers.get('access-control-allow-origin')).toBe(INSTALLED_APP_ORIGIN)
        expect(response.headers.get('vary')).toBe('Origin')
    })

    it('lets no other origin read it', () => {
        for (const origin of ['https://example.com', 'null', 'https://installed.app.etherpk.com.example.com', 'http://installed.app.etherpk.com']) {
            const response = withInstalledAppAccess(new Response('{}'), origin)
            expect(response.headers.get('access-control-allow-origin'), origin).toBeNull()
            expect(response.headers.get('vary'), origin).toBe('Origin')
        }
    })

    it('leaves a request from the Client’s own pages, which sends no origin, as it was', () => {
        const response = withInstalledAppAccess(new Response('{}', { headers: { 'cache-control': 'no-store' } }), null)
        expect(response.headers.get('access-control-allow-origin')).toBeNull()
        expect(response.headers.get('cache-control')).toBe('no-store')
    })

    it('keeps the answer’s status and body', async () => {
        const response = withInstalledAppAccess(Response.json({ message: 'That release is no longer listed.' }, { status: 410 }), INSTALLED_APP_ORIGIN)
        expect(response.status).toBe(410)
        expect(await response.json()).toEqual({ message: 'That release is no longer listed.' })
    })
})
