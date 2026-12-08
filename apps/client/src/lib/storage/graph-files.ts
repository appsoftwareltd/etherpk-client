/**
 * A [[Knowledge Graph]]'s [[Asset]]s as a flat list: what the [[Library]]'s Files tab shows and
 * what the [[Headless Client]]'s `list_assets` answers from.
 *
 * Both backends can enumerate their assets without reading a document: a folder lists its
 * `assets/` directory, and a synced graph asks the Sync Server, which holds each asset's sealed
 * metadata. Which documents reference a file is a separate question, answered by the index
 * (`assetUsage`), so a file nothing references is listed like any other.
 *
 * This module is the shape and the pure helpers. The two listings are `fs/folder-files.ts` and
 * `synced/server-files.ts`.
 */

import { isReaderFile } from '#lib/document/reader-file.js'

import { isImageExt, mediaKindOfExt, splitNameExt } from './fs/asset-store'

/** One [[Asset]] of a graph, as a listing names it. */
export interface GraphFile {
    /**
     * The Asset's identity on its backend: the file name on a folder graph, the random asset id on
     * a synced graph. It is what references are counted by and what a delete takes.
     */
    id: string
    /** A reference that names it, as a document writes one: `../assets/<file>`. */
    ref: string
    /**
     * The name a person sees, with its extension (`seed-list.pdf`): the name the file was added
     * under on a synced graph, the file's name without its content hash on a folder. Empty when a
     * synced graph's metadata could not be read on this device.
     */
    name: string
    /** The stored bytes, where the backend says. */
    size?: number
    /** When the file was added, in milliseconds: the server's time on a synced graph, the file's modified time on a folder. */
    added?: number
    /** The SHA-256 of the stored bytes, where it is known without reading them. */
    hash?: string
    /** A synced graph's file whose thumbnail the Sync Server holds (ADR 0226). */
    hasThumbnail?: boolean
}

/** What a file is, for a filter and an icon. Decided by the extension, as the viewers are chosen. */
export type FileKind = 'image' | 'pdf' | 'ebook' | 'video' | 'audio' | 'other'

export const FILE_KINDS: readonly FileKind[] = ['image', 'pdf', 'ebook', 'video', 'audio', 'other']

/** The kind of a file, by its name's extension. A name with none is `other`. */
export function fileKindOf(name: string): FileKind {
    const { ext } = splitNameExt(name)
    if (ext === '') return 'other'
    if (isImageExt(ext)) return 'image'
    if (isReaderFile(name)) return ext.toLowerCase() === 'pdf' ? 'pdf' : 'ebook'
    return mediaKindOfExt(ext) ?? 'other'
}
