import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { clientIconNames } from './icons'

/**
 * An icon a Context Menu row names is one the table draws. The row's type makes every row say
 * what is drawn left of its label (`ContextMenuItem`), but a name is a string, and one the table
 * does not hold draws a small dot with nothing to say it is wrong.
 */

const lib = fileURLToPath(new URL('..', import.meta.url))

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.(ts|svelte)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
    })
}

/** Each icon named as a string in a file that registers Context Menu rows, with where it is. */
function namedIcons(): { file: string; name: string }[] {
    return sources(lib)
        .filter((file) => readFileSync(file, 'utf8').includes('registerContextMenuItem('))
        .flatMap((file) => {
            const text = readFileSync(file, 'utf8')
            const names = [...text.matchAll(/\bicon: (?:[^,\n]*\? )?'([a-z0-9.-]+)'(?: : '([a-z0-9.-]+)')?/g)].flatMap((match) => [match[1], match[2]])
            const templated = [...text.matchAll(/\bicon: \(\) => `sidebar-\$\{/g)].flatMap(() => ['sidebar-left', 'sidebar-right'])
            return [...names, ...templated].filter((name): name is string => !!name).map((name) => ({ file: file.slice(lib.length), name }))
        })
}

describe('the icons Context Menu rows name', () => {
    it('are all in the icon table', () => {
        // `default` is the table's own dot, which the list of names leaves out.
        const known = new Set([...clientIconNames(), 'default'])
        const named = namedIcons()
        // The scan found the rows at all: a change to how rows are written must not empty it.
        expect(named.length).toBeGreaterThan(60)
        expect(named.filter(({ name }) => !known.has(name))).toEqual([])
    })

    it('include a star for a favourite, a pin for a pinned tab and the bin for a delete', () => {
        const byFile = (part: string) => namedIcons().filter(({ file }) => file.includes(part)).map(({ name }) => name)
        expect(byFile('document-commands')).toEqual(expect.arrayContaining(['star', 'trash', 'rename', 'versions']))
        expect(byFile('tab-commands')).toEqual(expect.arrayContaining(['pin', 'pin-off', 'close']))
        // A Plain Folder's favourite is the star too: the pin is a pinned tab's alone.
        expect(byFile('FileTreeView')).toContain('star')
        expect(byFile('FileTreeView')).not.toContain('pin')
    })
})
