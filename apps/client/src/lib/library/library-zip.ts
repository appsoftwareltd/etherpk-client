/**
 * Several of the [[Library]]'s files as one .zip, built on this device: what Download does for
 * more than one ticked file, so a browser saves one file and asks once.
 *
 * The files are stored in the zip as they are, not compressed: pictures, PDFs and recordings are
 * compressed already, and deflating them again costs time for nothing. Two files may share a
 * name, on a synced graph, so each entry's name is made its own.
 */
import { zipSync } from 'fflate'

import { splitNameExt } from '#lib/storage/fs/asset-store.js'

/** The most the files of one download may hold together. They are all in memory while the zip is built. */
export const MAX_ZIP_BYTES = 1024 * 1024 * 1024

/**
 * A name for each file inside the zip, in the order given: its own name, with a number added
 * before the extension where an earlier file took it (`plan.pdf`, `plan (2).pdf`). Names are
 * compared ignoring case, as the file systems a zip is opened on compare them, and a path
 * separator in a name becomes a hyphen so no entry lands in a folder.
 */
export function zipEntryNames(names: readonly string[]): string[] {
    const taken = new Set<string>()
    return names.map((given) => {
        const name = given.replace(/[/\\]/g, '-').trim() || 'file'
        const { stem, ext } = splitNameExt(name)
        let candidate = name
        for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) candidate = ext ? `${stem} (${n}).${ext}` : `${stem} (${n})`
        taken.add(candidate.toLowerCase())
        return candidate
    })
}

/** The zip holding `files`, each under a name of its own. */
export function zipFiles(files: readonly { name: string; bytes: Uint8Array }[]): Blob {
    const names = zipEntryNames(files.map((file) => file.name))
    const zipped = zipSync(Object.fromEntries(files.map((file, at) => [names[at], file.bytes])), { level: 0 })
    return new Blob([zipped as BlobPart], { type: 'application/zip' })
}

/** A file of a download that the graph could not give: the download stops, and the file is named. */
export class FileNotRead extends Error {
    readonly file: string
    constructor(file: string) {
        super(`${file} could not be read`)
        this.file = file
    }
}
