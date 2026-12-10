import { describe, expect, it } from 'vitest'
import { darkRemappedTextClasses, findDarkStateTextViolations } from './dark-state-text'

const APP_CSS = `
html.dark [class~="text-red-700"],
html.dark [class~="text-red-600"] {
    color: #fca5a5 !important;
}
html.dark [class~="text-amber-700"] { color: #fcd34d !important; }
html.dark [class~="text-neutral-950"]:not([class*="dark:text-"]) { color: var(--gk-text-strong) !important; }
`

describe('the dark theme remaps an app stylesheet makes', () => {
    it('reads the text classes the stylesheet gives a dark colour', () => {
        expect([...darkRemappedTextClasses(APP_CSS)].sort()).toEqual(['text-amber-700', 'text-neutral-950', 'text-red-600', 'text-red-700'])
    })
})

describe('a dark state colour on text', () => {
    const remapped = darkRemappedTextClasses(APP_CSS)
    const find = (source: string) => findDarkStateTextViolations(source, 'Page.svelte', remapped).map((v) => v.excerpt)

    it('is refused with no dark partner and no remap: it stays dark on a dark surface', () => {
        expect(find('<p class="text-sm font-semibold text-amber-800">Save your backup codes</p>')).toEqual(['text-amber-800'])
        expect(find('<p class="text-green-800">Saved</p>')).toEqual(['text-green-800'])
    })

    it('passes with a dark: partner in the same class string', () => {
        expect(find('<p class="text-amber-800 dark:text-amber-200">Saved</p>')).toEqual([])
        expect(find('const tone = "bg-amber-50 text-amber-700 dark:!text-amber-100"')).toEqual([])
    })

    it('passes when the stylesheet remaps the class for the dark theme', () => {
        expect(find('<span class="text-amber-700">Unverified</span>')).toEqual([])
        expect(find("<p class='mt-1 text-sm text-red-600'>Wrong</p>")).toEqual([])
    })

    it('leaves light shades, greys and classes behind a variant alone', () => {
        expect(find('<p class="text-amber-300 text-neutral-500 hover:text-red-800 dark:text-red-300">x</p>')).toEqual([])
    })

    it('finds every class string on a line, and the line it is on', () => {
        const violations = findDarkStateTextViolations('<div>\n  <p class="text-red-800">a</p> <p class="text-orange-900">b</p>\n</div>', 'Page.svelte', remapped)
        expect(violations.map((v) => [v.line, v.excerpt])).toEqual([[2, 'text-red-800'], [2, 'text-orange-900']])
    })

    it('ignores comments', () => {
        expect(find('<!-- class="text-amber-800" -->\n/* "text-red-900" */')).toEqual([])
    })
})
