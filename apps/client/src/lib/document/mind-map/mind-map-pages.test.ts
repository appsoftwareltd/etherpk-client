import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DocumentStore, EditorDocument, TextChange } from '../types'
import { createMindMap, isMindMapPage, MIND_MAP_FILTER, watchMindMapPages } from './mind-map-pages'

/** An index that answers `propertyMatch` from a list, and lets the test say it has changed. */
function fakeIndex(pages: string[]) {
    const listeners: ((update: never) => void)[] = []
    return {
        pages,
        propertyMatch: vi.fn(async () => pages.map((concept) => ({ concept, kind: 'page' as const, properties: [{ key: 'mindmap', value: 'true' }] }))),
        onUpdated(listener: (update: never) => void) {
            listeners.push(listener)
            return () => {
                listeners.splice(listeners.indexOf(listener), 1)
            }
        },
        changed: () => listeners.forEach((listener) => listener(undefined as never)),
    }
}

let stop: (() => void) | undefined
afterEach(() => {
    stop?.()
    vi.useRealTimers()
})

describe('which pages are Mind Maps', () => {
    it('are the pages the index finds with mindmap: true, by any case of their name', async () => {
        const index = fakeIndex(['Garden plan'])
        stop = watchMindMapPages(index)
        await vi.waitFor(() => expect(isMindMapPage('garden PLAN')).toBe(true))
        expect(index.propertyMatch).toHaveBeenCalledWith([MIND_MAP_FILTER])
        expect(isMindMapPage('Kitchen')).toBe(false)
    })

    it('are read again once the index settles after a change, and forgotten when the graph closes', async () => {
        vi.useFakeTimers()
        const index = fakeIndex([])
        stop = watchMindMapPages(index, 50)
        index.pages.push('Kitchen')
        index.changed()
        index.changed()
        await vi.advanceTimersByTimeAsync(60)
        expect(index.propertyMatch).toHaveBeenCalledTimes(2)
        expect(isMindMapPage('Kitchen')).toBe(true)
        stop()
        stop = undefined
        expect(isMindMapPage('Kitchen')).toBe(false)
    })
})

describe('creating a Mind Map', () => {
    it('writes the name as the first Node, under frontmatter that marks the page', async () => {
        let text = ''
        const document: EditorDocument = {
            id: 'Shed',
            getText: () => text,
            applyChange: (change: TextChange) => {
                text = text.slice(0, change.from) + change.insert + text.slice(change.to)
            },
            subscribe: () => () => {},
        } as unknown as EditorDocument
        const store = {
            open: () => document,
            createPage: async (title: string, body = '') => {
                text = body
                return title
            },
            createJournal: async (date: string) => date,
        } as unknown as DocumentStore
        expect(await createMindMap(store, ' Shed ')).toBe('Shed')
        expect(text).toBe('---\nmindmap: true\n---\n- Shed\n')
        expect(isMindMapPage('shed')).toBe(true)
    })
})
