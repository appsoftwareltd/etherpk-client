import { describe, expect, it } from 'vitest'

import { conceptKey } from '#lib/storage/index.js'
import type { DocumentIdentity, DocumentText } from '#lib/storage/synced/server-document-store.js'

import { protectedIdentities } from './protected-copy'

const SEALED = '```etherpk-cipher\nc2VhbGVk\n```'

function store(docs: Array<DocumentIdentity & DocumentText>) {
    const reads: string[][] = []
    return {
        reads,
        listIdentities: () => docs.map(({ docId, kind, concept, aliases }) => ({ docId, kind, concept, aliases })),
        async readTexts(docIds: readonly string[]) {
            reads.push([...docIds])
            return new Map(docIds.map((docId) => {
                const doc = docs.find((entry) => entry.docId === docId)!
                return [docId, { text: doc.text, settled: doc.settled }] as const
            }))
        },
    }
}

const page = (docId: string, concept: string, text: string, settled = true): DocumentIdentity & DocumentText => ({
    docId,
    kind: 'page',
    concept,
    aliases: [],
    text,
    settled,
})

const flag = (concept: string, kind: 'page' | 'alias' = 'page') => ({ key: conceptKey(concept), kind, protected: true as const })

describe('which documents a copy would exclude as protected (ADR 0216)', () => {
    it('reads only the pages the index flags, and keeps those whose whole body is one cipher fence', async () => {
        const graph = store([
            page('p1', 'Garden', 'beans\n'),
            page('p2', 'Cellar', SEALED),
            // A fence below other text is ordinary markdown, not protection (ADR 0060).
            page('p3', 'Shed', `tools\n\n${SEALED}\n`),
        ])
        const found = await protectedIdentities(graph, [flag('Cellar'), flag('Shed'), { key: conceptKey('Garden'), kind: 'page' }])
        expect(found.map((identity) => identity.concept)).toEqual(['Cellar'])
        expect(graph.reads).toEqual([['p2', 'p3']])
    })

    it('reads nothing when the index flags no page', async () => {
        const graph = store([page('p1', 'Garden', 'beans\n')])
        expect(await protectedIdentities(graph, [{ key: conceptKey('Garden'), kind: 'page' }])).toEqual([])
        expect(graph.reads).toEqual([])
    })

    it('leaves out a page whose text cannot be confirmed, and an alias row', async () => {
        const graph = store([page('p1', 'Cellar', SEALED, false), page('p2', 'Vault', 'plain\n')])
        expect(await protectedIdentities(graph, [flag('Cellar'), flag('Vault', 'alias')])).toEqual([])
    })
})
