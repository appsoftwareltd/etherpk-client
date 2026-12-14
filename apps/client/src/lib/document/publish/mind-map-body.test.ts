import { describe, expect, it } from 'vitest'

import { backlinksFor } from '../backlinks/backlink-index'
import { bodyOf, mapIconsFor, withMapPicture } from './publish'
import { createPublicationResolver } from './resolve'
import type { PublishDocument } from './types'

const doc = (text: string) => ({ concept: 'Garden plan', text }) as unknown as PublishDocument

describe('a Mind Map published (ADR 0238)', () => {
    it('leaves its bullets’ written ids out', () => {
        expect(bodyOf(doc('---\nmindmap: true\n---\n- Garden ^b2n6d\n  - Beans ^k3j9a\nprose ^p0q2z'))).toBe('- Garden\n  - Beans\nprose ^p0q2z')
    })

    it('keeps them on a page that is no Mind Map', () => {
        expect(bodyOf(doc('---\ntitle: Notes\n---\n- Garden ^b2n6d'))).toBe('- Garden ^b2n6d')
    })

    it('is quoted in another page’s Linked references without its ids, which any other page keeps', () => {
        const page = (concept: string, text: string): PublishDocument => ({ concept, kind: 'page', text, aliases: [] })
        const included = [
            page('Shed', '---\npublic: true\n---\n- tools\n'),
            page('Garden plan', '---\npublic: true\nmindmap: true\n---\n- Garden ^b2n6d\n  - see [[Shed]] ^k3j9a ^w9x3f\n'),
            page('Garden notes', '---\npublic: true\n---\n- see [[Shed]] ^w9x3f\n'),
        ]
        const site = createPublicationResolver({ included, allDocuments: included, slugs: new Map() })
        expect(backlinksFor(site.index, 'Shed').map((group) => [group.sourceConcept, group.refs.map((ref) => [ref.line, ref.lineText])])).toEqual([
            ['Garden notes', [[0, '- see [[Shed]] ^w9x3f']]],
            ['Garden plan', [[1, '  - see [[Shed]]']]],
        ])
    })

    it('leads its page with the map as a picture, over the outline', () => {
        const page = withMapPicture(doc('---\nmindmap: true\n---\n- Garden ^b2n6d\n  - Beans & <peas>'), { html: '<ul><li>Garden</li></ul>' })
        expect(page.html).toMatch(/^<figure class="mind-map"><svg [^>]*aria-label="Mind map of Garden plan"/)
        expect(page.html).toContain('Beans &amp; &lt;peas&gt;')
        expect(page.html.endsWith('</svg></figure>\n<ul><li>Garden</li></ul>')).toBe(true)
    })

    it('draws a Node’s icon in the picture, from the table of icons the publication loads for it', async () => {
        const icons = doc('---\nmindmap: true\n---\n- Shop ^s1111\n  - Orders ^d1111\n\n```mindmap.map\n- {icon: d1111, v: 1, name: database}\n```')
        const table = await mapIconsFor([doc('- Garden'), icons])
        expect(table?.icons.database).toBeDefined()
        const page = withMapPicture(icons, { html: '' }, table)
        expect(page.html).toContain(`<path d="${table!.icons.database.paths[0]}"/>`)
        expect(page.html).toContain('>Orders</tspan>')
        // A site with no icon in any of its maps loads no table, and a map drawn without one keeps its words.
        expect(await mapIconsFor([doc('---\nmindmap: true\n---\n- Garden')])).toBeUndefined()
        expect(await mapIconsFor([doc('- {icon: d1111, v: 1, name: database}')])).toBeUndefined()
        expect(withMapPicture(icons, { html: '' }).html).not.toContain(table!.icons.database.paths[0])
    })

    it('a page that is no Mind Map, or has no Node, is published as it was', () => {
        const rendered = { html: '<p>prose</p>' }
        expect(withMapPicture(doc('- Garden'), rendered)).toBe(rendered)
        expect(withMapPicture(doc('---\nmindmap: true\n---\nprose'), rendered)).toBe(rendered)
    })
})
