import { describe, expect, it } from 'vitest'

import { DARK_INK, LIGHT_INK } from '#lib/contrast-ink.js'

import { toolbarAccentStyle } from './toolbar-accent'

describe('toolbarAccentStyle', () => {
    it('carries the colour, the ink that reads on it, and a wash and a rule mixed from that ink', () => {
        for (const [colour, ink] of [
            ['#1e3a8a', LIGHT_INK],
            ['#fcd34d', DARK_INK],
        ]) {
            expect(toolbarAccentStyle(colour)).toBe(
                `--gk-toolbar-accent: ${colour}; --gk-toolbar-ink: ${ink}; --gk-toolbar-hover: color-mix(in srgb, ${ink} 16%, transparent); --gk-toolbar-rule: color-mix(in srgb, ${ink} 28%, transparent);`,
            )
        }
    })

    it('sets nothing without a colour, so the theme decides', () => {
        expect(toolbarAccentStyle(null)).toBe('')
    })
})
