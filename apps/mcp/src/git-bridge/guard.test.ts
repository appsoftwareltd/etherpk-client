import { describe, expect, it } from 'vitest'

import { isWrite, readRequests, writeRequests } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type Approval, describeSetting, difference, forTerminal, guardedSettings, hooksOf, namesPlace, namesProgram, ownSettings, parseSettings, pinnedPrograms, settingsHooks } from './guard'

const approval = (more: Partial<Approval> = {}): Approval => ({ top: '/n', gitDir: '/n/.git', commonDir: '/n/.git', alternates: null, settings: [['a.b', '1'], ['a.c', '2']], hooks: null, ...more })
const now = (more: Partial<Approval> = {}) => ({ approval: approval(more), settings: [] })

describe('the settings of a repository', () => {
    const text = ['system', 'user.name\nSam', 'global', 'alias.x\nstatus', 'local', 'core.bare\nfalse', 'local', 'core.flag', 'worktree', 'core.worktree\n/elsewhere', 'command', 'color.ui\nfalse', ''].join('\0')

    it('are those a page can write: the repository\'s and the linked worktree\'s', () => {
        expect(ownSettings(parseSettings(text))).toEqual([
            { key: 'core.bare', value: 'false' },
            { key: 'core.flag', value: 'true' },
            { key: 'core.worktree', value: '/elsewhere' },
        ])
        expect(parseSettings('local\0x.y\na\nb\0')).toEqual([{ scope: 'local', key: 'x.y', value: 'a\nb' }])
    })

    it('all count, but the few that name no program and no place', () => {
        const remote = { key: 'remote.origin.url', value: 'https://example.com/x' }
        const free = ['user.name', 'user.email', 'branch.main.merge', 'branch.a.b.rebase', 'branch.main.description'].map((key) => ({ key, value: 'x' }))
        const follows = (value: string) => ({ key: 'branch.main.remote', value })
        expect(guardedSettings([remote, ...free, follows('origin'), follows('.')])).toEqual([remote])
        const counted = [follows('https://example.com/y'), follows('other'), { key: 'user.signingkey', value: 'x' }, { key: 'branch.main.pushremote', value: 'origin' }, { key: 'core.sshcommand', value: 'x' }]
        expect(guardedSettings([remote, ...counted])).toEqual([remote, ...counted])
    })

    it('name hooks, with the events each is for', () => {
        const at = (...list: string[]) => settingsHooks(list.map((line) => ({ key: line.split('=')[0], value: line.slice(line.indexOf('=') + 1) })))
        expect(at('hook.lint.command=sh lint', 'hook.lint.event=pre-commit', 'hook.lint.event=pre-push')).toEqual([{ name: 'lint', events: ['pre-commit', 'pre-push'], command: 'sh lint', enabled: true }])
        // An empty event takes back the ones before it, and the last word on enabled wins.
        expect(at('hook.a.b.event=x', 'hook.a.b.event=', 'hook.a.b.event=y', 'hook.a.b.enabled=true', 'hook.a.b.enabled=off')).toEqual([{ name: 'a.b', events: ['y'], command: '', enabled: false }])
        for (const off of ['false', 'no', 'OFF', '0', '']) expect(at(`hook.a.enabled=${off}`)[0].enabled, off).toBe(false)
        expect(at('hook.a.enabled=1')[0].enabled).toBe(true)
        expect(at('hookx.a.command=x')).toEqual([])
    })
})

describe('what the terminal shows', () => {
    it('hides a secret value, and shows a program that is only named like one', () => {
        expect(describeSetting({ key: 'http.https://example.com/.extraheader', value: 'Authorization: abc' })).toBe('http.https://example.com/.extraheader = (not shown)')
        for (const key of ['x.token', 'x.password', 'x.clientSecret']) expect(describeSetting({ key, value: 'abc' }), key).toBe(`${key} = (not shown)`)
        expect(describeSetting({ key: 'filter.mytoken.clean', value: 'sh -c x' })).toBe('filter.mytoken.clean = sh -c x')
        expect(describeSetting({ key: 'remote.origin.url', value: 'https://sam:pw@example.com/x' })).toBe('remote.origin.url = https://…@example.com/x')
        // What looks like a password in a command is part of the command.
        expect(describeSetting({ key: 'core.sshcommand', value: 'ssh -F x://$(touch y)@' })).toBe('core.sshcommand = ssh -F x://$(touch y)@')
        expect(describeSetting({ key: 'url.https://sam:pw@example.com/.insteadof', value: 'https://a:b@example.com' })).toBe('url.https://…@example.com/.insteadof = https://…@example.com')
    })

    it('holds no character that moves the cursor or turns the text, in a key, a value, a path or a name', () => {
        const odd = 'a\u001b[1A\u001b[2Kb\rc\nd‮e⁦f g​'
        expect(forTerminal(odd)).toBe('a [1A [2Kb c d e f g ')
        expect(describeSetting({ key: `x.${odd}.y`, value: odd })).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u)
    })
})

describe('what changed since an approval', () => {
    it('is nothing when nothing did', () => {
        expect(difference(approval(), now())).toBeNull()
        // Served without its hooks, a folder is not asked about them.
        expect(difference(approval({ hooks: [['pre-commit', 'x']] }), now())).toBeNull()
    })

    it('is anything that did', () => {
        for (const changed of [{ top: '/m' }, { gitDir: '/m/.git' }, { commonDir: '/m/.git' }, { alternates: 'x' }, { settings: [] }, { settings: [['a.b', '1'], ['a.c', '3']] }, { hooks: [] }] as Array<Partial<Approval>>) {
            expect(difference(approval(), now(changed)), JSON.stringify(changed)).not.toBeNull()
        }
        expect(difference(null, now())).toMatchObject({ place: '/n/.git' })
        expect(difference(approval(), now({ settings: [['a.c', '2'], ['a.b', '1']] }))).toMatchObject({ reordered: true, added: [], removed: [] })
        expect(difference(approval({ hooks: [['a', '1'], ['b', '1']] }), now({ hooks: [['b', '2'], ['c', '1']] }))).toMatchObject({ hooks: ['a', 'b', 'c'], place: null })
        expect(difference(approval(), now({ settings: [['a.b', '1']] }))).toMatchObject({ removed: ['a.c'], reordered: false })
    })
})

describe('the hooks an operation would run', () => {
    it('are none for a read and some for every write', () => {
        for (const { shape } of readRequests) expect(hooksOf(shape.op.value), shape.op.value).toEqual([])
        for (const { shape } of writeRequests) expect([shape.op.value, isWrite(shape.op.value), hooksOf(shape.op.value).length > 0]).toEqual([shape.op.value, true, true])
    })

    it('include the one Git names after it', () => {
        for (const [op, hooks] of [
            ['stage', ['post-index-change']],
            ['discard', ['post-checkout', 'post-index-change']],
            ['commit', ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'reference-transaction']],
            ['amend', ['pre-commit', 'post-rewrite']],
            ['switch', ['post-checkout', 'reference-transaction']],
            ['create-branch', ['post-checkout', 'reference-transaction']],
            ['fetch', ['reference-transaction']],
            ['push', ['pre-push']],
            ['pull', ['pre-merge-commit', 'post-merge', 'pre-rebase', 'post-rewrite', 'post-checkout', 'applypatch-msg', 'pre-applypatch', 'post-applypatch']],
            ['continue', ['pre-commit', 'post-rewrite', 'pre-applypatch']],
            ['abort', ['post-checkout', 'reference-transaction']],
        ] as const) expect(hooksOf(op), op).toEqual(expect.arrayContaining([...hooks]))
    })
})

describe('the program settings held for a command', () => {
    const pins = (settings: Array<[string, string]>, env: NodeJS.ProcessEnv = {}) => pinnedPrograms(settings.map(([key, value]) => ({ key, value })), env)

    it('are those Git would use when they were checked, so a setting written after names no program', () => {
        expect(pins([['credential.helper', 'store'], ['credential.helper', 'cache'], ['core.sshcommand', 'ssh -i key'], ['gpg.program', 'gpg2'], ['commit.gpgsign', 'true']])).toEqual([
            ['credential.helper', ''],
            ['credential.helper', 'store'],
            ['credential.helper', 'cache'],
            ['core.sshCommand', 'ssh -i key'],
            ['gpg.program', 'gpg2'],
            ['gpg.openpgp.program', 'gpg2'],
            ['gpg.x509.program', 'gpgsm'],
            ['gpg.ssh.program', 'ssh-keygen'],
            ['commit.gpgSign', 'true'],
            ['tag.gpgSign', 'false'],
        ])
    })

    it('are Git\'s own defaults where none was set, and the ssh the environment names', () => {
        expect(pins([])).toEqual([
            ['credential.helper', ''],
            ['core.sshCommand', 'ssh'],
            ['gpg.program', 'gpg'],
            ['gpg.openpgp.program', 'gpg'],
            ['gpg.x509.program', 'gpgsm'],
            ['gpg.ssh.program', 'ssh-keygen'],
            ['commit.gpgSign', 'false'],
            ['tag.gpgSign', 'false'],
        ])
        expect(pins([], { GIT_SSH: "/opt/my ssh/plink's" })).toContainEqual(['core.sshCommand', "'/opt/my ssh/plink'\\''s'"])
        // GIT_SSH_COMMAND wins over any setting, so nothing need be held.
        expect(pins([['core.sshcommand', 'planted']], { GIT_SSH_COMMAND: 'ssh -v' }).map(([key]) => key)).not.toContain('core.sshCommand')
    })

    it('keep the last value of a setting, as Git does', () => {
        expect(pins([['gpg.program', 'a'], ['gpg.program', 'b'], ['gpg.openpgp.program', 'c']])).toEqual(expect.arrayContaining([['gpg.program', 'b'], ['gpg.openpgp.program', 'c']]))
    })
})

describe('what a setting can do', () => {
    const of = (key: string, value = 'x') => ({ key, value })

    it('names a program: commands, drivers, helpers, editors, hooks and shell aliases', () => {
        for (const key of ['core.sshcommand', 'core.editor', 'core.pager', 'core.fsmonitor', 'core.hookspath', 'credential.helper', 'gpg.program', 'gpg.ssh.program', 'filter.x.clean', 'diff.x.textconv', 'diff.external', 'merge.x.driver', 'hook.lint.command', 'remote.origin.uploadpack', 'sequence.editor', 'include.path', 'includeif.gitdir:x.path'])
            expect(namesProgram(of(key)), key).toBe(true)
        expect(namesProgram(of('alias.go', '!sh run.sh'))).toBe(true)
        for (const key of ['core.bare', 'core.filemode', 'alias.st', 'user.name', 'push.default', 'remote.origin.url']) expect(namesProgram(of(key, 'status')), key).toBe(false)
    })

    it('names a place: a remote\'s address, a rewrite of one, a proxy or a file', () => {
        for (const key of ['remote.origin.url', 'remote.origin.pushurl', 'url.ext::sh.insteadof', 'http.proxy', 'core.attributesfile', 'core.worktree', 'submodule.x.url']) expect(namesPlace(of(key)), key).toBe(true)
        for (const key of ['core.bare', 'push.default', 'alias.st']) expect(namesPlace(of(key)), key).toBe(false)
    })
})
