/**
 * Where a file opened from the device already is, among the folders this device has open: a
 * [[Plain Folder]] or a [[Folder Graph]] (ADR 0234). The shell says whether the file is inside each
 * one (`files.relation`), so the Client opens the file there, with its pictures and links, instead of
 * on its own.
 */
import type { NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'

import { fileStem } from '#lib/storage/fs/identity.js'

import type { NativeFileRef } from './file-ref'
import { isNativeFolder } from './folder-ref'

/** A folder this device keeps, as its registry has it. */
export interface KeptFolder<Record> {
    record: Record
    handle: unknown
}

export type KnownPlace<Plain, Graph> =
    | { kind: 'plain'; folder: Plain; path: string }
    | { kind: 'graph'; graph: Graph; path: string }

/**
 * The first folder that holds the file: a graph before a Plain Folder, because a Plain Folder that
 * holds a graph's folder shows that graph's files read-only (plain-path.ts, `directoryHolding`).
 */
export async function knownPlaceOf<Plain, Graph>(
    file: NativeFileRef,
    folders: { graphs: readonly KeptFolder<Graph>[]; plain: readonly KeptFolder<Plain>[] },
    bridge: Pick<NativeBridge, 'call'>,
): Promise<KnownPlace<Plain, Graph> | null> {
    const inside = async (handle: unknown): Promise<string | null> => {
        if (!isNativeFolder(handle)) return null
        try {
            const { path } = await bridge.call('files.relation', { file: file.nativeId, folder: handle.nativeId })
            return path === null ? null : path.map((name) => name.normalize('NFC')).join('/')
        } catch (error) {
            // A folder that has gone, or whose permission was taken back, holds nothing now.
            console.warn('[native] a kept folder could not be compared with an opened file', error)
            return null
        }
    }
    for (const { record, handle } of folders.graphs) {
        const path = await inside(handle)
        if (path !== null) return { kind: 'graph', graph: record, path }
    }
    for (const { record, handle } of folders.plain) {
        const path = await inside(handle)
        if (path !== null) return { kind: 'plain', folder: record, path }
    }
    return null
}

/**
 * The document a file of a graph's folder is, by its place: a page in `pages/`, a journal entry in
 * `journals/`. Null for any other file, which opens the graph itself.
 */
export function conceptOfGraphFile(path: string): string | null {
    const found = /^(pages|journals)\/([^/]+\.md)$/i.exec(path)
    return found ? fileStem(found[2]) : null
}
