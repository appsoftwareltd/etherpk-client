import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { readCommandLine } from './cli-options'
import { graphRequest } from './graph-request'

const HOME = join('/', 'home', 'sam')

describe('the command line', () => {
    it('reads --folder and --out that start with ~ from the home folder', () => {
        const { values, positionals } = readCommandLine(['publish', '--folder', '~/notes/garden', '--out', '~/sites/garden', '--publication', 'garden'], HOME)
        expect(positionals).toEqual(['publish'])
        expect(values).toMatchObject({ folder: join(HOME, 'notes', 'garden'), out: join(HOME, 'sites', 'garden'), publication: 'garden' })
        expect(graphRequest('publish', values)).toEqual({ kind: 'folder', path: join(HOME, 'notes', 'garden') })
    })

    it('reads the file of an app command from the home folder too, and leaves the other words as they are', () => {
        expect(readCommandLine(['app', 'check', '~/notes/garden/pages/Beds.md'], HOME).positionals).toEqual(['app', 'check', join(HOME, 'notes', 'garden', 'pages', 'Beds.md')])
        expect(readCommandLine(['app', 'check', '-'], HOME).positionals).toEqual(['app', 'check', '-'])
        // A graph can be named anything, `~` included.
        expect(readCommandLine(['serve', '--graph', '~/Garden', '--name', '~'], HOME).values).toMatchObject({ graph: '~/Garden', name: '~' })
    })

    it('leaves a path with no ~ as it was typed, and an empty option empty', () => {
        expect(readCommandLine(['serve', '--folder', 'notes/garden'], HOME).values.folder).toBe('notes/garden')
        expect(readCommandLine(['serve', '--folder', '/srv/~/garden'], HOME).values.folder).toBe('/srv/~/garden')
        // The Claude Code plugin passes every flag on every start, empty for an option left unset.
        expect(readCommandLine(['serve', '--folder', '', '--graph', 'Garden'], HOME).values.folder).toBe('')
        expect(readCommandLine(['serve', '--graph', 'Garden'], HOME).values.folder).toBeUndefined()
    })

    // One reader, so that no command reads a path its own way.
    it('is the only place the command line is parsed', () => {
        const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
        expect(main, 'main.ts reads the command line with readCommandLine (cli-options.ts), which reads ~ in a path. Do not call parseArgs there.').not.toContain('parseArgs')
        expect(main).toContain('readCommandLine(process.argv.slice(2))')
    })
})
