/**
 * The folder to offer for a file the person opened (ADR 0234): the nearest folder above it that holds
 * an EtherPK graph or is a Local Mirror, or else the file's own folder. Only names are read, and the
 * mirror's small marker, and nothing is granted: the person says yes to that in a dialog of the main
 * process's own.
 */
import { readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { FOLDERS_LOOKED_ABOVE, type FileFolder, markedAs, MIRROR_MARKER_NAME, mirroredGraphName } from '@appsoftwareltd/etherpk-native-bridge'
import { folderName } from '../fs/grants.ts'
import { isInside } from '../fs/places.ts'

/** A marker is a few hundred bytes. A larger file is not read whole. */
const MARKER_READ_LIMIT = 64 * 1024

/** The folder to offer for the file at `path`, with where it is on disk. */
export interface OfferedFolder extends FileFolder {
    path: string
}

/** The folders from the file's own up to the root, nearest first. */
function foldersAbove(file: string): string[] {
    const dirs: string[] = []
    let dir = dirname(file)
    for (;;) {
        dirs.push(dir)
        const up = dirname(dir)
        if (up === dir) return dirs
        dir = up
    }
}

/** The names in `dir`'s `etherpk/` folder, or null when it has none or it cannot be read. */
async function namesInEtherpk(dir: string): Promise<string[] | null> {
    return readdir(join(dir, 'etherpk')).catch(() => null)
}

async function markerText(dir: string): Promise<string | null> {
    const text = await readFile(join(dir, 'etherpk', MIRROR_MARKER_NAME), 'utf8').catch(() => null)
    return text !== null && text.length <= MARKER_READ_LIMIT ? text : null
}

/**
 * The folder to offer for the file at `path`. The file's real path is used, so a link to a file in a
 * graph offers that graph, and the file is inside what is offered.
 */
export async function folderOfFile(path: string): Promise<OfferedFolder> {
    const file = await realpath(path)
    const dirs = foldersAbove(file)
    let found: { dir: string; kind: FileFolder['kind'] } = { dir: dirs[0], kind: 'folder' }
    for (const dir of dirs.slice(0, FOLDERS_LOOKED_ABOVE + 1)) {
        const kind = markedAs(await namesInEtherpk(dir))
        if (kind === null) continue
        found = { dir, kind }
        break
    }
    const graphName = found.kind === 'mirror' ? mirroredGraphName(await markerText(found.dir)) : null
    return { path: found.dir, name: folderName(found.dir), displayPath: found.dir, kind: found.kind, graphName }
}

/** The path of `file` inside `folder`, both real paths, as segments, or null when it is not below it. */
export function pathBelow(folder: string, file: string, platform: NodeJS.Platform = process.platform): string[] | null {
    if (!isInside(folder, file, platform) || folder === file) return null
    const separator = platform === 'win32' ? /[\\/]/ : sep
    return relative(folder, file).split(separator).map((name) => name.normalize('NFC'))
}

/** Folders of the system, never reached without the person's yes, nor anything inside them. */
export function systemFolders(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
    if (platform === 'win32') {
        const drive = env.SystemDrive ?? 'C:'
        return [env.SystemRoot ?? `${drive}\\Windows`, env.ProgramFiles ?? `${drive}\\Program Files`, env['ProgramFiles(x86)'] ?? `${drive}\\Program Files (x86)`, env.ProgramData ?? `${drive}\\ProgramData`]
    }
    if (platform === 'darwin') return ['/System', '/Library', '/Applications', '/private', '/usr', '/bin', '/sbin', '/etc', '/var']
    return ['/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/var', '/sys', '/proc', '/dev', '/boot', '/root', '/run', '/nix']
}

/**
 * Whether the folder of a file opened on its own may be reached without asking (ADR 0234): not a home
 * folder or anything holding one, not the top of a drive, not a folder of the system, and not a hidden
 * folder in a home (`~/.ssh`, `~/.config`), where keys and settings are kept. Such a folder waits for
 * the person's yes, as on Android.
 */
export function mayReach(dir: string, home: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): boolean {
    const separator = platform === 'win32' ? /[\\/]/ : /\//
    const trimmed = dir.replace(/[\\/]+$/, '')
    // The top of a drive, or of the disk.
    if (trimmed === '' || /^[A-Za-z]:$/.test(trimmed) || /^\\\\[^\\]+\\[^\\]+$/.test(trimmed)) return false
    if (isInside(dir, home, platform)) return false
    if (systemFolders(platform, env).some((system) => isInside(system, dir, platform))) return false
    if (isInside(home, dir, platform)) {
        const below = dir.slice(home.length).split(separator).filter(Boolean)
        if (below.some((name) => name.startsWith('.'))) return false
    }
    return true
}
