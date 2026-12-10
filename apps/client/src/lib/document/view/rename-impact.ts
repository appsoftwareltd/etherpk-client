/**
 * The words of the rename dialog's impact preview (`RenameImpact.svelte`) that depend on a count,
 * kept here so noun and verb agree with the count wherever the preview states it.
 */

export const documentsWord = (count: number): string => (count === 1 ? 'document' : 'documents')

/** How many documents link to the name being renamed: "1 document links", "3 documents link". */
export function documentsLinkPhrase(count: number): string {
    return `${count} ${count === 1 ? 'document links' : 'documents link'}`
}
