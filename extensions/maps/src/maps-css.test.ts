import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * What the map draws over its tiles must stay readable over any of them, a satellite photo
 * included: a notice's fill is opaque, with any tint laid over the surface's own colour.
 */
const css = readFileSync(new URL('./maps.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The rules that paint a notice's fill: a selector naming `.gk-map-notice` or a kind of one, and a background. */
const noticeFills = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter(({ selector, body }) => /\.gk-map-notice(?:--[\w-]+)?(?![\w-])/.test(selector) && /\bbackground(?:-color)?\s*:/.test(body))

describe("a map's notices", () => {
    it('are found: the plain notice and the warning both paint a fill', () => {
        expect(noticeFills.map(({ selector }) => selector)).toEqual(expect.arrayContaining(['.gk-map-notice', '.gk-map-notice--warn']))
    })

    it('paint each fill opaque: the surface, with any translucent tint over it', () => {
        for (const { selector, body } of noticeFills) {
            const colour = /\bbackground(?:-color)?\s*:\s*([^;]+);/.exec(body)?.[1].trim()
            expect(colour, `${selector} sits on the surface`).toBe('var(--gk-surface-0)')
            const tint = /\bbackground-image\s*:\s*([^;]+);/.exec(body)?.[1].trim()
            if (tint) expect(tint, `${selector} lays its tint over the surface`).toMatch(/^linear-gradient\(var\(--gk-[a-z-]+-surface\), var\(--gk-[a-z-]+-surface\)\)$/)
        }
    })
})
