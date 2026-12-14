import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { describeFolder } from './bridge'
import { GIT_USAGE, gitMissing, gitProblem, readArgs, readOrigin } from './command'

// A person is asked to run a program they may not know. Each place that names it says whose it is.
describe('the Git Bridge', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')

    it('says in its help that it is part of the EtherPK Headless Client', () => {
        expect(GIT_USAGE.replace(/\s+/g, ' ')).toContain('part of the EtherPK Headless Client')
    })

    it('says in its help what a folder has without the whole repository', () => {
        expect(GIT_USAGE.replace(/\s+/g, ' ')).toContain('--whole-repository <folder> Serve this folder with the whole of its repository. Without this option, EtherPK can change only the files in the folder, and cannot switch branch or pull.')
    })

    it('reads the folders that have the whole repository, with no other named', () => {
        expect(readArgs(['--whole-repository', '/a', '--whole-repository', '/b'])).toMatchObject({ folders: [], hooks: [], whole: ['/a', '/b'] })
        expect(readArgs(['/a'])).toMatchObject({ folders: ['/a'], whole: [] })
        expect(readArgs([])).toBe('help')
    })

    it('lists a folder with how much of its repository it has', () => {
        const folder = { id: 'x', name: 'docs', path: '/src/app/docs', typed: ['/src/app/docs'], number: 1, hooks: false, wholeRepository: false }
        const inside = { top: '/src/app', prefix: 'docs/' }
        expect(describeFolder(folder, inside)).toBe('/src/app/docs (limited to this folder of /src/app)')
        expect(describeFolder({ ...folder, hooks: true }, inside)).toBe('/src/app/docs (hooks on, limited to this folder of /src/app)')
        expect(describeFolder({ ...folder, wholeRepository: true }, inside)).toBe('/src/app/docs (with the whole of /src/app)')
        expect(describeFolder(folder, { top: '/src/app/docs', prefix: '' })).toBe('/src/app/docs')
        expect(describeFolder({ ...folder, hooks: true }, null)).toBe('/src/app/docs (hooks on)')
    })

    it('takes an address over https, and over http only on this device', () => {
        for (const [value, origin] of [['https://notes.example.com/x', 'https://notes.example.com'], ['http://localhost:5173', 'http://localhost:5173'], ['http://notes.localhost', 'http://notes.localhost'], ['http://127.0.0.1:80', 'http://127.0.0.1']] as const) expect(readOrigin(value)).toBe(origin)
        for (const value of ['http://notes.example.com', 'http://localhost.example.com', 'ws://notes.example.com', 'file:///x']) expect(() => readOrigin(value), value).toThrow('must start with https://')
        expect(() => readOrigin('notes')).toThrow('is not a web address')
        // What a page with no origin sends, such as a sandboxed frame: never one the Git Bridge can be told to accept.
        expect(() => readOrigin('null')).toThrow('is not a web address')
    })

    it('takes a port a person may listen on', () => {
        for (const port of ['1023', '65536', 'x', '', '80.5']) expect(() => readArgs(['/a', '--port', port]), port).toThrow('--port must be a number')
        expect(readArgs(['/a', '--port', '47181'])).toMatchObject({ port: 47_181 })
    })

    it('says which Git it needs', () => {
        for (const version of ['git version 2.26.0', 'git version 2.54.0', 'git version 3.0.1 (Apple Git-1)']) expect(gitProblem(version), version).toBeNull()
        for (const version of ['git version 2.25.4', 'git version 1.9.1']) expect(gitProblem(version), version).toContain('needs Git 2.26 or later')
        expect(gitProblem('git: permission denied')).toBe('Git could not be started: git: permission denied')
    })

    it('says when the only Git is in a folder that is served', () => {
        expect(gitMissing(null)).toContain('Install Git')
        expect(gitMissing('/home/sam/.nix-profile/bin/git')).toContain('The only Git found on this device, /home/sam/.nix-profile/bin/git, is in a folder you named')
    })

    it('says so in the README', () => {
        const section = readme.slice(readme.indexOf('### The Git Bridge'), readme.indexOf('### Flags'))
        expect(section.replace(/\s+/g, ' ')).toContain('part of the Headless Client')
    })
})
