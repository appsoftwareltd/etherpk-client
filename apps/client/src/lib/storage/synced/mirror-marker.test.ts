import { describe, expect, it } from 'vitest'

import { createMemoryTreeAdapter } from '#lib/plain/memory-tree-adapter.js'

import {
    MIRROR_MARKER_PATH,
    type FoundMirror,
    findMirrorMarker,
    markedMirrorRefusal,
    mirrorMarkerText,
    parseMirrorMarker,
} from './mirror-marker'

const GRAPH_ID = '6f1c2a3b-0000-4000-8000-00000000abcd'

function folder(seed: Record<string, string>) {
    return createMemoryTreeAdapter({ now: () => 1000, seed })
}

describe('the mirror marker, etherpk/mirror.json', () => {
    it('round-trips the graph id and name, and says in words what the folder is', () => {
        const text = mirrorMarkerText({ graphId: GRAPH_ID, name: 'Garden' })
        expect(parseMirrorMarker(text)).toEqual({ graphId: GRAPH_ID, name: 'Garden' })
        // Someone who opens the file by hand learns what it means without the docs.
        expect(JSON.parse(text).about).toMatch(/one-way copy/)
        expect(text.endsWith('\n')).toBe(true)
    })

    it('is written without a name when the graph name is not known yet', () => {
        expect(parseMirrorMarker(mirrorMarkerText({ graphId: GRAPH_ID }))).toEqual({ graphId: GRAPH_ID, name: null })
    })

    it('reads a file that is not a marker the mirror wrote as a marker of an unknown graph', () => {
        // The file sits where only the mirror writes it: a damaged one still marks a mirror, so the
        // folder is warned about rather than opened.
        expect(parseMirrorMarker('not json')).toEqual({ graphId: null, name: null })
        expect(parseMirrorMarker('{"graphId": 7}')).toEqual({ graphId: null, name: null })
    })
})

describe('findMirrorMarker', () => {
    it('finds a marker at the root of the chosen folder', async () => {
        const found = await findMirrorMarker(
            folder({ [MIRROR_MARKER_PATH]: mirrorMarkerText({ graphId: GRAPH_ID, name: 'Garden' }), 'pages/Kitchen.md': '- clean the oven' }),
        )
        expect(found).toEqual({ marker: { graphId: GRAPH_ID, name: 'Garden' }, relation: 'same' })
    })

    it('finds a mirror kept in one of the four folders a graph writes into', async () => {
        const found = await findMirrorMarker(folder({ [`pages/${MIRROR_MARKER_PATH}`]: mirrorMarkerText({ graphId: GRAPH_ID, name: 'Garden' }) }))
        expect(found).toEqual({ marker: { graphId: GRAPH_ID, name: 'Garden' }, relation: 'holds', subfolder: 'pages' })
    })

    it('finds nothing in an exported graph, which has etherpk/graph.json and no marker', async () => {
        expect(await findMirrorMarker(folder({ 'etherpk/graph.json': '{"name":"Garden"}', 'journals/2026-12-10.md': '- water the beans' }))).toBeNull()
    })

    it('finds nothing further down than a graph would write', async () => {
        expect(await findMirrorMarker(folder({ [`notes/${MIRROR_MARKER_PATH}`]: mirrorMarkerText({ graphId: GRAPH_ID }) }))).toBeNull()
        expect(await findMirrorMarker(folder({ [`pages/garden/${MIRROR_MARKER_PATH}`]: mirrorMarkerText({ graphId: GRAPH_ID }) }))).toBeNull()
    })

    it('takes a folder it cannot read as one with no marker', async () => {
        const unreadable = { list: () => Promise.reject(new Error('gone')), read: () => Promise.reject(new Error('gone')) }
        expect(await findMirrorMarker(unreadable)).toBeNull()
    })
})

describe('markedMirrorRefusal', () => {
    const same: FoundMirror = { marker: { graphId: GRAPH_ID, name: 'Garden' }, relation: 'same' }

    it('names the graph, says what happens to changes, and points to Import', () => {
        expect(markedMirrorRefusal('Garden Mirror', same)).toBe(
            '“Garden Mirror” is a mirror of the synced graph “Garden”, and EtherPK overwrites changes made in that folder each time the mirror runs. To edit a copy of these notes, import the folder into a new graph from the Graphs page.',
        )
    })

    it('says "a synced graph" when the marker carries no name', () => {
        expect(markedMirrorRefusal('Garden Mirror', { marker: { graphId: null, name: null }, relation: 'same' })).toMatch(
            /^“Garden Mirror” is a mirror of a synced graph, /,
        )
    })

    it('names the subfolder that is the mirror when the chosen folder holds one', () => {
        expect(markedMirrorRefusal('Notes', { marker: { graphId: GRAPH_ID, name: 'Garden' }, relation: 'holds', subfolder: 'pages' })).toBe(
            '“Notes/pages” is a mirror of the synced graph “Garden”. A graph in “Notes” would write into that mirror, where EtherPK overwrites changes each time the mirror runs. Choose another folder.',
        )
    })
})
