import { describe, expect, it } from 'vitest'

import { readExtensionPackage } from './manifest'

/** A valid package.json, the Graph View's shape, for each case to break one thing in. */
function graphView(etherpk: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) {
    return {
        name: '@appsoftwareltd/etherpk-extension-graph-view',
        version: '0.8.54',
        license: 'Elastic-2.0',
        ...rest,
        etherpk: {
            id: 'graph-view',
            displayName: 'Graph View',
            publisher: 'App Software',
            minClientVersion: '0.8.54',
            main: './dist/main.js',
            styles: ['./dist/main.css'],
            icons: { 'graph-view': '<circle cx="8" cy="8" r="2"/>' },
            views: [
                { kind: 'graph-view.local', title: 'Graph View', icon: 'graph-view', region: 'right-sidebar', resident: { side: 'right', desktopOnly: true } },
                { kind: 'graph-view.whole', title: 'Whole graph', region: 'main', address: { segment: 'graph-view' } },
            ],
            ...etherpk,
        },
    }
}

function errorsOf(json: unknown): string[] {
    const result = readExtensionPackage(json)
    return result.ok ? [] : result.errors
}

describe('readExtensionPackage', () => {
    it('reads a valid package, its standard fields and its manifest', () => {
        const result = readExtensionPackage(graphView())
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.extension.name).toBe('@appsoftwareltd/etherpk-extension-graph-view')
        expect(result.extension.version).toBe('0.8.54')
        expect(result.extension.license).toBe('Elastic-2.0')
        expect(result.extension.manifest.id).toBe('graph-view')
        expect(result.extension.manifest.views?.map((view) => view.kind)).toEqual(['graph-view.local', 'graph-view.whole'])
    })

    it('refuses a package with no etherpk field, saying it is not an extension', () => {
        expect(errorsOf({ name: 'left-pad', version: '1.0.0' })).toEqual(['package.json has no "etherpk" field, so it is not an EtherPK extension.'])
    })

    it('refuses a missing name and a version that is not x.y.z', () => {
        expect(errorsOf(graphView({}, { name: '', version: 'latest' }))).toEqual(['package.json has no "name".', 'package.json\'s "version" is not x.y.z.'])
    })

    it.each(['Graph-View', '1graph', 'graph_view', 'graph.view', ''])('refuses the id %j', (id) => {
        expect(errorsOf(graphView({ id, views: [] }))).toContain('"etherpk.id" must be lowercase letters, digits and hyphens, starting with a letter.')
    })

    it.each(['git', 'plain', 'document', 'publish', 'layout', 'search'])('refuses the id %j, which is a part of EtherPK\'s own Commands', (id) => {
        expect(errorsOf(graphView({ id, views: [] }))).toContain(`"etherpk.id" is "${id}", which EtherPK's own Commands begin with. Choose another id.`)
    })

    it.each(['displayName', 'publisher', 'main'])('refuses an empty %s', (key) => {
        expect(errorsOf(graphView({ [key]: ' ' }))).toContain(`"etherpk.${key}" must be a non-empty string.`)
    })

    it.each(['/dist/main.js', '../outside/main.js', 'dist/../../main.js', 'dist\\main.js', 'https://example.com/main.js', 'C:/dist/main.js', 'data:text/javascript,1'])('refuses a main that leaves the package: %j', (main) => {
        expect(errorsOf(graphView({ main }))).toContain('"etherpk.main" must be a path inside the package.')
    })

    it('refuses stylesheets outside the package', () => {
        expect(errorsOf(graphView({ styles: ['../theirs.css'] }))).toContain('"etherpk.styles" must be a list of paths inside the package.')
    })

    it('reads where a loaded extension mounts, and refuses any other place', () => {
        expect(errorsOf(graphView({ isolation: 'page' }))).toEqual([])
        expect(errorsOf(graphView({ isolation: 'shadow' }))).toEqual([])
        expect(errorsOf(graphView({ isolation: 'frames' }))).toEqual([])
        expect(errorsOf(graphView({ isolation: 'iframe' }))).toContain('"etherpk.isolation" must be "frames", "shadow" or "page".')
    })

    it('refuses a minClientVersion that is not x.y.z, and allows none', () => {
        expect(errorsOf(graphView({ minClientVersion: '^0.8' }))).toContain('"etherpk.minClientVersion" must be x.y.z.')
        expect(errorsOf(graphView({ minClientVersion: undefined }))).toEqual([])
    })

    it('refuses an icon longer than a small picture needs', () => {
        expect(errorsOf(graphView({ icons: { big: `<path d="${'M1 1 '.repeat(1000)}"/>` } }))).toEqual(['Icon "big" is longer than 4096 characters.'])
    })

    it('refuses icon names that are not lowercase and icons with no markup', () => {
        expect(errorsOf(graphView({ icons: { Fit: '<path d="M1 1"/>', empty: '' } }))).toEqual(['Icon "Fit" must be lowercase letters, digits and hyphens.', 'Icon "empty" has no markup.'])
    })

    it("refuses a View kind outside the extension's own id", () => {
        expect(errorsOf(graphView({ views: [{ kind: 'kanban.board', title: 'Board', region: 'main' }] }))).toEqual([
            '"etherpk.views[0]".kind must be "graph-view.<name>", the name in lowercase letters, digits and hyphens.',
        ])
    })

    it('refuses a View kind declared twice', () => {
        const view = { kind: 'graph-view.whole', title: 'Whole graph', region: 'main' }
        expect(errorsOf(graphView({ views: [view, view] }))).toEqual(['"etherpk.views[1]".kind "graph-view.whole" is declared twice.'])
    })

    it('refuses an empty fixed target', () => {
        expect(errorsOf(graphView({ views: [{ kind: 'graph-view.whole', target: '', title: 'Whole graph', region: 'main' }] }))).toEqual([
            '"etherpk.views[0]".target must be a non-empty string.',
        ])
    })

    it('refuses a region the Layout does not have', () => {
        expect(errorsOf(graphView({ views: [{ kind: 'graph-view.whole', title: 'Whole graph', region: 'bottom' }] }))).toEqual([
            '"etherpk.views[0]".region must be one of main, left-sidebar, right-sidebar.',
        ])
    })

    it('refuses a resident with no side', () => {
        expect(errorsOf(graphView({ views: [{ kind: 'graph-view.local', title: 'Graph View', region: 'right-sidebar', resident: { side: 'top' } }] }))).toEqual([
            '"etherpk.views[0]".resident must be { sidebar: "primary" | "secondary", desktopOnly?: boolean, command?: string }, or the earlier { side: "left" | "right" }.',
        ])
    })

    it('takes a resident that names its Sidebar, with or without a side', () => {
        const view = { kind: 'graph-view.local', title: 'Graph View', region: 'right-sidebar' }
        expect(errorsOf(graphView({ views: [{ ...view, resident: { sidebar: 'primary' } }] }))).toEqual([])
        expect(errorsOf(graphView({ views: [{ ...view, resident: { sidebar: 'primary', command: 'graph-view.reveal' } }] }))).toEqual([])
        expect(errorsOf(graphView({ views: [{ ...view, resident: { sidebar: 'secondary', side: 'right', desktopOnly: true } }] }))).toEqual([])
    })

    it('refuses a resident that names neither, or a Sidebar there is not', () => {
        const view = { kind: 'graph-view.local', title: 'Graph View', region: 'right-sidebar' }
        const refused = ['"etherpk.views[0]".resident must be { sidebar: "primary" | "secondary", desktopOnly?: boolean, command?: string }, or the earlier { side: "left" | "right" }.']
        expect(errorsOf(graphView({ views: [{ ...view, resident: {} }] }))).toEqual(refused)
        expect(errorsOf(graphView({ views: [{ ...view, resident: { sidebar: 'left' } }] }))).toEqual(refused)
        expect(errorsOf(graphView({ views: [{ ...view, resident: { sidebar: 'primary', side: 'top' } }] }))).toEqual(refused)
    })

    it('refuses an address segment declared twice, and a target other than a concept', () => {
        expect(
            errorsOf(
                graphView({
                    views: [
                        { kind: 'graph-view.a', title: 'A', region: 'main', address: { segment: 'graph' } },
                        { kind: 'graph-view.b', title: 'B', region: 'main', address: { segment: 'graph', target: 'path' } },
                    ],
                }),
            ),
        ).toEqual(['"etherpk.views[1]".address.segment "graph" is declared twice.', '"etherpk.views[1]".address.target may only be "concept".'])
    })

    it('reads a View kind that can be a Favourite: one View per concept, or the one View of its kind', () => {
        const result = readExtensionPackage(
            graphView({
                views: [
                    { kind: 'graph-view.whole', target: 'whole', title: 'Whole graph', region: 'main', address: { segment: 'graph-view' }, favourite: true },
                    { kind: 'graph-view.focus', title: 'Focus: {target}', region: 'main', address: { segment: 'f', target: 'concept' }, favourite: true },
                ],
            }),
        )
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.extension.manifest.views?.map((view) => view.favourite)).toEqual([true, true])
    })

    it('refuses a favourite View kind that could not be opened again from the Favourites list', () => {
        expect(
            errorsOf(
                graphView({
                    views: [
                        // No address: nothing but its own extension knows how to reach it.
                        { kind: 'graph-view.a', target: 'whole', title: 'A', region: 'main', favourite: true },
                        // A Sidebar resident is always there already.
                        { kind: 'graph-view.b', target: 'whole', title: 'B', region: 'right-sidebar', address: { segment: 'b' }, favourite: true },
                        // Neither one View per concept nor a fixed target: which View would it open?
                        { kind: 'graph-view.c', title: 'C', region: 'main', address: { segment: 'c' }, favourite: true },
                        { kind: 'graph-view.d', target: 'whole', title: 'D', region: 'main', address: { segment: 'd' }, favourite: 'yes' },
                    ],
                }),
            ),
        ).toEqual([
            '"etherpk.views[0]".favourite needs an address, so the Favourites list can open the View.',
            '"etherpk.views[1]".favourite is only for a View that opens in the main region.',
            '"etherpk.views[2]".favourite needs a target, or an address whose target is "concept".',
            '"etherpk.views[3]".favourite must be true or false.',
        ])
    })

    it('reports every problem at once rather than the first', () => {
        expect(errorsOf(graphView({ displayName: '', publisher: '', main: '' })).length).toBe(3)
    })

    it('reads the settings an extension asks the person for', () => {
        const settings = [
            { id: 'mapbox-token', type: 'secret', title: 'Mapbox key', description: 'For satellite imagery.', placeholder: 'pk.…', link: { title: 'How to get one', url: 'https://docs.etherpk.com/maps' } },
            { id: 'nickname', type: 'text', title: 'Nickname' },
            { id: 'lookups', type: 'boolean', title: 'Look things up online', default: true },
        ]
        const result = readExtensionPackage(graphView({ settings }))
        expect(result.ok && result.extension.manifest.settings).toEqual(settings)
    })

    it('refuses a default that is not true or false, or on a setting that is not a switch', () => {
        expect(
            errorsOf(
                graphView({
                    settings: [
                        { id: 'lookups', type: 'boolean', title: 'Look things up online', default: 'yes' },
                        { id: 'nickname', type: 'text', title: 'Nickname', default: true },
                    ],
                }),
            ),
        ).toEqual([
            '"etherpk.settings[0]".default must be true or false, and only on a boolean setting.',
            '"etherpk.settings[1]".default must be true or false, and only on a boolean setting.',
        ])
    })

    it('refuses a setting with a bad id, a type it does not know, no title, or a link that is not https', () => {
        expect(
            errorsOf(
                graphView({
                    settings: [
                        { id: 'Key', type: 'secret', title: 'Key' },
                        { id: 'key', type: 'number', title: '' },
                        { id: 'key', type: 'text', title: 'Again', link: { title: 'Guide', url: 'http://example.org' } },
                    ],
                }),
            ),
        ).toEqual([
            '"etherpk.settings[0]".id must be lowercase letters, digits and hyphens, starting with a letter.',
            '"etherpk.settings[1]".type must be one of text, secret, boolean.',
            '"etherpk.settings[1]".title must be a non-empty string.',
            '"etherpk.settings[2]".id "key" is declared twice.',
            '"etherpk.settings[2]".link must be { title, url }, the url an https address.',
        ])
        expect(errorsOf(graphView({ settings: {} }))).toEqual(['"etherpk.settings" must be a list.'])
    })

    it('reads the hosts a release may reach: https origins with no path, each named once', () => {
        expect(errorsOf(graphView({ hosts: ['https://www.example.com', 'https://*.example.org', 'https://api.example.com:8443'] }))).toEqual([])
        const bad = (hosts: unknown) => errorsOf(graphView({ hosts }))
        expect(bad('https://www.example.com')).toContain('"etherpk.hosts" must be a list of https origins, such as "https://api.example.com".')
        for (const host of ['http://www.example.com', 'https://www.example.com/path', 'https://www.example.com?x=1', 'https://user@www.example.com', '*', 'https://*', 'https://*.com', 'https://exa*mple.com', 'wss://www.example.com', 'https://www.example.com/', ' https://www.example.com', 'https://WWW.example.com']) {
            expect(bad([host]), host).toContain(`"etherpk.hosts" names "${host}", which is not an https origin such as "https://api.example.com" or "https://*.example.com".`)
        }
        expect(bad(['https://www.example.com', 'https://www.example.com'])).toContain('"etherpk.hosts" names "https://www.example.com" twice.')
        expect(bad(Array.from({ length: 21 }, (_, n) => `https://h${n}.example.com`))).toContain('"etherpk.hosts" names more than 20 hosts.')
    })

    it('reads the permissions a release asks for, each one the API names and named once', () => {
        expect(errorsOf(graphView({ permissions: ['documents.read', 'documents.write', 'clipboard.write', 'location', 'sign-in'] }))).toEqual([])
        expect(errorsOf(graphView({ permissions: 'documents.read' }))).toContain('"etherpk.permissions" must be a list.')
        expect(errorsOf(graphView({ permissions: ['documents.read', 'camera'] }))).toContain('"etherpk.permissions" names "camera", which is not one of documents.read, documents.write, clipboard.write, location, sign-in.')
        expect(errorsOf(graphView({ permissions: ['location', 'location'] }))).toContain('"etherpk.permissions" names "location" twice.')
    })
})
