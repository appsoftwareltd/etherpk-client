import { describe, expect, it } from 'vitest'

import vectorsFile from '../test-vectors/extension-frame-pages.json' with { type: 'json' }
import { checkedFramePage, checkedRelease, ExtensionFramePages, framePageRelease } from './extension-frame-pages'

interface Vectors {
    put: { note: string; args: Record<string, unknown>; kept: boolean }[]
    paths: { path: string; release: { id: string; key: string } | null }[]
}
const vectors = vectorsFile as unknown as Vectors

describe('checkedFramePage', () => {
    for (const vector of vectors.put) {
        it(`${vector.kept ? 'keeps' : 'refuses'}: ${vector.note}`, () => {
            expect(checkedFramePage(vector.args) !== null).toBe(vector.kept)
        })
    }
})

describe('framePageRelease', () => {
    for (const vector of vectors.paths) {
        it(vector.path, () => {
            expect(framePageRelease(vector.path)).toEqual(vector.release)
        })
    }
})

describe('ExtensionFramePages', () => {
    const kept = vectors.put.find((vector) => vector.kept)!.args
    const page = checkedFramePage(kept)!

    it('answers the frame page’s address with what was put, and nothing once it is removed', () => {
        const pages = new ExtensionFramePages()
        const path = `/__etherpk-extension/${page.id}/${page.key}/frame.html`
        expect(pages.answerFor({ method: 'GET', path })).toBeNull()
        pages.put(page)
        expect(pages.answerFor({ method: 'GET', path })).toEqual(page)
        expect(pages.answerFor({ method: 'HEAD', path })).toEqual(page)
        expect(pages.answerFor({ method: 'POST', path })).toBeNull()
        expect(pages.answerFor({ method: 'GET', path: `/__etherpk-extension/${page.id}/other/frame.html` })).toBeNull()
        pages.remove(checkedRelease({ id: page.id, key: page.key })!)
        expect(pages.answerFor({ method: 'GET', path })).toBeNull()
        expect(pages.size).toBe(0)
    })

    it('keeps one page for each release, the last one put', () => {
        const pages = new ExtensionFramePages()
        pages.put(page)
        pages.put({ ...page, page: '<!doctype html><title>Again</title>' })
        expect(pages.size).toBe(1)
        expect(pages.answerFor({ method: 'GET', path: `/__etherpk-extension/${page.id}/${page.key}/frame.html` })?.page).toBe('<!doctype html><title>Again</title>')
    })
})
