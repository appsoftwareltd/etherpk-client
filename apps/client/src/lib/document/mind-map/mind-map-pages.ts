/**
 * Which pages are [[Mind Map]]s: those whose frontmatter says `mindmap: true` (ADR 0238). The index
 * answers it (`propertyMatch`); this keeps the answer for the moments that cannot wait for it, a
 * wikilink clicked, and creates a new map.
 */

import { conceptKey } from '../backlinks/backlink-index'
import type { RemoteGraphIndex } from '../index-worker/client'
import type { PropertyFilter } from '../search-query'
import { canCreateDocuments } from '../draft'
import { withFrontmatterPatch } from '../frontmatter/patch'
import type { DocumentStore } from '../types'
import { MIND_MAP_KEY } from './mind-map-kind'

export { MIND_MAP_KEY }

export const MIND_MAP_FILTER: PropertyFilter = { key: MIND_MAP_KEY, value: 'true', prefix: false, negated: false }

/** The Mind Maps of the open graph, by concept key, as the index last said. */
let known = new Set<string>()

/** Whether the page named `concept` is a Mind Map, as the index last said. */
export function isMindMapPage(concept: string): boolean {
    return known.has(conceptKey(concept))
}

/** The Mind Maps of the graph `index` serves, by name. */
export async function mindMapPages(index: Pick<RemoteGraphIndex, 'propertyMatch'>): Promise<string[]> {
    return (await index.propertyMatch([MIND_MAP_FILTER])).filter((match) => match.kind === 'page').map((match) => match.concept)
}

/**
 * Keep the answer for `isMindMapPage` while a graph is open: read now, and again once the index has
 * settled after a change. Returns the way to stop, which forgets the answer.
 */
export function watchMindMapPages(index: Pick<RemoteGraphIndex, 'propertyMatch' | 'onUpdated'>, settleMs = 300): () => void {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
        void mindMapPages(index).then(
            (names) => {
                if (!stopped) known = new Set(names.map(conceptKey))
            },
            // An index that cannot answer leaves the last answer: links then open what they opened before.
            () => {},
        )
    }
    read()
    const stop = index.onUpdated(() => {
        clearTimeout(timer)
        timer = setTimeout(read, settleMs)
    })
    return () => {
        stopped = true
        clearTimeout(timer)
        stop()
        known = new Set()
    }
}

/** Note a page as a Mind Map at once, as one just created is, before the index has read it. */
export function noteMindMapPage(concept: string): void {
    known = new Set(known).add(conceptKey(concept))
}

/**
 * Create a page named `name` as a Mind Map: `mindmap: true` in its frontmatter and `outline` as its
 * body, or its name as the first Node. Throws when the store cannot create pages, or a document of
 * that name exists.
 */
export async function createMindMap(store: DocumentStore, name: string, outline?: string): Promise<string> {
    if (!canCreateDocuments(store)) throw new Error('This graph cannot create a page.')
    const concept = await store.createPage(name.trim(), outline?.trim() ? outline : `- ${name.trim()}\n`)
    await store.whenReady?.(concept)
    const document = store.open(concept)
    const text = document.getText()
    const marked = withFrontmatterPatch(text, { [MIND_MAP_KEY]: true }, { addBlock: true })
    if (marked !== text) document.applyChange({ from: 0, to: text.length, insert: marked }, 'external')
    noteMindMapPage(concept)
    return concept
}
