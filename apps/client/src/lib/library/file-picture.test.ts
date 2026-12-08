import { describe, expect, it } from 'vitest'

import { ebookCoverName, fitWithin, hasFilePicture } from './file-picture'

const zipOf = (files: Record<string, string>) => ({ loadText: (name: string) => files[name] ?? null, has: (name: string) => name in files })
const container = (path: string) => `<?xml version="1.0"?><container><rootfiles><rootfile full-path="${path}" media-type="application/oebps-package+xml"/></rootfiles></container>`

describe('fitWithin', () => {
    it('scales the longest side down to the edge and keeps the shape', () => {
        expect(fitWithin(1600, 800, 320)).toEqual({ width: 320, height: 160 })
        expect(fitWithin(600, 1200, 320)).toEqual({ width: 160, height: 320 })
    })

    it('leaves a smaller picture at its own size', () => {
        expect(fitWithin(120, 80, 320)).toEqual({ width: 120, height: 80 })
    })

    it('keeps a very thin picture at least a pixel wide', () => {
        expect(fitWithin(4000, 2, 320)).toEqual({ width: 320, height: 1 })
    })

    it('answers no size for a picture with none', () => {
        expect(fitWithin(0, 0, 320)).toEqual({ width: 0, height: 0 })
        expect(fitWithin(Number.NaN, 10, 320)).toEqual({ width: 0, height: 0 })
    })
})

describe('hasFilePicture', () => {
    it('is true for the kinds a picture can be drawn for', () => {
        expect((['image', 'pdf', 'ebook', 'video', 'audio', 'other'] as const).filter(hasFilePicture)).toEqual(['image', 'pdf', 'ebook', 'video'])
    })
})

describe('ebookCoverName', () => {
    it('finds the item an EPUB 3 package marks as the cover image, beside the package', () => {
        const zip = zipOf({
            'META-INF/container.xml': container('OEBPS/content.opf'),
            'OEBPS/content.opf': `<package><manifest>
                <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
                <item id="img" href="images/front.jpg" media-type="image/jpeg" properties="cover-image"/>
            </manifest></package>`,
            'OEBPS/images/front.jpg': 'jpg',
        })
        expect(ebookCoverName(zip)).toBe('OEBPS/images/front.jpg')
    })

    it('finds the item an EPUB 2 cover meta names, whatever order the attributes are in', () => {
        const zip = zipOf({
            'META-INF/container.xml': container('content.opf'),
            'content.opf': `<package><metadata><meta content='cover-img' name='cover'/></metadata><manifest>
                <item media-type="image/png" href="front%20cover.png" id="cover-img"/>
            </manifest></package>`,
            'front cover.png': 'png',
        })
        expect(ebookCoverName(zip)).toBe('front cover.png')
    })

    it('reads a path that climbs out of the package folder and stays in the zip', () => {
        const zip = zipOf({
            'META-INF/container.xml': container('book/package/content.opf'),
            'book/package/content.opf': '<package><manifest><item id="c" href="../art/front.png" media-type="image/png" properties="cover-image"/></manifest></package>',
            'book/art/front.png': 'png',
        })
        expect(ebookCoverName(zip)).toBe('book/art/front.png')
    })

    it('answers null for a cover that is a page, a file the zip lacks, a path out of the zip, or no cover', () => {
        const withItem = (item: string, extra: Record<string, string> = {}) =>
            zipOf({ 'META-INF/container.xml': container('content.opf'), 'content.opf': `<package><metadata><meta name="cover" content="c"/></metadata><manifest>${item}</manifest></package>`, ...extra })
        expect(ebookCoverName(withItem('<item id="c" href="cover.xhtml" media-type="application/xhtml+xml"/>', { 'cover.xhtml': 'x' }))).toBeNull()
        expect(ebookCoverName(withItem('<item id="c" href="gone.png" media-type="image/png"/>'))).toBeNull()
        expect(ebookCoverName(withItem('<item id="c" href="../../front.png" media-type="image/png"/>'))).toBeNull()
        expect(ebookCoverName(withItem('<item id="other" href="front.png" media-type="image/png"/>', { 'front.png': 'png' }))).toBeNull()
        expect(ebookCoverName(zipOf({}))).toBeNull()
    })
})
