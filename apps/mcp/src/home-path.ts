/**
 * A path as it was typed, with a first part of `~` read as the home folder.
 *
 * A shell does that for a bare path and leaves a path in double quotes as it is, and the commands
 * EtherPK shows have the path in quotes, for a name with a space in it. An agent's settings file
 * is read by no shell at all. So every path the Headless Client is given on its command line goes
 * through here: the Git Bridge's folders (git-bridge/folders.ts) and the options of the other
 * commands (cli-options.ts).
 *
 * `~sam` and a `~` further along are names like any other, and a folder named `~` is written `./~`.
 * Loads nothing but Node's own modules, so the Git Bridge may use it (entry-point.test.ts).
 */
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

export function homePath(path: string, home: string = homedir()): string {
    if (path === '~') return home
    return path.startsWith('~/') || path.startsWith(`~${sep}`) ? join(home, path.slice(2)) : path
}
