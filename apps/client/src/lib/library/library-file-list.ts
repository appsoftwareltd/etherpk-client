/**
 * The rows of the [[Library]]'s Files tab: the graph's files, narrowed and put in order.
 *
 * Files are a flat list, with no folders or filing. A file is found by its name, by what kind of
 * file it is, by whether anything uses it, and by sorting on its name, its size, the day it was
 * added or how much uses it. Names match as [[Search]] matches document names, so one habit works
 * on every tab, and while a filter is typed the best match is first, whatever the sort.
 *
 * Pure: files and their usage in, rows out.
 */

import { nameMatchKey } from '#lib/document/name-match.js'
import { matchScore, strongerMatchesOnly } from '#lib/document/view/augmentations/wikilink-complete-core.js'
import { FILE_KINDS, type FileKind, type GraphFile, fileKindOf } from '#lib/storage/graph-files.js'

import { type FileUsage, isUnused, useCount } from './file-usage'

export type FileSort = 'newest' | 'oldest' | 'name' | 'largest' | 'most-used'

export const FILE_SORTS: readonly { id: FileSort; label: string }[] = [
    { id: 'newest', label: 'Newest first' },
    { id: 'oldest', label: 'Oldest first' },
    { id: 'name', label: 'Name' },
    { id: 'largest', label: 'Largest first' },
    { id: 'most-used', label: 'Most used first' },
]

/** What a kind is called on its toggle, and on a row. */
export const FILE_KIND_LABELS: Record<FileKind, { many: string; one: string }> = {
    image: { many: 'Images', one: 'Image' },
    pdf: { many: 'PDFs', one: 'PDF' },
    ebook: { many: 'EBooks', one: 'EBook' },
    video: { many: 'Video', one: 'Video' },
    audio: { many: 'Audio', one: 'Audio' },
    other: { many: 'Other', one: 'File' },
}

/**
 * A file name as the filter matches it. A stored name is often words joined by hyphens, underscores
 * and dots (`seed-catalogue-2027.pdf`), and a person types the words, so those read as spaces on
 * both sides before the match document names get (`nameMatchKey`).
 */
export function fileMatchKey(text: string): string {
    return nameMatchKey(text.replace(/[-_.]+/g, ' '))
}

/** The icon of each kind, from the Client's icon table: what a row shows until the file has a thumbnail. */
export const FILE_KIND_ICONS: Record<FileKind, string> = {
    image: 'image',
    pdf: 'pdf',
    ebook: 'book',
    video: 'file-video',
    audio: 'file-audio',
    other: 'file-other',
}

/** What to call a file: its name, or words that say this device could not read one. */
export function fileLabel(file: GraphFile): string {
    return file.name === '' ? 'A file with no name' : file.name
}

/** The kind of a listed file. One with no readable name is `other`: its reference still carries nothing to go by. */
export function kindOfFile(file: GraphFile): FileKind {
    return fileKindOf(file.name)
}

/** How many files there are of each kind, for the toggles. */
export function kindCounts(files: readonly GraphFile[]): Record<FileKind, number> {
    const counts = Object.fromEntries(FILE_KINDS.map((kind) => [kind, 0])) as Record<FileKind, number>
    for (const file of files) counts[kindOfFile(file)] += 1
    return counts
}

export interface FileListChoice {
    filter: string
    /** The kinds to show. Empty shows every kind. */
    kinds: ReadonlySet<FileKind>
    /** Show only the files nothing uses. Needs `usage`: without it no file is known to be unused. */
    unusedOnly: boolean
    sort: FileSort
}

const byName = (a: GraphFile, b: GraphFile) => fileLabel(a).localeCompare(fileLabel(b), undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id)

function ordered(files: GraphFile[], sort: FileSort, usage: FileUsage | null): GraphFile[] {
    // A file with no date sorts as the oldest, and one with no size as the smallest.
    const added = (file: GraphFile) => file.added ?? Number.NEGATIVE_INFINITY
    const size = (file: GraphFile) => file.size ?? -1
    if (sort === 'name') return files.sort(byName)
    if (sort === 'newest') return files.sort((a, b) => added(b) - added(a) || byName(a, b))
    if (sort === 'oldest') return files.sort((a, b) => added(a) - added(b) || byName(a, b))
    if (sort === 'largest') return files.sort((a, b) => size(b) - size(a) || byName(a, b))
    return files.sort((a, b) => (usage ? useCount(usage, b.id) - useCount(usage, a.id) : 0) || byName(a, b))
}

/** The files the tab lists for a choice. `usage` is null while the index is being built. */
export function listFiles(files: readonly GraphFile[], usage: FileUsage | null, choice: FileListChoice): GraphFile[] {
    const shown = files.filter(
        (file) => (choice.kinds.size === 0 || choice.kinds.has(kindOfFile(file))) && (!choice.unusedOnly || (usage !== null && isUnused(usage, file.id))),
    )
    const query = fileMatchKey(choice.filter)
    if (query === '') return ordered(shown, choice.sort, usage)
    const matches = shown
        .map((file) => ({ file, score: matchScore(fileMatchKey(fileLabel(file)), query) }))
        .filter((match): match is { file: GraphFile; score: number } => match.score !== null)
    // A file matched only by the starts of its words is listed only while no file holds the text.
    return strongerMatchesOnly(matches, (match) => match.score)
        .sort((a, b) => b.score - a.score || byName(a.file, b.file))
        .map((match) => match.file)
}

/** The stored bytes of some files, counting one with no known size as nothing. */
export function totalSize(files: readonly GraphFile[]): number {
    return files.reduce((sum, file) => sum + (file.size ?? 0), 0)
}

/** How many files nothing uses, or null while that is not known. */
export function unusedCount(files: readonly GraphFile[], usage: FileUsage | null): number | null {
    return usage === null ? null : files.filter((file) => isUnused(usage, file.id)).length
}
