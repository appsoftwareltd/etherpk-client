/**
 * A {@link FolderTreeAdapter} over the files opened on their own ([[Single File]]s): what EtherPK has
 * when files are opened from the device's file manager. A browser and Android hand over each file
 * alone, so it can be read and saved and nothing beside it can be reached.
 *
 * The desktop app also reaches the folder each file is in (`files.reach`, ADR 0234). That folder is a
 * directory at the top of this tree, named after it, with the file inside: the pictures beside the
 * file show, and the files it links to open, as in Typora. Its files can be written, and nothing can
 * be made, moved or removed there.
 *
 * Everything that needs the folder itself (a new file, a move, the hidden `.etherpk` folder) is
 * refused with a reason that says to open the folder.
 */
import { writeFileContents } from '../storage/fs/file-write'

import { type FileBytes, type FileStamp, type FolderTreeAdapter, notFound } from './folder-tree-adapter'

/** Why something beside the one file cannot be done. */
export class NeedsFolderError extends Error {
    constructor(what: string) {
        super(`Open the folder to ${what}. EtherPK was given this one file, not the folder it is in.`)
        this.name = 'NeedsFolderError'
    }
}

/** The one file, however it was given: by the browser or by an installed app's shell. */
export interface SingleFile {
    readonly name: string
    stat(): Promise<FileStamp>
    read(): Promise<FileBytes>
    write(bytes: Uint8Array<ArrayBuffer>, expected?: FileStamp): Promise<FileStamp>
}

/** A file the browser gave. */
export function browserSingleFile(handle: FileSystemFileHandle): SingleFile {
    const stat = async (): Promise<FileStamp> => {
        const file = await handle.getFile()
        return { lastModified: file.lastModified, size: file.size }
    }
    return {
        name: handle.name,
        stat,
        async read() {
            const file = await handle.getFile()
            return { bytes: new Uint8Array(await file.arrayBuffer()), lastModified: file.lastModified, size: file.size }
        },
        async write(bytes) {
            await writeFileContents(handle, bytes)
            return stat()
        },
    }
}

/** Files shown on their own, as a folder that holds them and nothing else. More can be added as they are opened. */
export interface SingleFilesAdapter extends FolderTreeAdapter {
    /** Add a file, and answer the name it has here: its own, or with a number when another file has that name. */
    add(file: SingleFile): string
    /**
     * Add the folder a file is in, reached by the desktop app, and answer its name here: the folder's
     * own, or with a number when another entry has that name. `readOnly` is a Local Mirror's.
     */
    addReach(name: string, folder: FolderTreeAdapter, readOnly: boolean): string
}

/** `notes.md`, or `notes (2).md` when that name is taken: two files of one name from two folders. */
export function freeName(name: string, taken: (name: string) => boolean): string {
    if (!taken(name)) return name
    const dot = name.lastIndexOf('.')
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    for (let number = 2; ; number++) {
        const candidate = `${stem} (${number})${extension}`
        if (!taken(candidate)) return candidate
    }
}

/** One file opened on its own. */
export function createSingleFileAdapter(file: SingleFile): FolderTreeAdapter {
    return createSingleFilesAdapter([file])
}

export function createSingleFilesAdapter(given: readonly SingleFile[]): SingleFilesAdapter {
    /** Each file by the name it has here. A name is compared as the disk would show it, composed. */
    const files = new Map<string, SingleFile>()
    /** Each reached folder by the name it has here. */
    const reaches = new Map<string, { folder: FolderTreeAdapter; readOnly: boolean }>()
    const taken = (name: string) => files.has(name) || reaches.has(name)
    const fileAt = (path: string) => files.get(path) ?? null
    /** The reached folder `path` is in, and the path inside it, or null for a path at the top. */
    const inReach = (path: string) => {
        const slash = path.indexOf('/')
        const top = slash === -1 ? path : path.slice(0, slash)
        const reach = reaches.get(top)
        return reach ? { ...reach, top, inside: slash === -1 ? '' : path.slice(slash + 1) } : null
    }
    const add = (file: SingleFile) => {
        const name = freeName(file.name.normalize('NFC'), taken)
        files.set(name, file)
        return name
    }
    for (const file of given) add(file)

    return {
        add,
        addReach(name, folder, readOnly) {
            const free = freeName(name.normalize('NFC'), taken)
            reaches.set(free, { folder, readOnly })
            return free
        },
        async list(dir) {
            const reach = inReach(dir)
            if (reach) return reach.folder.list(reach.inside)
            if (dir !== '') throw notFound(dir)
            return [...[...files.keys()].map((name) => ({ name, kind: 'file' as const })), ...[...reaches.keys()].map((name) => ({ name, kind: 'directory' as const }))]
        },
        async stat(path) {
            if (path === '') return { kind: 'directory' }
            const reach = inReach(path)
            if (reach) return reach.inside === '' ? { kind: 'directory' } : reach.folder.stat(reach.inside)
            const file = fileAt(path)
            return file ? { kind: 'file', ...(await file.stat()) } : null
        },
        async canonicalPath(path) {
            const reach = inReach(path)
            if (reach) {
                if (reach.inside === '') return reach.top
                const spelled = await reach.folder.canonicalPath(reach.inside)
                return spelled === null ? null : `${reach.top}/${spelled}`
            }
            return files.has(path) ? path : null
        },
        async read(path) {
            const reach = inReach(path)
            if (reach) return reach.folder.read(reach.inside)
            const file = fileAt(path)
            if (!file) throw notFound(path)
            return file.read()
        },
        async write(path, bytes, expected) {
            const reach = inReach(path)
            if (reach) {
                // A mirror's files are the synced graph's to write, and a file not there yet needs the folder.
                if (reach.readOnly) throw new DOMException('A Local Mirror is read-only.', 'NoModificationAllowedError')
                if ((await reach.folder.stat(reach.inside))?.kind !== 'file') throw new NeedsFolderError('add a file beside this one')
                return reach.folder.write(reach.inside, bytes, expected)
            }
            const file = fileAt(path)
            if (!file) throw new NeedsFolderError('add a file beside this one')
            // A file expected to be gone is one a Restore writes back. Neither a browser nor a shell can
            // write a file by its id only if nothing is there, so it is looked for first: one that came
            // back is refused as a moved file is, and the store reads and judges it again.
            if (expected === 'absent') {
                if (await present(file)) throw new DOMException('The file is there again.', 'NoModificationAllowedError')
                return file.write(bytes)
            }
            return file.write(bytes, expected)
        },
        async createDirectory(path) {
            const reach = inReach(path)
            if (path === '' || (reach && (reach.inside === '' || (await reach.folder.stat(reach.inside))?.kind === 'directory'))) return
            throw new NeedsFolderError('keep anything beside this file')
        },
        async remove() {
            throw new NeedsFolderError('delete a file')
        },
        async move() {
            throw new NeedsFolderError('rename or move a file')
        },
    }
}

async function present(file: SingleFile): Promise<boolean> {
    try {
        await file.stat()
        return true
    } catch (error) {
        if ((error as DOMException | null)?.name === 'NotFoundError') return false
        throw error
    }
}
