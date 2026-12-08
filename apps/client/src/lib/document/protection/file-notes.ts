/**
 * What EtherPK says about the files of a [[Protected Document]], in one place.
 *
 * Protection covers a document's text and never a file: an [[Asset]] is stored by the graph, not
 * inside the cipher fence, any document can link to it, and every member of the graph (and an
 * agent connected to it) can open it (ADR 0224). Someone looking at a padlock may reasonably
 * assume it covers the picture they are about to add, so this is said where they add one, and on
 * the locked card. One state has one wording: every surface takes its sentence from here.
 *
 * Pure: a backend in, a sentence out.
 */

import type { Backend } from '#lib/document/frontmatter/proposal.js'

/**
 * The whole sentence, for where there is room to read: the locked card, and the upload dialog
 * when it opens from a Protected Document.
 */
export function assetsNote(backend: Backend | null): string {
    if (backend === 'filesystem') {
        return 'Images and files attached to this document are not protected: they are saved as ordinary files in the graph folder, and a link to one from any other document shows it.'
    }
    if (backend === 'server') {
        return 'Images and files attached to this document are not protected by your passphrase: they are encrypted for the graph, so any member can open them, and a link to one from any other document shows it.'
    }
    return 'Images and files attached to this document are not protected, and a link to one from any other document shows it.'
}

/**
 * The short form, said after a file was added to a Protected Document by a route with no dialog to
 * say it on: a drop, a paste, a paste from a web page, a PDF's copy. It follows the line that says
 * what was added.
 */
export function addedFileNote(backend: Backend | null): string {
    if (backend === 'filesystem') return 'Files are not protected with this document: they are ordinary files in the graph folder.'
    if (backend === 'server') return 'Files are not protected with this document: any member of the graph can open them.'
    return 'Files are not protected with this document: a link to one from any other document shows it.'
}

/** An outcome line with the short note after it, as one notice. */
export function withAddedFileNote(outcome: string, backend: Backend | null): string {
    const said = outcome.trim()
    return said === '' ? addedFileNote(backend) : `${/[.!?]$/.test(said) ? said : `${said}.`} ${addedFileNote(backend)}`
}
