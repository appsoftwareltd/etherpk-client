import { describe, expect, it } from 'vitest'

import { attributionParts, attributionText, uniqueCredits } from './attribution-text'

describe('a basemap credit as plain text, for a picture of a map', () => {
    it('keeps the words of a linked credit and drops its markup', () => {
        expect(attributionText('<a href="https://openstreetmap.org/copyright">© OpenStreetMap</a>')).toBe('© OpenStreetMap')
        expect(attributionText('<a href="https://github.com/protomaps/basemaps">Protomaps</a> © <a href="https://openstreetmap.org">OpenStreetMap</a>')).toBe(
            'Protomaps © OpenStreetMap',
        )
    })

    it('reads the character references credits are written with', () => {
        expect(attributionText('&copy; OpenMapTiles &amp; contributors')).toBe('© OpenMapTiles & contributors')
        expect(attributionText('&#169; one&nbsp;two &#xA9; &lt;three&gt; &quot;four&quot; &#39;five&#39;')).toBe('© one two © <three> "four" \'five\'')
    })

    it('leaves a reference it does not know as it was written', () => {
        expect(attributionText('Tiles &unknown; here')).toBe('Tiles &unknown; here')
    })

    it('runs its spaces together, as a page would show them', () => {
        expect(attributionText('  <b>Data</b>\n   from <i>OSM</i>  ')).toBe('Data from OSM')
    })

    it('keeps a less-than sign that starts no tag', () => {
        expect(attributionText('zoom < 15 > 3')).toBe('zoom < 15 > 3')
        expect(attributionText('a<!-- a note -->b')).toBe('ab')
    })
})

describe("a basemap credit as words and links, for the map's credit strip", () => {
    it('keeps each link with its address and the words between them', () => {
        expect(
            attributionParts(
                '<a href="https://www.mapbox.com/about/maps/" target="_blank">© Mapbox</a> <a href="https://www.openstreetmap.org/about/">© OpenStreetMap</a> <a class="mapbox-improve-map" href=\'https://www.mapbox.com/contribute/\'>Improve this map</a> © Maxar',
            ),
        ).toEqual([
            { text: '© Mapbox', href: 'https://www.mapbox.com/about/maps/' },
            { text: ' ' },
            { text: '© OpenStreetMap', href: 'https://www.openstreetmap.org/about/' },
            { text: ' ' },
            { text: 'Improve this map', href: 'https://www.mapbox.com/contribute/' },
            { text: ' © Maxar' },
        ])
    })

    it('reads character references in the words and in the address', () => {
        expect(attributionParts('&copy; <a href="https://example.com/a?x=1&amp;y=2">Tiles &amp; data</a>')).toEqual([
            { text: '© ' },
            { text: 'Tiles & data', href: 'https://example.com/a?x=1&y=2' },
        ])
    })

    it('keeps the words of a link to anywhere but a web address, without the link', () => {
        expect(attributionParts('<a href="javascript:alert(1)">© Somebody</a> and <a href="/about">us</a> and <a>them</a>')).toEqual([
            { text: '© Somebody and us and them' },
        ])
    })

    it('keeps the words inside other markup in a link, and drops the markup', () => {
        expect(attributionParts('<a href="https://example.com"><b>Bold</b> words</a><br/>after')).toEqual([
            { text: 'Bold words', href: 'https://example.com/' },
            { text: 'after' },
        ])
    })

    it('runs spaces together and trims the ends', () => {
        expect(attributionParts('  Data\n  from   <a href="https://example.com">OSM</a>  ')).toEqual([
            { text: 'Data from ' },
            { text: 'OSM', href: 'https://example.com/' },
        ])
    })

    it('has nothing to show for a credit of markup alone', () => {
        expect(attributionParts('  <span></span> ')).toEqual([])
    })
})

describe("the credits a map's sources ask for, each shown once", () => {
    it('drops a blank credit, a repeat, and one another credit already holds', () => {
        const streets = '<a href="https://www.mapbox.com/about/maps/">© Mapbox</a>'
        expect(uniqueCredits([streets, '  ', `${streets} © Maxar`, streets, 'Other'])).toEqual(['Other', `${streets} © Maxar`])
    })
})
