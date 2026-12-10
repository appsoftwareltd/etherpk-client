/**
 * Refuse to serve or publish a [[Local Mirror]]'s folder as a graph folder (ADR 0231).
 *
 * A Local Mirror is a one-way copy of a synced graph that EtherPK writes into a folder. Each pass
 * puts every document file back to the graph's text and deletes pages the graph does not have, so
 * an agent's edits through `serve --folder` on that folder would be lost, and the folder-graph
 * section this process writes into `AGENTS.md` would replace the mirror's note to agents. The
 * mirror marks its folder with `etherpk/mirror.json`; the EtherPK app refuses to open a marked
 * folder as a folder graph, and this does the same for the Headless Client. The way to work on
 * those notes is the synced graph itself, which the marker names.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { findMirrorMarker, type MarkerReader, syncedGraphPhrase } from '#lib/storage/synced/mirror-marker.js'

/** The marker reader over a real directory: paths from `root`, `''` for the root itself. */
function nodeMarkerReader(root: string): MarkerReader {
    return {
        async list(dir) {
            const entries = await readdir(join(root, dir), { withFileTypes: true })
            return entries
                .filter((entry) => entry.isFile() || entry.isDirectory())
                .map((entry) => ({ name: entry.name, kind: entry.isDirectory() ? ('directory' as const) : ('file' as const) }))
        },
        async read(path) {
            return { bytes: new Uint8Array(await readFile(join(root, path))) }
        },
    }
}

/**
 * Why `root` is not served as a graph folder, or null when it may be: it is a Local Mirror's
 * folder, or holds one in a folder a graph writes into. `cmd` is how the person runs this program.
 */
export async function mirrorFolderRefusal(root: string, cmd: string): Promise<string | null> {
    const found = await findMirrorMarker(nodeMarkerReader(root))
    if (!found) return null
    const graph = syncedGraphPhrase(found.marker)
    if (found.relation === 'holds') {
        return `${join(root, found.subfolder)} is a Local Mirror of ${graph}. A graph served from ${root} would write into that mirror, where EtherPK overwrites changes each time the mirror runs. Serve another folder.`
    }
    const serve = found.marker.graphId
        ? `Serve the synced graph instead: ${cmd} serve --graph ${found.marker.graphId}.`
        : `Serve the synced graph instead, with ${cmd} serve --graph <id or name>.`
    return `${root} is a Local Mirror of ${graph}. EtherPK overwrites changes made in this folder each time the mirror runs. ${serve} To edit a copy of these notes, import the folder into a new graph in EtherPK.`
}
