/**
 * A document's body as a [[Published Site]] reads it: what a page is rendered from, and what the
 * site's own backlink index quotes in another page's Linked references (`resolve.ts`), so the two
 * never differ.
 */

import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'

import { WRITTEN_ID } from '../mind-map/written-id'
import { isBulletLine } from '../outliner'
import type { PublishDocument } from './types'

/**
 * `body`, the text under a document's Frontmatter `data`, as the site reads it. On a [[Mind Map]]
 * (`mindmap: true`) the written ids its bullets carry (` ^k3j9a`, ADR 0238) are the map's, not the
 * page's words, and are left out. Each line stays where it was.
 */
export function publishedBody(data: Readonly<Record<string, unknown>>, body: string): string {
    if (data.mindmap !== true) return body
    return body
        .split('\n')
        .map((line) => (isBulletLine(line) ? line.replace(WRITTEN_ID, '') : line))
        .join('\n')
}

/** A document's text without its frontmatter, as the site reads it ({@link publishedBody}). */
export function bodyOf(doc: PublishDocument): string {
    const { data, body } = parseFrontmatter(doc.text)
    return publishedBody(data, body)
}
