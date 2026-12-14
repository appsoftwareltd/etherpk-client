import { describe, expect, it } from 'vitest'

import { findMapBlocks, readMapBlock } from '#lib/document/mind-map/map-block.js'

import { appendChange, keepsMapBlocks } from './append-place'

const BLOCK = '```mindmap.map\n- {map: 1, layout: right}\n- {place: k3j9a, v: 2, px: 620, py: 240}\n```'
const SECOND = '```mindmap.map\n- {place: w9x3f, v: 1, px: 40, py: 80}\n```'

const applied = (text: string, change: { from: number; to: number; insert: string }) => text.slice(0, change.from) + change.insert + text.slice(change.to)

describe('where append_document writes', () => {
    it('writes at the end of a page with no Mind Map Block, on a line of its own that ends with a line break', () => {
        expect(applied('', appendChange('', '- Beans'))).toBe('- Beans\n')
        expect(applied('- Beans', appendChange('- Beans', '- Peas'))).toBe('- Beans\n- Peas\n')
        expect(applied('- Beans\n', appendChange('- Beans\n', '- Peas\n'))).toBe('- Beans\n- Peas\n')
    })

    it('writes above the blank line a Mind Map Block keeps above it', () => {
        const page = `- Beans ^k3j9a\n\n${BLOCK}`
        expect(applied(page, appendChange(page, '- Peas'))).toBe(`- Beans ^k3j9a\n- Peas\n\n${BLOCK}`)
    })

    /**
     * Every page shape against every text shape: no fast-check in this package, so the cases are
     * listed and crossed. Whatever the page and the text, the text's lines stand together above the
     * first block with one line break after them, and every line from the blank line above the block
     * to the end of the page is as it was.
     */
    it('leaves every Mind Map Block and all that follows as written, for each shape of page and text', () => {
        const above = ['', '- Beans ^k3j9a\n', '- Beans ^k3j9a\n\n', '- Beans ^k3j9a\n  - Peas\n\n\n', '- Shed\n\n```js\nrake()\n```\n', '- Shed\n  ```js\n  rake()\n  ```\n\n', 'Garden notes\n \n']
        const below = ['', '\n', '\n\n', `\n\n${SECOND}`, `\n\n${SECOND}\n`, '\n- Leeks under the block\n']
        const texts = ['- Carrots', '- Carrots\n', '- Carrots\n\n\n', '- Carrots\n  - Hoe', '  - Hoe', '- Carrots\n\n- Leeks', '- [ ] water the beans\n  ```js\n  rake()\n  ```', 'Plain words']
        let checked = 0
        for (const top of above) {
            for (const tail of below) {
                for (const text of texts) {
                    const page = `${top}${BLOCK}${tail}`
                    const lines = page.split('\n')
                    const change = appendChange(page, text)
                    const after = applied(page, change)
                    const afterLines = after.split('\n')
                    const first = findMapBlocks(lines)[0].start
                    const written = text.replace(/\n+$/, '').split('\n')
                    const where = `page ${JSON.stringify(page)} text ${JSON.stringify(text)}`

                    // A pure insert, of whole lines.
                    expect(change.to, where).toBe(change.from)
                    const shift = afterLines.length - lines.length
                    // The block and everything under it, as written, further down the page.
                    expect(afterLines.slice(first + shift), where).toEqual(lines.slice(first))
                    // One blank line above the block, and the text's own lines right above that.
                    expect(afterLines[first + shift - 1].trim(), where).toBe('')
                    expect(afterLines.slice(first + shift - 1 - written.length, first + shift - 1), where).toEqual(written)
                    // What stood above the text is untouched.
                    const keptAbove = first + shift - 1 - written.length
                    expect(afterLines.slice(0, keptAbove), where).toEqual(lines.slice(0, keptAbove))
                    // And the map reads the same records.
                    expect([...readMapBlock(afterLines)!.records], where).toEqual([...readMapBlock(lines)!.records])
                    expect(keepsMapBlocks(page, change), where).toBe(true)
                    checked++
                }
            }
        }
        expect(checked).toBe(above.length * below.length * texts.length)
    })

    it('says when a change leaves a Mind Map Block unread', () => {
        const page = `- Beans ^k3j9a\n\n${BLOCK}`
        // Four backticks with no closing line: the block's three do not end it, so the block is its text.
        const swallowing = appendChange(page, '- Carrots\n````\nrows')
        expect(findMapBlocks(applied(page, swallowing).split('\n'))).toEqual([])
        expect(keepsMapBlocks(page, swallowing)).toBe(false)
        // Three backticks left open are ended by the block's own opening line, which reads as before.
        expect(keepsMapBlocks(page, appendChange(page, '- Carrots\n```\nrows'))).toBe(true)
        // A page with no block has none to lose.
        expect(keepsMapBlocks('- Beans', appendChange('- Beans', '````\nrows'))).toBe(true)
    })
})
