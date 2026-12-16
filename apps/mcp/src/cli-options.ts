/**
 * The flags the `etherpk-mcp` command line takes, and the one function that reads them. Kept apart
 * from `main.ts` so the Claude Code plugin's test reads the arguments it starts the server with as
 * the command does.
 */
import { parseArgs } from 'node:util'

import { homePath } from './home-path'

const CLI_OPTIONS = {
    'sync-server': { type: 'string' },
    pat: { type: 'string' },
    code: { type: 'string' },
    'recovery-code': { type: 'boolean' },
    graph: { type: 'string' },
    folder: { type: 'string' },
    'no-semantic': { type: 'boolean' },
    publication: { type: 'string' },
    out: { type: 'string' },
    github: { type: 'string' },
    replace: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    all: { type: 'boolean' },
    name: { type: 'string' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
} as const

/** The flags that name a folder on this device. */
const PATH_OPTIONS = ['folder', 'out'] as const

/**
 * The command line, read. A path that starts with `~` is read from the home folder (home-path.ts):
 * `--folder`, `--out`, and the file `app check` and `app preview` are given. Every command reads its
 * paths from here, so none reads `~` its own way.
 */
export function readCommandLine(args: readonly string[], home?: string) {
    const { values, positionals } = parseArgs({ args: [...args], allowPositionals: true, options: CLI_OPTIONS })
    for (const option of PATH_OPTIONS) {
        const typed = values[option]
        if (typed !== undefined) values[option] = homePath(typed.trim(), home)
    }
    // `app <check | preview> <file>`: the one command whose own words hold a path.
    if (positionals[0] === 'app' && positionals[2] !== undefined) positionals[2] = homePath(positionals[2], home)
    return { values, positionals }
}
