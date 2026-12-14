import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { rebaseFingerprint, runsNoProgram } from './rebase'

let gitDir: string
beforeAll(() => {
    gitDir = mkdtempSync(join(tmpdir(), 'git-bridge-rebase-'))
    mkdirSync(join(gitDir, 'rebase-merge'))
})
afterAll(() => rmSync(gitDir, { recursive: true, force: true }))
const RUNS = Number(process.env.GIT_FUZZ_RUNS ?? 300)
const write = (name: string, text: string) => writeFileSync(join(gitDir, 'rebase-merge', name), text)

const own = fc.constantFrom('pick 1a2b a subject', 'p 1a2b', 'reword 1a2b x', 'squash 1a2b exec x', 'fixup -C 1a2b', 'drop 1a2b', 'label exec', 'merge -C 1a2b x', 'update-ref refs/heads/exec', 'noop', 'break', '', '   ', '# exec x', '\tpick 1a2b')
const program = fc.tuple(fc.constantFrom('', ' ', '\t', '  \t'), fc.constantFrom('exec', 'x', 'Exec', 'run', 'strategy'), fc.constantFrom(' ', '\t'), fc.string({ maxLength: 8 }).filter((text) => !text.includes('\n'))).map((parts) => parts.join(''))

describe('the steps of a rebase', () => {
    it('are Git\'s own that run no program, in what is done and in what is left', () => {
        fc.assert(
            fc.property(fc.array(own, { maxLength: 8 }), fc.option(fc.tuple(program, fc.nat(8))), fc.constantFrom('git-rebase-todo', 'done'), fc.constantFrom('\n', '\r\n'), (steps, added, where, end) => {
                const list: string[] = [...steps]
                if (added !== null) list.splice(added[1], 0, added[0])
                for (const name of ['git-rebase-todo', 'done']) write(name, name === where ? list.join(end) : '')
                expect(runsNoProgram(gitDir, false)).toBe(added === null)
            }),
            { numRuns: RUNS, seed: 20_261_125 },
        )
    })

    it('are joined by a strategy of Git\'s own', () => {
        write('git-rebase-todo', 'noop\n')
        write('done', '')
        for (const [strategy, good] of [['ort\n', true], ['recursive', true], ['mine', false], ['../x', false], ['', false]] as const) {
            write('strategy', strategy)
            expect([strategy, runsNoProgram(gitDir, false)]).toEqual([strategy, good])
        }
        rmSync(join(gitDir, 'rebase-merge', 'strategy'))
    })

    it('sign with the person\'s key only where their settings do, and pass a strategy nothing', () => {
        write('git-rebase-todo', 'noop\n')
        write('done', '')
        for (const [text, signs, good] of [['-S\n', true, true], ['-S\n', false, false], ['-Skey\n', true, false], ['--x', true, false]] as const) {
            write('gpg_sign_opt', text)
            expect([text, signs, runsNoProgram(gitDir, signs)]).toEqual([text, signs, good])
        }
        rmSync(join(gitDir, 'rebase-merge', 'gpg_sign_opt'))
        expect(runsNoProgram(gitDir, true)).toBe(true)
        write('strategy_opts', '--ours\n')
        expect(runsNoProgram(gitDir, true)).toBe(false)
        rmSync(join(gitDir, 'rebase-merge', 'strategy_opts'))
    })

    it('are told apart by anything in them', () => {
        const before = rebaseFingerprint(gitDir)
        mkdirSync(join(gitDir, 'rebase-merge', 'rewritten'), { recursive: true })
        write('rewritten/a', 'x')
        const after = rebaseFingerprint(gitDir)
        expect(after).not.toBe(before)
        rmSync(join(gitDir, 'rebase-merge', 'rewritten'), { recursive: true })
        expect(rebaseFingerprint(gitDir)).toBe(before)
        expect(rebaseFingerprint(join(gitDir, 'nowhere'))).toBeNull()
    })
})
