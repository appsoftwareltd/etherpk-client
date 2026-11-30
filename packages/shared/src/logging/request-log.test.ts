import { describe, expect, it, vi } from 'vitest'
import type { RequestEvent } from '@sveltejs/kit'
import { createHandleError, logRequest, requestLogLevel } from './request-log'

function appLogger() {
    return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function requestEvent(url: string, init: { method?: string; address?: string | Error } = {}): RequestEvent {
    return {
        request: new Request(url, { method: init.method ?? 'GET', headers: { 'user-agent': 'test-agent' } }),
        url: new URL(url),
        getClientAddress: () => {
            if (init.address instanceof Error) throw init.address
            return init.address ?? '203.0.113.9'
        },
        locals: {},
    } as unknown as RequestEvent
}

describe('requestLogLevel', () => {
    it('keeps a failure at error and a rate-limit refusal at warn', () => {
        expect(requestLogLevel('GET', '/api/x', 500)).toBe('error')
        expect(requestLogLevel('GET', '/api/x', 503)).toBe('error')
        expect(requestLogLevel('POST', '/api/auth/sign-in/email', 429)).toBe('warn')
    })

    it('writes ordinary refusals at info, where they are visible but raise no alert', () => {
        // A 404 from a bot, a 401 from a signed-out tab: routine, not something an operator acts on.
        expect(requestLogLevel('GET', '/favicon.ico', 404)).toBe('info')
        expect(requestLogLevel('GET', '/api/v1/sync/me', 401)).toBe('info')
        expect(requestLogLevel('POST', '/api/v1/sync/invites', 403)).toBe('info')
    })

    it('drops the health probe to debug, since it runs every few seconds', () => {
        expect(requestLogLevel('GET', '/health', 200)).toBe('debug')
        expect(requestLogLevel('GET', '/health', 503)).toBe('error')
        expect(requestLogLevel('GET', '/account', 200)).toBe('info')
    })

    it('drops a passing Kubernetes probe to debug whatever path it checks', () => {
        // The Client's probe checks `/`, which is also every real visitor's first request, so
        // the path alone cannot tell the two apart; the kubelet's user agent can.
        expect(requestLogLevel('GET', '/', 200, 'kube-probe/1.34')).toBe('debug')
        expect(requestLogLevel('GET', '/', 500, 'kube-probe/1.34')).toBe('error')
        expect(requestLogLevel('GET', '/', 200, 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('info')
        expect(requestLogLevel('GET', '/', 200)).toBe('info')
    })
})

describe('logRequest', () => {
    it('writes one structured line with the path and query redacted', async () => {
        const logger = appLogger()
        const event = requestEvent('https://sync.test/api/auth/reset-password/Xk2pQ9?callbackURL=/reset&token=abc')
        await logRequest({ logger, hostname: 'pod-1' }, event, new Response(null, { status: 302, headers: { location: '/reset-password?token=abc' } }), {
            durationMs: 12.4,
            userId: 'user-1',
        })

        expect(logger.info).toHaveBeenCalledWith('HTTP request', expect.objectContaining({
            method: 'GET',
            path: '/api/auth/reset-password/[redacted]',
            query: '?callbackURL=/reset&token=[redacted]',
            location: '/reset-password?token=[redacted]',
            status: 302,
            duration_ms: 12,
            ip: '203.0.113.9',
            userAgent: 'test-agent',
            userId: 'user-1',
            hostname: 'pod-1',
        }))
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('Xk2pQ9')
    })

    it('keeps a shared note out of the line for the share page', async () => {
        const logger = appLogger()
        const event = requestEvent('https://app.test/share?title=Garden&text=water%20the%20beans&url=https%3A%2F%2Fexample.test%2Fbeans')
        await logRequest({ logger, hostname: 'pod-1' }, event, new Response(null, { status: 200 }), { durationMs: 3 })

        expect(logger.info).toHaveBeenCalledWith('HTTP request', expect.objectContaining({
            path: '/share',
            query: '?[redacted]',
        }))
        const written = JSON.stringify(logger.info.mock.calls)
        expect(written).not.toContain('Garden')
        expect(written).not.toContain('beans')
    })

    it('captures an API error body for diagnosis, but never a better-auth one', async () => {
        const logger = appLogger()
        await logRequest(
            { logger, hostname: 'pod-1' },
            requestEvent('https://sync.test/api/v1/sync/graphs', { method: 'POST' }),
            Response.json({ error: { message: 'graphId required' } }, { status: 400 }),
            { durationMs: 1 },
        )
        await logRequest(
            { logger, hostname: 'pod-1' },
            requestEvent('https://sync.test/api/auth/sign-in/email', { method: 'POST' }),
            Response.json({ message: 'Invalid email or password' }, { status: 401 }),
            { durationMs: 1 },
        )

        expect(logger.info.mock.calls[0][1]).toMatchObject({
            responseBody: { error: { message: 'graphId required' } },
        })
        expect(logger.info.mock.calls[1][1]).not.toHaveProperty('responseBody')
    })

    it("puts the reason an Extension Directory release was refused on the request line's errorDetail", async () => {
        const logger = appLogger()
        const message = '@sample/garden-planner 0.2.1 is not on the package registry.'
        await logRequest(
            { logger, hostname: 'pod-1' },
            requestEvent('https://app.test/extensions/garden-planner/0f1e2d3c4b5a69788796a5b4c3d2e1f0/package.json'),
            Response.json({ message }, { status: 502, headers: { 'cache-control': 'no-store' } }),
            { durationMs: 1 },
        )

        expect(logger.error).toHaveBeenCalledWith('HTTP request', expect.objectContaining({
            path: '/extensions/garden-planner/0f1e2d3c4b5a69788796a5b4c3d2e1f0/package.json',
            status: 502,
            responseBody: { message },
            errorDetail: message,
        }))
    })

    it('leaves an HTML error page on a release file off the request line', async () => {
        // An unexpected failure answers a request that prefers HTML with SvelteKit's error page; the
        // handleError line already carries what went wrong, and the page says nothing more.
        const logger = appLogger()
        await logRequest(
            { logger, hostname: 'pod-1' },
            requestEvent('https://app.test/extensions/garden-planner/0f1e2d3c4b5a69788796a5b4c3d2e1f0/main.js'),
            new Response('<!doctype html><title>Something went wrong</title>', { status: 500, headers: { 'content-type': 'text/html; charset=utf-8' } }),
            { durationMs: 1 },
        )

        expect(logger.error).toHaveBeenCalledWith('HTTP request', expect.objectContaining({ status: 500 }))
        expect(logger.error.mock.calls[0][1]).not.toHaveProperty('responseBody')
        expect(logger.error.mock.calls[0][1]).not.toHaveProperty('errorDetail')
    })

    it('still logs a request whose client address the adapter cannot resolve', async () => {
        const logger = appLogger()
        await logRequest(
            { logger, hostname: 'pod-1' },
            requestEvent('https://sync.test/login', { address: new Error('Address header was requested to be x-real-ip but is absent from request') }),
            new Response('ok'),
            { durationMs: 1 },
        )

        expect(logger.info).toHaveBeenCalledWith('HTTP request', expect.objectContaining({ ip: undefined }))
    })
})

describe('createHandleError', () => {
    it('never logs a 404 at error: the request line already records it', () => {
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        const result = handleError({
            kind: 'framework',
            error: { status: 404, message: 'Not Found' },
            event: requestEvent('https://www.test/favicon.ico'),
        })

        expect(result).toEqual({ message: 'Page not found' })
        expect(logger.error).not.toHaveBeenCalled()
        expect(logger.warn).not.toHaveBeenCalled()
    })

    it("keeps SvelteKit's own safe message for any other refusal it raises", () => {
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        const result = handleError({
            kind: 'framework',
            error: { status: 405, message: 'POST method not allowed' },
            event: requestEvent('https://www.test/health', { method: 'POST' }),
        })

        expect(result).toBeUndefined()
        expect(logger.error).not.toHaveBeenCalled()
    })

    it('keeps an error the app raised on purpose as it was raised, and does not log it', () => {
        // SvelteKit 3 passes `error(403, ...)` here too. Its message was written for the visitor.
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        const result = handleError({
            kind: 'app',
            error: { status: 403, message: 'Only the owner can do this' },
            event: requestEvent('https://www.test/graph/sync/abc'),
        })

        expect(result).toBeUndefined()
        expect(logger.error).not.toHaveBeenCalled()
    })

    it('logs a failure SvelteKit raised itself at error when it is a 5xx', () => {
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        const result = handleError({
            kind: 'framework',
            error: { status: 500, message: 'Internal Error' },
            event: requestEvent('https://www.test/x'),
        })

        expect(result).toEqual({ message: 'Something went wrong' })
        expect(logger.error).toHaveBeenCalledWith('Unexpected server error', expect.objectContaining({ status: 500 }))
    })

    it('logs an unexpected failure at error with its stack, and shows the visitor nothing of it', () => {
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        const result = handleError({
            kind: 'unknown',
            error: new Error('database is down'),
            event: requestEvent('https://www.test/graph/sync/abc/d/Private?email=a%40b.test'),
        })

        expect(result).toEqual({ message: 'Something went wrong' })
        expect(logger.error).toHaveBeenCalledWith('Unexpected server error', expect.objectContaining({
            status: 500,
            path: '/graph/sync/abc/d/[redacted]',
            query: '?email=[redacted]',
            error: 'database is down',
            stack: expect.stringContaining('database is down'),
            hostname: 'pod-1',
        }))
    })

    it('keeps a shared note out of an error line for the share page', () => {
        const logger = appLogger()
        const handleError = createHandleError({ logger, hostname: 'pod-1' })
        handleError({
            kind: 'unknown',
            error: new Error('render failed'),
            event: requestEvent('https://app.test/share?text=water%20the%20beans'),
        })

        expect(logger.error).toHaveBeenCalledWith('Unexpected server error', expect.objectContaining({
            path: '/share',
            query: '?[redacted]',
        }))
    })
})
