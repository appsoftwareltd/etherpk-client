/**
 * The graph's files as [[Search]] offers them in its Names group, after the documents: the files
 * whose names match what was typed, by the matching the [[Library]]'s own filter uses.
 *
 * Listing a synced graph's files is a round trip, so one listing answers every keystroke of a
 * search, and is read again once it is a little old: a file added a moment ago is found, and a
 * person typing does not wait on the server for each letter.
 */
import type { GraphFile } from '#lib/storage/graph-files.js'

import { FILE_KIND_LABELS, fileLabel, kindOfFile, listFiles } from './library-file-list.js'

/** The most files Search offers for one query. The Library's Files tab lists them all. */
export const SEARCH_FILE_LIMIT = 20
/** How long one listing answers before the files are listed again. */
const LISTING_LASTS_MS = 15_000

export interface FileNameRow {
    label: string
    /** The file's reference, which opens it. */
    target: string
    /** Its kind: "PDF", "Image". */
    detail: string
}

export function createFileNameSearch(list: () => Promise<GraphFile[]>, now: () => number = Date.now): (words: string) => Promise<FileNameRow[]> {
    let listing: { at: number; files: Promise<GraphFile[]> } | null = null
    return async (words) => {
        if (!listing || now() - listing.at > LISTING_LASTS_MS) {
            const mine = { at: now(), files: list() }
            listing = mine
            // A listing that failed is not kept: the next keystroke asks again.
            mine.files.catch(() => {
                if (listing === mine) listing = null
            })
        }
        const files = await listing.files
        return listFiles(files, null, { filter: words, kinds: new Set(), unusedOnly: false, sort: 'name' })
            .filter((file) => file.name !== '')
            .slice(0, SEARCH_FILE_LIMIT)
            .map((file) => ({ label: fileLabel(file), target: file.ref, detail: FILE_KIND_LABELS[kindOfFile(file)].one }))
    }
}
