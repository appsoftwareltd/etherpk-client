import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { type ChosenIcons, chosenNames, MARK_LICENCES, markNoticeRows, nodeIconsModule, type ReadIcon } from './generate'
import { filterIcons, iconLabel, iconOf, isIconName, loadNodeIcons, type NodeIconTable } from './node-icons'
import { NODE_ICON_GROUPS, NODE_ICON_SET_VERSIONS, NODE_ICONS } from './table.generated'

/**
 * The table of Node icons is what the generator writes from the two packages at the versions the
 * Client pins, every name a release has shipped still draws, and every mark with a licence of its
 * own has its row in the notices. Run with `--update` to write the table
 * again after a change to `chosen.json`:
 *
 *   pnpm --filter @appsoftwareltd/etherpk-client exec vitest run src/lib/document/mind-map/icons/node-icons.test.ts --update
 */

const HERE = fileURLToPath(new URL('./', import.meta.url))
const CLIENT = fileURLToPath(new URL('../../../../../', import.meta.url))
const REPO = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const chosen = JSON.parse(readFileSync(join(HERE, 'chosen.json'), 'utf8')) as ChosenIcons
const PACKAGES = { '@tabler/icons': join(CLIENT, 'node_modules/@tabler/icons'), 'simple-icons': join(CLIENT, 'node_modules/simple-icons') }
const readIcon: ReadIcon = (set, name) => readFileSync(set === '@tabler/icons' ? join(PACKAGES[set], 'icons/outline', `${name}.svg`) : join(PACKAGES[set], 'icons', `${name}.svg`), 'utf8')

/** The format's list of icon names: under public-repos/client here, at the root of the etherpk-client repository. */
const NAMES_FILE = ['public-repos/client/format', 'format'].map((path) => join(REPO, path, 'node-icon-names.txt')).find((path) => existsSync(path))

describe('the table of Node icons', () => {
    it('is drawn from the versions of the two packages that the Client pins', () => {
        const pinned = (JSON.parse(readFileSync(join(CLIENT, 'package.json'), 'utf8')) as { devDependencies: Record<string, string> }).devDependencies
        for (const name of ['@tabler/icons', 'simple-icons'] as const) {
            const installed = (JSON.parse(readFileSync(join(PACKAGES[name], 'package.json'), 'utf8')) as { version: string }).version
            expect(pinned[name], `${name} is pinned to one version, with no range`).toBe(chosen.version[name])
            expect(installed).toBe(chosen.version[name])
            expect(NODE_ICON_SET_VERSIONS[name]).toBe(chosen.version[name])
        }
    })

    it('is what the generator writes from chosen.json and the packages', async () => {
        await expect(nodeIconsModule(chosen, readIcon)).toMatchFileSnapshot('./table.generated.ts')
    })

    it('holds path data and nothing else', () => {
        for (const [name, icon] of Object.entries(NODE_ICONS)) {
            expect(icon.paths.length, name).toBeGreaterThan(0)
            for (const d of icon.paths) expect(d, name).toMatch(/^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/)
            if (icon.draw === 'fill') expect(icon.paths, name).toHaveLength(1)
            for (const dot of icon.dots ?? []) expect(dot, name).toBeLessThan(icon.paths.length)
        }
    })

    it('has every icon in one group, under a name a record can carry', () => {
        const grouped = NODE_ICON_GROUPS.flatMap((group) => group.icons)
        expect(new Set(grouped).size).toBe(grouped.length)
        expect([...grouped].sort()).toEqual(Object.keys(NODE_ICONS).sort())
        expect(grouped).toEqual(chosenNames(chosen))
        for (const name of grouped) expect(isIconName(name), name).toBe(true)
    })

    it('draws a brand from Simple Icons filled and under a brand- name', () => {
        for (const name of Object.keys(chosen.sources)) {
            expect(name).toMatch(/^brand-/)
            expect(NODE_ICONS[name].draw, name).toBe('fill')
        }
        expect(NODE_ICONS.database.draw).toBe('line')
    })

    it('lists its names in the format’s list, and the list names nothing else', () => {
        expect(NAMES_FILE, 'the format folder holds node-icon-names.txt').toBeDefined()
        const listed = readFileSync(NAMES_FILE!, 'utf8').split('\n').filter((line) => line !== '')
        expect(new Set(listed).size).toBe(listed.length)
        const missing = listed.filter((name) => !Object.hasOwn(NODE_ICONS, name))
        expect(missing, 'names the format lists that the table does not draw').toEqual([])
        const unlisted = Object.keys(NODE_ICONS).filter((name) => !listed.includes(name))
        expect(unlisted, 'names of the table to add at the end of node-icon-names.txt').toEqual([])
    })

    it('keeps every name a release has shipped: the list at the last release tag is still in it', () => {
        // A name is written into documents, so one a release shipped stays. The list as the last
        // release tag has it is read from the repository's history. A checkout without its tags
        // (a shallow clone, an archive) has nothing to compare with, and the test says so.
        const released = namesAtLastRelease()
        if (released === null) return console.warn('node-icon-names.txt: no release tag to compare with in this checkout')
        const listed = new Set(readFileSync(NAMES_FILE!, 'utf8').split('\n'))
        expect(released.filter((name) => !listed.has(name)), 'names a release shipped that the list no longer has: put them back').toEqual([])
    })
})

/** The names `node-icon-names.txt` held at the newest release tag, or null where no tag holds the file or the checkout has no tags. */
function namesAtLastRelease(): string[] | null {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    try {
        const [tag] = git('tag', '--list', 'v[0-9]*', '--sort=-v:refname').split('\n')
        if (!tag) return null
        for (const path of ['public-repos/client/format/node-icon-names.txt', 'format/node-icon-names.txt']) {
            try {
                return git('show', `${tag}:${path}`).split('\n').filter((line) => line !== '')
            } catch {
                // The tag does not hold the file at this path: no release has shipped the list yet.
            }
        }
        return null
    } catch {
        return null
    }
}

describe('the notices that go with the icons', () => {
    const notices = (app: string) => readFileSync(join(REPO, 'apps', app, 'THIRD-PARTY-NOTICES.md'), 'utf8')

    it('name the version of each set the table is drawn from, and how many icons of each', () => {
        const text = notices('client')
        const fromSimple = Object.keys(chosen.sources).length
        expect(text).toContain(`${Object.keys(NODE_ICONS).length - fromSimple} icons from [Tabler Icons](https://tabler.io/icons) ${chosen.version['@tabler/icons']}`)
        expect(text).toContain(`${fromSimple} brand marks from [Simple Icons](https://simpleicons.org) ${chosen.version['simple-icons']}`)
        expect(text).toContain(readFileSync(join(PACKAGES['@tabler/icons'], 'LICENSE'), 'utf8').trim())
    })

    it('list every mark that has a licence of its own, and no mark the set does not have', () => {
        const lines = notices('client').split('\n')
        const head = lines.indexOf('| Mark | Licence | Source |')
        expect(head).toBeGreaterThan(-1)
        const end = lines.indexOf('', head)
        expect(lines.slice(head + 2, end)).toEqual(markNoticeRows(chosen))
    })

    it('print the text of a licence that asks for its text', () => {
        const text = notices('client')
        const asked = new Set([...Object.values(chosen.sources), ...Object.values(chosen.marks ?? {})].map((mark) => mark.licence))
        if (asked.has('Apache-2.0')) expect(text).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION')
        if (asked.has('MIT')) expect(text).toContain('Permission is hereby granted, free of charge')
    })

    it('are the same file in the Headless Client’s package, which carries the table too', () => {
        expect(notices('mcp')).toBe(notices('client'))
        const files = (JSON.parse(readFileSync(join(REPO, 'apps/mcp/package.json'), 'utf8')) as { files: string[] }).files
        expect(files).toContain('THIRD-PARTY-NOTICES.md')
    })

    it('are served by the Client, and go into its image', () => {
        // The built Client carries the table in a chunk whose comments a build drops, so the notices
        // travel as a file of their own: one the app serves, and one in the image beside the licence.
        expect(readFileSync(join(CLIENT, 'static/third-party-notices.txt'), 'utf8')).toBe(notices('client'))
        expect(readFileSync(join(CLIENT, 'Dockerfile'), 'utf8')).toContain('COPY --chown=node:node apps/client/THIRD-PARTY-NOTICES.md ./THIRD-PARTY-NOTICES.md')
    })
})

describe('the licence of each brand’s mark', () => {
    interface SimpleEntry {
        title: string
        slug?: string
        license?: { type: string }
    }
    const data = JSON.parse(readFileSync(join(PACKAGES['simple-icons'], 'data/simple-icons.json'), 'utf8')) as SimpleEntry[]
    // Simple Icons writes a slug only where the title does not give it: the title's letters and digits otherwise.
    const bySlug = new Map(data.map((entry) => [entry.slug ?? entry.title.toLowerCase().replace(/[^a-z0-9]/g, ''), entry]))

    it('is the one Simple Icons records, for a mark drawn from Simple Icons', () => {
        for (const [name, source] of Object.entries(chosen.sources)) {
            const entry = bySlug.get(source.slug)
            expect(entry, name).toBeDefined()
            expect(source.title, name).toBe(entry!.title)
            expect(source.licence, `${name}: the licence Simple Icons records for the mark`).toBe(entry!.license?.type)
        }
    })

    it('is recorded for every brand Tabler draws whose mark Simple Icons gives a licence', () => {
        const marks = chosen.marks ?? {}
        const tablerBrands = chosenNames(chosen).filter((name) => name.startsWith('brand-') && !Object.hasOwn(chosen.sources, name))
        for (const name of tablerBrands) {
            const mark = Object.hasOwn(marks, name) ? marks[name] : undefined
            const entry = bySlug.get(mark?.slug ?? name.slice('brand-'.length).replace(/-/g, ''))
            // Add the brand to `marks` in chosen.json with this licence, its source and whom it is by, or take the brand out.
            expect(mark?.licence, `${name}: the licence Simple Icons records for the mark`).toBe(entry?.license?.type)
            if (mark) expect(mark.title, name).toBe(entry!.title)
        }
    })

    it('is one the set takes: none that reaches the drawings around it', () => {
        for (const mark of [...Object.values(chosen.sources), ...Object.values(chosen.marks ?? {})]) {
            if (mark.licence !== undefined) expect(Object.keys(MARK_LICENCES)).toContain(mark.licence)
        }
        expect(Object.keys(MARK_LICENCES).filter((licence) => /SA|GPL|NC|ND/.test(licence))).toEqual([])
    })
})

describe('the generator', () => {
    const tabler = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon icon-tabler icons-tabler-outline icon-tabler-a">\n  <path stroke="none" d="M0 0h24v24H0z" fill="none"/>\n  ${inner}\n</svg>`
    const one: ChosenIcons = { version: chosen.version, groups: { Things: ['a'] }, labels: {}, sources: {} }

    it('takes the paths of an icon and leaves the frame', () => {
        const text = nodeIconsModule(one, () => tabler('<path d="M1 2l3 4" />\n  <path d="M5 5h1" fill="currentColor" />'))
        expect(text).toContain("'a': { draw: 'line', paths: ['M1 2l3 4', 'M5 5h1'], dots: [1] },")
    })

    it.each([
        ['an element that is not a path', '<circle cx="1" cy="1" r="1" />'],
        ['a path with another attribute', '<path d="M1 2" onload="x" />'],
        ['path data outside the path grammar', '<path d="M1 2 url(x)" />'],
        ['no path at all', ''],
    ])('stops on %s', (_what, inner) => {
        expect(() => nodeIconsModule(one, () => tabler(inner))).toThrow()
    })

    it('reads an icon whose name Tabler has changed from the file the list names', () => {
        const read: string[] = []
        const text = nodeIconsModule({ ...one, files: { a: 'a-2' } }, (_set, name) => (read.push(name), tabler('<path d="M1 2l3 4" />')))
        expect(read).toEqual(['a-2'])
        expect(text).toContain("'a': { draw: 'line', paths: ['M1 2l3 4'] },")
    })

    it('writes a row of the notices for each mark with a licence of its own', () => {
        const list: ChosenIcons = {
            ...one,
            groups: { Things: ['a', 'brand-b'] },
            sources: { 'brand-b': { set: 'simple-icons', slug: 'b', title: 'B', licence: 'CC-BY-4.0', by: 'the B authors', source: 'https://example.com/b' } },
            marks: { a: { slug: 'a', title: 'A', licence: 'MIT', by: 'the A authors', source: 'https://example.com/a' } },
        }
        expect(markNoticeRows(list)).toEqual([
            '| B | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode), by the B authors, reduced to one colour | <https://example.com/b> |',
            '| A | [MIT](https://opensource.org/license/mit), by the A authors, drawn again as a line icon by Tabler Icons | <https://example.com/a> |',
        ])
    })

    it('stops on a Simple Icons file that is more than a title and one path', () => {
        const simple: ChosenIcons = { ...one, groups: { Things: ['brand-a'] }, sources: { 'brand-a': { set: 'simple-icons', slug: 'a', title: 'A' } } }
        const file = (inner: string) => `<svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>A</title>${inner}</svg>`
        expect(nodeIconsModule(simple, () => file('<path d="M1 2z"/>'))).toContain("'brand-a': { draw: 'fill', paths: ['M1 2z'], label: 'A' },")
        expect(() => nodeIconsModule(simple, () => file('<path d="M1 2z"/><script/>'))).toThrow()
    })

    it.each([
        ['a name chosen twice', { ...one, groups: { Things: ['a', 'a'] } }],
        ['a name with a capital', { ...one, groups: { Things: ['A'] } }],
        ['a source in no group', { ...one, sources: { b: { set: 'simple-icons', slug: 'b', title: 'B' } } }],
        ['a source of another set', { ...one, sources: { a: { set: 'other', slug: 'a', title: 'A' } } }],
        ['a slug that is a path', { ...one, sources: { a: { set: 'simple-icons', slug: '../a', title: 'A' } } }],
        ['a label in no group', { ...one, labels: { b: 'B' } }],
        ['a mark under a share-alike licence', { ...one, marks: { a: { slug: 'a', title: 'A', licence: 'CC-BY-SA-4.0', source: 'https://example.com/a' } } }],
        ['a licensed mark with no source', { ...one, marks: { a: { slug: 'a', title: 'A', licence: 'MIT', source: '' } } }],
        ['a licensed mark in no group', { ...one, marks: { b: { slug: 'b', title: 'B', licence: 'MIT', source: 'https://example.com/b' } } }],
        ['a renamed file that is a path', { ...one, files: { a: '../a' } }],
    ])('refuses %s', (_what, list) => {
        expect(() => chosenNames(list)).toThrow()
    })
})

describe('an icon name', () => {
    it.each(['database', 'stack-2', 'brand-postgresql', 'a'])('%s is one', (name) => expect(isIconName(name)).toBe(true))
    it.each(['', 'Database', 'data base', '-a', 'a-', 'a--b', 'a_b', 'a'.repeat(65), 3, null])('%s is not one', (name) => expect(isIconName(name)).toBe(false))
})

describe('what an icon is called', () => {
    it('is its label where it has one, else its name as words', () => {
        expect(iconLabel('brand-postgresql', NODE_ICONS['brand-postgresql'])).toBe('PostgreSQL')
        expect(iconLabel('brand-github', NODE_ICONS['brand-github'])).toBe('GitHub')
        expect(iconLabel('brand-docker', NODE_ICONS['brand-docker'])).toBe('Docker')
        expect(iconLabel('database-search', NODE_ICONS['database-search'])).toBe('Database search')
        expect(iconLabel('sql', NODE_ICONS.sql)).toBe('SQL')
        expect(iconLabel('made-up', undefined)).toBe('Made up')
    })
})

describe('the picker’s filter', () => {
    it('finds icons by a word of the name, the label or the group, and every group with no words', async () => {
        const table = await loadNodeIcons()
        expect(filterIcons(table, '').map((group) => group.name)).toEqual(NODE_ICON_GROUPS.map((group) => group.name))
        expect(filterIcons(table, 'postgres').flatMap((group) => group.icons)).toEqual(['brand-postgresql'])
        expect(filterIcons(table, 'DATA search').flatMap((group) => group.icons)).toEqual(['database-search'])
        expect(filterIcons(table, 'devices').find((group) => group.name === 'Devices')?.icons).toHaveLength(NODE_ICON_GROUPS.find((group) => group.name === 'Devices')!.icons.length)
        expect(filterIcons(table, 'no such thing at all')).toEqual([])
    })

    it('finds an icon by its name as a record writes it, hyphens and all', async () => {
        const table = await loadNodeIcons()
        expect(filterIcons(table, 'database-search').flatMap((group) => group.icons)).toEqual(['database-search'])
        expect(filterIcons(table, 'brand-postgresql').flatMap((group) => group.icons)).toEqual(['brand-postgresql'])
        expect(filterIcons(table, 'Brand-PostgreSQL').flatMap((group) => group.icons)).toEqual(['brand-postgresql'])
    })
})

describe('an icon looked up by a name a page wrote', () => {
    it('is the table’s own icon of that name, and nothing for a name every object answers to', async () => {
        const table = await loadNodeIcons()
        expect(iconOf(table, 'database')).toBe(NODE_ICONS.database)
        expect(iconOf(table, 'an-icon-of-a-later-build')).toBeUndefined()
        for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) expect(iconOf(table, name), name).toBeUndefined()
        expect(iconOf(null, 'database')).toBeUndefined()
    })
})

describe('loading the table', () => {
    it('is asked for again after a load that failed, and once after one that worked', async () => {
        const table: NodeIconTable = { groups: [], icons: {} }
        let calls = 0
        const load = () => (++calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(table))
        const fresh = (await import('./node-icons')).nodeIconLoader(load)
        await expect(fresh()).rejects.toThrow('offline')
        await expect(fresh()).resolves.toBe(table)
        await expect(fresh()).resolves.toBe(table)
        expect(calls).toBe(2)
    })
})
