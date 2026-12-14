/** The open folder's probe, read through its handle: what the Git Bridge's folders are compared with. */
import { type FolderProbe, probeFolder } from '@appsoftwareltd/etherpk-shared/git-bridge'

export function probeHandle(handle: FileSystemDirectoryHandle): Promise<FolderProbe> {
    return probeFolder({
        async entries() {
            const out: Array<{ name: string; kind: 'file' | 'directory'; size: number }> = []
            for await (const [name, entry] of handle.entries()) {
                out.push({ name, kind: entry.kind, size: entry.kind === 'file' ? (await (entry as FileSystemFileHandle).getFile()).size : 0 })
            }
            return out
        },
        async read(name) {
            return new Uint8Array(await (await (await handle.getFileHandle(name)).getFile()).arrayBuffer())
        },
    })
}

/** What the file at `path` (names joined by `/`, from the top of the folder) holds, or null when it is not there. */
export async function readThroughHandle(handle: FileSystemDirectoryHandle, path: string): Promise<string | null> {
    const names = path.split('/')
    try {
        let at = handle
        for (const name of names.slice(0, -1)) at = await at.getDirectoryHandle(name)
        return await (await (await at.getFileHandle(names[names.length - 1])).getFile()).text()
    } catch (error) {
        if (error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')) return null
        throw error
    }
}
