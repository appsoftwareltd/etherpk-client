/**
 * The file a [[Local Mirror]] leaves in its folder to say what the folder is: `etherpk/mirror.json`,
 * holding the mirrored graph's id and name (ADR 0008).
 *
 * A mirror is one-way. Each full pass puts every document file back to the graph's text and
 * deletes Markdown files the graph does not have, so a folder graph opened over a mirror's folder
 * loses its edits on that pass. A browser that set the mirror up knows the folder by its handle
 * (`mirror-takeover.ts`), but another browser, another device, or the same browser after its site
 * data was cleared knows nothing of it, and before this file it opened the folder as a folder graph
 * without a word. The marker travels with the folder, so any EtherPK that is given the folder can
 * tell.
 *
 * `etherpk/graph.json` cannot serve: an [[Export]] carries one too, and an export is meant to be
 * opened as a folder graph. The export runs the same mirror code into a zip without a marker, so
 * only a live mirror writes this file, and Stop mirroring removes it.
 *
 * The file holds nothing secret: the graph's id is a random identifier, and its name is already
 * in `etherpk/graph.json` beside it.
 */
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'

/** The marker's name inside `etherpk/`. */
export const MIRROR_MARKER_FILE = 'mirror.json'
/** Its path from the root of a mirror's folder. */
export const MIRROR_MARKER_PATH = `etherpk/${MIRROR_MARKER_FILE}`

/** What `kind` says in a marker, so the file is recognised by its content as well as its name. */
const MARKER_KIND = 'etherpk-local-mirror'

/** The folders a graph writes into, where a graph opened one level up would write over a mirror. */
const MANAGED = ['journals', 'pages', 'assets', 'etherpk']

/** What a marker says. Either field is null when the file does not say it. */
export interface MirrorMarker {
    graphId: string | null
    name: string | null
}

/**
 * A marker found from a chosen folder: in the folder itself (`same`), or in one of the four
 * folders a graph writes into (`holds`, with that `subfolder`), where a graph opened over the
 * chosen folder would write into the mirror.
 */
export type FoundMirror = { marker: MirrorMarker } & ({ relation: 'same' } | { relation: 'holds'; subfolder: string })

/**
 * The marker's text. `about` is for a person who opens the file by hand: nothing reads it back.
 * Written once per pass when it changed, so the bytes are stable for a folder kept under git.
 */
export function mirrorMarkerText(marker: { graphId: string; name?: string | null }): string {
    const body = {
        kind: MARKER_KIND,
        version: 1,
        graphId: marker.graphId,
        ...(marker.name ? { graphName: marker.name } : {}),
        about: 'EtherPK writes this folder as a one-way copy of a synced graph, its Local Mirror. EtherPK overwrites changes made here each time the mirror runs. Import the folder into a new graph to edit a copy of these notes.',
    }
    return `${JSON.stringify(body, null, 2)}\n`
}

/**
 * What a marker file says. A file at the marker's path that cannot be read as one still marks a
 * mirror, of a graph this cannot name: only the mirror writes there, and a damaged marker is a
 * reason to warn, never one to open the folder as if it were not there.
 */
export function parseMirrorMarker(text: string): MirrorMarker {
    try {
        const value = JSON.parse(text) as Record<string, unknown> | null
        if (typeof value !== 'object' || value === null) return { graphId: null, name: null }
        const graphId = typeof value.graphId === 'string' && value.graphId !== '' ? value.graphId : null
        const name = typeof value.graphName === 'string' && value.graphName !== '' ? value.graphName : null
        return { graphId, name }
    } catch {
        return { graphId: null, name: null }
    }
}

/** The read half of a folder, as `FolderTreeAdapter` has it: paths from the folder's root. */
export interface MarkerReader {
    list(dir: string): Promise<{ name: string; kind: 'file' | 'directory' }[]>
    read(path: string): Promise<{ bytes: Uint8Array }>
}

/** The marker at `path`, or null when there is none there or it cannot be read. */
async function markerAt(folder: MarkerReader, path: string): Promise<MirrorMarker | null> {
    try {
        return parseMirrorMarker(new TextDecoder().decode((await folder.read(path)).bytes))
    } catch {
        return null
    }
}

/**
 * Look for a mirror's marker from a chosen folder, without changing anything: at its root, then in
 * each of the four folders a graph writes into. Nothing further down is looked at, as
 * `findFolderOwner` looks no further for a folder this device knows: a graph opened over the chosen
 * folder writes into those four and no deeper.
 */
export async function findMirrorMarker(folder: MarkerReader): Promise<FoundMirror | null> {
    const own = await markerAt(folder, MIRROR_MARKER_PATH)
    if (own) return { marker: own, relation: 'same' }
    let entries: { name: string; kind: 'file' | 'directory' }[]
    try {
        entries = await folder.list('')
    } catch {
        return null
    }
    for (const entry of entries) {
        if (entry.kind !== 'directory' || !MANAGED.includes(entry.name.toLowerCase())) continue
        const held = await markerAt(folder, `${entry.name}/${MIRROR_MARKER_PATH}`)
        if (held) return { marker: held, relation: 'holds', subfolder: entry.name }
    }
    return null
}

/** `the synced graph “Garden”`, or `a synced graph` when the marker carries no name. */
export function syncedGraphPhrase(marker: MirrorMarker): string {
    return marker.name ? `the synced graph “${marker.name}”` : 'a synced graph'
}

/**
 * Why a folder with a mirror's marker is not opened as a graph or a Plain Folder, for the places
 * that answer in a line of text: a link to a folder graph, a file's folder, a folder chosen again.
 * The Graphs page asks in a dialog instead, and offers Import there.
 */
export function markedMirrorRefusal(folder: string, found: FoundMirror): string {
    const graph = syncedGraphPhrase(found.marker)
    if (found.relation === 'same') {
        return `“${folder}” is a mirror of ${graph}, and EtherPK overwrites changes made in that folder each time the mirror runs. To edit a copy of these notes, import the folder into a new graph from the Graphs page.`
    }
    return `“${folder}/${found.subfolder}” is a mirror of ${graph}. A graph in “${folder}” would write into that mirror, where EtherPK overwrites changes each time the mirror runs. Choose another folder.`
}

/**
 * Take the marker out of a folder the mirror has stopped writing, so the folder opens as a folder
 * graph again. A folder that is no longer there has nothing to take out.
 */
export async function removeMirrorMarker(adapter: Pick<DirectoryAdapter, 'remove'>): Promise<void> {
    try {
        await adapter.remove('etherpk', MIRROR_MARKER_FILE)
    } catch (error) {
        if ((error as DOMException | null)?.name === 'NotFoundError') return
        throw error
    }
}
