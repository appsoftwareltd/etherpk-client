/**
 * The graph's files as [[Search]] offers them in its Names group, after the documents: the files
 * whose names match what was typed, by the matching the [[Library]]'s own filter uses, with
 * Search's quote marks and minus words read as they are for the documents (`parseNameQuery`). Each
 * row carries its score, so the Names group holds its documents and its files to one rule.
 *
 * Listing a synced graph's files is a round trip, so one listing answers every keystroke of a
 * search, and is read again once it is a little old: a file added a moment ago is found, and a
 * person typing does not wait on the server for each letter.
 */
import { holdsWholeWords, parseNameQuery } from '#lib/document/name-match.js'
import { matchTermsScore, strongerMatchesOnly } from '#lib/document/view/augmentations/wikilink-complete-core.js'
import type { GraphFile } from '#lib/storage/graph-files.js'

import { FILE_KIND_LABELS, fileLabel, fileMatchKey, kindOfFile } from './library-file-list.js'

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
    /** How well its name matched (`matchTermsScore`). */
    score: number
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

/** The files whose names match `words`, best first, as rows. */
export function matchFileNames(files: readonly GraphFile[], words: string): FileNameRow[] {
    const query = parseNameQuery(words)
    // A file's name is read with its hyphens, underscores and dots as spaces, so the query is too.
    const key = fileMatchKey(query.key)
    if (key === '') return []
    const terms = query.terms.flatMap((term) => {
        const text = fileMatchKey(term.text)
        if (text === '') return []
        return term.phrase ? [{ text, phrase: true }] : text.split(' ').map((part) => ({ text: part, phrase: false }))
    })
    const excluded = query.excluded.map(fileMatchKey).filter((text) => text !== '')
    const rows: FileNameRow[] = []
    for (const file of files) {
        if (file.name === '') continue
        const label = fileLabel(file)
        const name = fileMatchKey(label)
        if (excluded.some((text) => holdsWholeWords(name, text))) continue
        const score = matchTermsScore(name, key, terms)
        if (score === null) continue
        rows.push({ label, target: file.ref, detail: FILE_KIND_LABELS[kindOfFile(file)].one, score })
    }
    return strongerMatchesOnly(rows, (row) => row.score).sort((a, b) => b.score - a.score || byName(a.label, b.label))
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
        return matchFileNames(await listing.files, words).slice(0, SEARCH_FILE_LIMIT)
    }
}
