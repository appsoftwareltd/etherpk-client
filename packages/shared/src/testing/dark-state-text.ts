/**
 * Keeps a dark shade of a state colour (a red error, an amber warning, a green success) off text
 * the dark theme leaves as it is. Such a shade is written for a light surface: on the dark theme's
 * near-black `text-amber-800` measures about 1.8:1.
 *
 * Text gets its dark colour one of two ways, and a class needs one of them:
 *
 *   - a `dark:` text colour in the same class string (`text-amber-800 dark:text-amber-200`);
 *   - a rule in the app's stylesheet that remaps the class under `html.dark`, as the Sync Server's
 *     and Corporate's `app.css` do for the shades their pages use (`html.dark [class~="text-amber-700"]`).
 *
 * A rendered audit (tests-shared/text-audit.ts) measures the contrast a page shows, but only on the
 * states a spec reaches. This scan is the fast half, over every class in the source.
 *
 * It is lexical, not a parser: each quoted string is one class string. A comment reading
 * `dark-state-exempt: <reason>` on the line, or the line above, excuses that line.
 */
import { readFileSync } from 'node:fs'

import { sourceFiles, withoutComments } from './text-floor'

export interface DarkStateTextViolation {
    file: string
    line: number
    /** The class, as written. */
    excerpt: string
}

/** The hues pages use for a state. Greys have the stylesheet's own remaps, and the accent its token. */
const STATE_HUES = 'red|orange|amber|yellow|lime|green|emerald|teal|rose|pink'
/** From this shade up a state colour is dark: readable on white, not on the dark theme's surfaces. */
const DARK_SHADE = 500

const EXEMPT = /dark-state-exempt:/
const QUOTED = /"[^"\n]*"|'[^'\n]*'|`[^`]*`/g
// A bare class: no variant before it (`hover:`, `dark:`), so it is what the page shows at rest.
const STATE_TEXT = new RegExp(`(?<![\\w:/-])!?(text-(?:${STATE_HUES})-(\\d{2,3}))(?:/\\d+)?(?![\\w-])`, 'g')
const DARK_TEXT_PARTNER = /(?<![\w-])dark:(?:[a-z0-9-]+:)*!?text-/
const REMAP = /html\.dark\s+\[class~="(text-[a-z]+-\d+)"\]/g

/** The text classes an app's stylesheet gives a colour of their own under `html.dark`. */
export function darkRemappedTextClasses(css: string): Set<string> {
    return new Set([...css.matchAll(REMAP)].map((m) => m[1]))
}

/** Every violation in one file's source. `file` is only carried into the result. */
export function findDarkStateTextViolations(source: string, file: string, remapped: ReadonlySet<string>): DarkStateTextViolation[] {
    const lines = source.split('\n')
    const exempt = (line: number) => EXEMPT.test(lines[line - 1] ?? '') || EXEMPT.test(lines[line - 2] ?? '')
    const text = withoutComments(source)
    const found: DarkStateTextViolation[] = []
    for (const quoted of text.matchAll(QUOTED)) {
        if (DARK_TEXT_PARTNER.test(quoted[0])) continue
        for (const m of quoted[0].matchAll(STATE_TEXT)) {
            if (Number(m[2]) < DARK_SHADE || remapped.has(m[1])) continue
            const line = text.slice(0, quoted.index + m.index).split('\n').length
            if (!exempt(line)) found.push({ file, line, excerpt: m[1] })
        }
    }
    return found
}

/** Every violation under the given source directories, test files excepted, against one app's stylesheet. */
export function scanDarkStateText(roots: string[], stylesheet: string): DarkStateTextViolation[] {
    const remapped = darkRemappedTextClasses(readFileSync(stylesheet, 'utf8'))
    return roots.flatMap((root) => sourceFiles(root).flatMap((file) => findDarkStateTextViolations(readFileSync(file, 'utf8'), file, remapped)))
}

/** The violations as a readable list, for an assertion's message, with what to do about each. */
export function describeDarkStateTextViolations(violations: DarkStateTextViolation[]): string {
    if (violations.length === 0) return ''
    return [
        'A dark state colour on text stays dark in the dark theme. Give it a dark: partner in the same class string (text-amber-800 dark:text-amber-200), or remap the class under html.dark in the app\'s app.css:',
        ...violations.map((v) => `${v.file}:${v.line} ${v.excerpt}`),
    ].join('\n')
}
