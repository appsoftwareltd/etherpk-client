/**
 * What an orphan scan says beside a PDF that nothing links to. A person can read such a PDF through a
 * Favourite or Recents, so it may be in use, and deleting it takes their annotations with it.
 */
export interface OrphanNotesInput {
    /** The Favourites' targets, without the extension a synced id's tab wears. */
    favourites: ReadonlySet<string>
    /** The hashes of the PDFs this person has annotations on. */
    annotatedHashes: readonly string[]
}

/** What a person keeps on a file that a delete of the file takes with it. */
export interface FileHoldings {
    /** This person has annotations on it. */
    annotated: boolean
    /** It is one of the graph's Favourites. */
    favourite: boolean
}

/** What a person keeps on one file. A folder's stored name holds the first 8 digits of the hash. */
export function fileHoldings(file: { id: string; contentHash?: string }, input: OrphanNotesInput): FileHoldings {
    const { contentHash } = file
    return {
        annotated: contentHash !== undefined && input.annotatedHashes.some((hash) => hash.startsWith(contentHash)),
        favourite: input.favourites.has(file.id),
    }
}

/** The note for one orphan, or undefined. */
export function orphanNote(orphan: { id: string; contentHash?: string }, input: OrphanNotesInput): string | undefined {
    const { annotated, favourite } = fileHoldings(orphan, input)
    if (annotated && favourite) return 'holds your annotations and is a Favourite'
    if (annotated) return 'holds your annotations'
    return favourite ? 'is a Favourite' : undefined
}
