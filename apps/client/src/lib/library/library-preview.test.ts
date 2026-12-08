import { afterEach, describe, expect, it, vi } from 'vitest'

import type { GraphFile } from '#lib/storage/graph-files.js'

import { libraryPreview, type PreviewDeps } from './library-preview'

const file = (name: string): GraphFile => ({ id: name, ref: `../assets/${name}`, name })

function deps(overrides: Partial<PreviewDeps> = {}): PreviewDeps & { opened: string[]; downloaded: string[] } {
    const opened: string[] = []
    const downloaded: string[] = []
    return {
        opened,
        downloaded,
        resolve: async (f) => `blob:${f.id}`,
        picture: async () => new Blob(['picture']),
        canOpen: (f) => !f.name.endsWith('.txt'),
        open: (f) => opened.push(f.id),
        download: (f) => downloaded.push(f.id),
        ...overrides,
    }
}

afterEach(() => vi.unstubAllGlobals())

describe('libraryPreview', () => {
    it('shows an image as itself, in the order the list gave', async () => {
        const preview = libraryPreview([file('bean-rows.png'), file('pond.jpg')], deps())
        expect(preview.items.map((item) => item.name)).toEqual(['bean-rows.png', 'pond.jpg'])
        expect(await preview.items[0].load()).toBe('blob:bean-rows.png')
        expect(preview.items[0].media).toBeUndefined()
        expect(preview.items[0].caption).toBeUndefined()
    })

    it('plays a recording in the player, with its type', async () => {
        const [video, audio] = libraryPreview([file('planting.webm'), file('dawn-chorus.flac')], deps()).items
        expect(video.media).toEqual({ kind: 'video', type: 'video/webm' })
        expect(audio.media?.kind).toBe('audio')
        expect(await audio.load()).toBe('blob:dawn-chorus.flac')
    })

    it('shows a PDF_s first page and an EBook_s cover under a caption, drawing each once', async () => {
        const made: string[] = []
        const revoked: string[] = []
        vi.stubGlobal('URL', { createObjectURL: () => (made.push(`blob:picture-${made.length}`), made[made.length - 1]), revokeObjectURL: (url: string) => revoked.push(url) })
        const picture = vi.fn(async () => new Blob(['picture']))
        const preview = libraryPreview([file('seed-list.pdf'), file('the-vegetable-year.epub')], deps({ picture }))
        expect(preview.items.map((item) => item.caption)).toEqual(['The first page', 'The cover'])
        expect(await preview.items[0].load()).toBe('blob:picture-0')
        expect(await preview.items[0].load()).toBe('blob:picture-0')
        expect(picture).toHaveBeenCalledTimes(1)
        expect(picture).toHaveBeenCalledWith('pdf', 'blob:seed-list.pdf')
        preview.dispose()
        expect(revoked).toEqual(['blob:picture-0'])
    })

    it('answers no picture for a file that gives none, or that the graph cannot give', async () => {
        const noPicture = libraryPreview([file('seed-list.pdf')], deps({ picture: async () => null })).items[0]
        expect(await noPicture.load()).toBeNull()
        const gone = libraryPreview([file('seed-list.pdf')], deps({ resolve: async () => null })).items[0]
        expect(await gone.load()).toBeNull()
    })

    it('says a file of another kind cannot be shown, and never reads it', async () => {
        const resolve = vi.fn(async () => 'blob:x')
        const [item] = libraryPreview([file('pond-notes.txt')], deps({ resolve })).items
        expect(item.unsupported).toBe(true)
        expect(await item.load()).toBeNull()
        expect(resolve).not.toHaveBeenCalled()
    })

    it('offers Open in a new tab where a viewer can open the file, and Download for every file', () => {
        const d = deps()
        const [pdf, text] = libraryPreview([file('seed-list.pdf'), file('pond-notes.txt')], d).items
        expect(pdf.actions?.map((action) => action.label)).toEqual(['Open in a new tab', 'Download'])
        expect(text.actions?.map((action) => action.label)).toEqual(['Download'])
        pdf.actions?.[0].run()
        text.actions?.[0].run()
        expect(d.opened).toEqual(['seed-list.pdf'])
        expect(d.downloaded).toEqual(['pond-notes.txt'])
        // A download leaves the Lightbox open. Opening a tab closes it.
        expect(pdf.actions?.map((action) => action.stays ?? false)).toEqual([false, true])
    })
})
