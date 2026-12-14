import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'

import { GIT_BRIDGE_PROTOCOL, type GitRequest, type Welcome, handshakeProof, newNonce, tokenKey } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { ASK_EVERY_MS } from './approvals'
import { type Bridge, PortInUse, startBridge } from './bridge'
import { type Fixture, createFixture, gitMissing } from './git-fixture'
import { GitProcesses } from './run-git'
import { openState } from './state'

// The Git Bridge as the command starts it: the folders, what is printed, what is typed, and a browser.

const ORIGIN = 'https://notes.example.com'
let at: Fixture
let printed: string[]
let bridge: Bridge | null
/** Moved on before each question a test means to be asked. */
let clock = 0
const sockets: WebSocket[] = []

const start = async (folders: string[], { hooks = [] as string[], whole = [] as string[], interactive = true } = {}): Promise<Bridge> => {
    await bridge?.close()
    printed = []
    bridge = await startBridge({
        args: { folders, hooks, whole, origins: [ORIGIN], port: 0 },
        state: openState(join(at.root, 'state')),
        program: async () => 'git',
        processes: new GitProcesses(),
        print: (line) => void printed.push(line),
        interactive,
        now: () => clock,
    })
    return bridge
}
const state = () => openState(join(at.root, 'state'))
/** Type `approve` with the number last shown for each folder. */
const approve = async () => {
    const numbers = new Map(printed.flatMap((line, i) => (line.includes('not the ones you approved') ? [[line, /"approve (\d+)"/.exec(printed.slice(i).find((later) => later.includes('"approve')) ?? '')?.[1] ?? '']] : [])))
    for (const number of numbers.values()) await bridge!.said(`approve ${number}`)
    clock += ASK_EVERY_MS
}
const code = () => printed.map((line) => /Code to enter in EtherPK: (\S+)/.exec(line)?.[1]).filter((found) => found !== undefined).at(-1)

interface Browser {
    welcome: Welcome
    ask(request: Omit<GitRequest, 'folder'>, number?: number): Promise<{ ok: boolean; result?: unknown; error?: { code: string } }>
}
async function browser(hello: object): Promise<Browser> {
    const socket = new WebSocket(`ws://127.0.0.1:${bridge!.port}`, { origin: ORIGIN })
    sockets.push(socket)
    const answers: unknown[] = []
    const waiting: Array<(value: never) => void> = []
    socket.on('message', (data) => {
        const value = JSON.parse(data.toString()) as never
        const next = waiting.shift()
        if (next) next(value)
        else answers.push(value)
    })
    const read = <T>() => new Promise<T>((resolve) => (answers.length > 0 ? resolve(answers.shift() as T) : waiting.push(resolve as never)))
    await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
    const { nonce: challenge } = await read<{ nonce: string }>()
    // A Client that holds a token proves it for this challenge, and never sends it.
    const { token, ...rest } = hello as { token?: string }
    const nonce = newNonce()
    const first = token === undefined ? rest : { type: 'hello', nonce, proof: await handshakeProof(await tokenKey(token), 'client', bridge!.port, challenge, nonce) }
    socket.send(JSON.stringify({ protocol: GIT_BRIDGE_PROTOCOL, ...first }))
    const welcome = await read<Welcome>()
    let id = 0
    return {
        welcome,
        ask(request, number = 1) {
            const folder = welcome.type === 'refused' ? '' : welcome.folders.find((each) => each.number === number)!.id
            socket.send(JSON.stringify({ id: id++, request: { ...request, folder } }))
            return read()
        },
    }
}
const paired = () => browser({ type: 'pair', code: code() })
const STATUS = { op: 'status', ignored: false } as const

describe.skipIf(gitMissing)('a running Git Bridge', { timeout: 30_000 }, () => {
    beforeEach(() => {
        at = createFixture()
        bridge = null
        at.write('plan.md', 'one\n')
        at.write('guide/a.md', 'a\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
    })
    afterEach(async () => {
        for (const socket of sockets.splice(0)) socket.terminate()
        await bridge?.close()
        at.dispose()
    })

    it('lists what starting it approves, pairs with the code it prints, and keeps the pairing', async () => {
        at.git('config', 'remote.origin.url', 'https://sam:pass-word@example.com/notes.git')
        await start([at.repo])
        expect(printed[0]).toBe(at.repo)
        expect(printed).toContain('    remote.origin.url = https://…@example.com/notes.git')
        const first = await paired()
        expect(await first.ask(STATUS)).toMatchObject({ ok: true, result: { branch: 'main' } })
        await start([at.repo])
        // Approved before, so listed no more, and a browser that is paired needs no code.
        expect(printed.filter((line) => line.startsWith('    '))).toEqual([])
        expect(code()).toBeUndefined()
        const token = first.welcome.type === 'paired' ? first.welcome.token : ''
        expect((await (await browser({ type: 'hello', token })).ask(STATUS)).ok).toBe(true)
        expect(readFileSync(join(at.root, 'state', 'state.json'), 'utf8')).not.toContain(token)
        expect(state().hashes()).toEqual([createHash('sha256').update(token).digest('hex')])
        await bridge!.said(' PAIR ')
        expect(code()).toMatch(/^\w{4}-\w{4}$/)
    })

    it('runs nothing after a change until approve is typed, and then what was shown', async () => {
        await start([at.repo])
        const page = await paired()
        await bridge!.said('approve 1')
        expect(printed.at(-1)).toBe('No change numbered 1 is waiting to be approved.')
        at.git('config', 'core.sshCommand', 'ssh -v')
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        expect(printed.join('\n')).toContain(`The Git settings or hooks of ${at.repo} are not the ones you approved:\nThese can run a program or say where Git connects:\n    core.sshcommand = ssh -v\nNothing runs in that folder until you approve the changes. If you made the changes, type "approve 1" and press Enter.`)
        // Not without the number, which says what was read.
        await bridge!.said('approve')
        expect(printed.at(-1)).toBe('Type "approve" and the number shown with the change.')
        // Changed again before the person answers: what they were shown is what they approve.
        at.git('config', 'core.sshCommand', 'ssh -vv')
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        expect(printed.join('\n')).not.toContain('-vv')
        await bridge!.said('approve 1')
        expect(printed.at(-1)).toBe('Approved.')
        await bridge!.said('approve 1')
        expect(printed.at(-1)).toBe('No change numbered 1 is waiting to be approved.')
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        await bridge!.said('approve 2')
        expect((await page.ask(STATUS)).ok).toBe(true)
        // And kept.
        await start([at.repo])
        expect(printed.filter((line) => line.includes('not the ones you approved'))).toEqual([])
    })

    it('lists what can run a program last, above the question, and ten of the others at most', async () => {
        await start([at.repo])
        const page = await paired()
        const config = join(at.repo, '.git', 'config')
        writeFileSync(config, `${readFileSync(config, 'utf8')}[core]\n\tsshCommand = sh ./notes/run.sh\n[alias]\n${Array.from({ length: 120 }, (_, n) => `\ta${n} = status\n`).join('')}`)
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        const question = printed.slice(printed.findLastIndex((line) => line.includes('not the ones you approved')))
        expect(question).toEqual([
            `\nThe Git settings or hooks of ${at.repo} are not the ones you approved:`,
            ...Array.from({ length: 10 }, (_, n) => `    alias.a${n} = status`),
            '    and 110 more that name no program and no place',
            'These can run a program or say where Git connects:',
            '    core.sshcommand = sh ./notes/run.sh',
            'Nothing runs in that folder until you approve the changes. If you made the changes, type "approve 1" and press Enter.',
        ])
    })

    it('asks before it serves a folder whose settings name a program, when it is first started for it', async () => {
        at.git('config', 'core.sshCommand', 'ssh -v')
        await start([at.repo])
        const question = printed.slice(printed.indexOf(`\n${at.repo} has Git settings that can run a program:`))
        expect(question.slice(question.indexOf('These can run a program or say where Git connects:'), question.indexOf('These can run a program or say where Git connects:') + 3)).toEqual([
            'These can run a program or say where Git connects:',
            '    core.sshcommand = ssh -v',
            'Nothing runs in that folder until you approve these settings. If you set them, type "approve 1" and press Enter.',
        ])
        const page = await paired()
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        await bridge!.said('approve 1')
        expect((await page.ask(STATUS)).ok).toBe(true)
        // And kept.
        await start([at.repo])
        expect(printed.join('\n')).not.toContain('approve')
    })

    it('asks about one change at a time, so that none pushes another off the screen', async () => {
        await start([at.repo])
        const page = await paired()
        const asked = () => printed.filter((line) => line.includes('not the ones you approved')).length
        for (let i = 0; i < 10; i++) {
            at.git('config', 'alias.x', `status ${i}`)
            await page.ask(STATUS)
        }
        expect(asked()).toBe(1)
        // Nor by putting it back in between.
        for (let i = 0; i < 10; i++) {
            at.git('config', '--unset', 'alias.x')
            await page.ask(STATUS)
            at.git('config', 'alias.x', `log ${i}`)
            await page.ask(STATUS)
        }
        expect(asked()).toBe(1)
        clock += ASK_EVERY_MS
        await page.ask(STATUS)
        expect(asked()).toBe(2)
        // The one that was replaced is not waiting any more.
        await bridge!.said('approve 1')
        expect(printed.at(-1)).toBe('No change numbered 1 is waiting to be approved.')
    })

    it('asks about a repository kept in another place, though it has never served the folder', async () => {
        const letters = join(at.root, 'letters')
        mkdirSync(letters)
        at.gitIn(letters, 'init', '--quiet')
        const [pointed, borrowing, shared] = ['pointed', 'borrowing', 'shared'].map((name) => join(at.root, name))
        for (const each of [pointed, borrowing, shared]) mkdirSync(each)
        writeFileSync(join(pointed, '.git'), `gitdir: ${letters}/.git\n`)
        for (const each of [borrowing, shared]) at.gitIn(each, 'init', '--quiet')
        writeFileSync(join(borrowing, '.git', 'objects', 'info', 'alternates'), `${letters}/.git/objects\n`)
        writeFileSync(join(shared, '.git', 'commondir'), `${letters}/.git\n`)
        await start([pointed, borrowing, shared])
        for (const place of [`${letters}/.git`, `${letters}/.git/objects`]) expect(printed).toContain(`    The repository is also kept in ${place}`)
        const page = await paired()
        for (const number of [1, 2, 3]) expect([number, (await page.ask(STATUS, number)).error?.code]).toEqual([number, 'not-approved'])
        await approve()
        for (const number of [1, 2]) expect([number, (await page.ask(STATUS, number)).ok]).toEqual([number, true])
    })

    it('asks nothing of a linked worktree or a submodule, which name the folder they are for', async () => {
        at.git('worktree', 'add', '--quiet', join(at.root, 'side'))
        const library = join(at.root, 'library')
        at.gitIn(at.root, 'clone', '--quiet', at.repo, library)
        at.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'library')
        await start([join(at.root, 'side'), join(at.repo, 'library'), at.repo])
        expect(printed.filter((line) => line.includes('not the ones you approved'))).toEqual([])
        const page = await paired()
        for (const number of [1, 2, 3]) expect([number, (await page.ask(STATUS, number)).ok]).toEqual([number, true])
    })

    it('asks when a path leads to another folder than it did', async () => {
        const letters = join(at.root, 'letters')
        mkdirSync(letters)
        at.gitIn(letters, 'init', '--quiet')
        const link = join(at.root, 'link')
        symlinkSync(at.repo, link)
        await start([link])
        rmSync(link)
        symlinkSync(letters, link)
        await start([link])
        expect(printed.join('\n')).toContain(`The Git settings or hooks of ${letters} are not the ones you approved`)
        expect((await (await pairAgain()).ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        // Nor where the other folder was approved by itself, long before, and not with its hooks on.
        await start([letters])
        const again = async () => {
            await start([], { hooks: [link] })
            expect(printed.join('\n')).toContain(`    The path you typed led to ${at.repo} before`)
            expect((await (await pairAgain()).ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
        }
        await again()
        // Started again it asks again, and once it is approved it does not.
        await start([link])
        expect(printed.join('\n')).toContain('not the ones you approved')
        await approve()
        await start([link])
        expect(printed.join('\n')).not.toContain('not the ones you approved')
    })

    it('says a change that was made while it did not run when it starts, and approves nothing by itself', async () => {
        await start([at.repo])
        at.git('config', 'alias.x', 'status')
        await start([at.repo], { interactive: false })
        expect(printed.join('\n')).toContain('    alias.x = status\nNothing runs in that folder. To approve the changes, start the Git Bridge in a terminal.')
        expect((await (await pairAgain()).ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
    })
    const pairAgain = async () => {
        await bridge!.said('pair')
        return paired()
    }

    it('forgets every browser on unpair, the one that is connected too', async () => {
        await start([at.repo])
        const page = await paired()
        expect(await state().forgetTokens()).toBe(1)
        const closed = new Promise((resolve) => sockets[0].once('close', resolve))
        void page.ask(STATUS)
        await closed
        await start([at.repo])
        expect(code()).toBeDefined()
    })

    it('keeps the hooks of two folders of one repository apart', async () => {
        mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
        writeFileSync(join(at.repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n')
        chmodSync(join(at.repo, '.git', 'hooks', 'pre-commit'), 0o755)
        const guide = join(at.repo, 'guide')
        await start([guide], { hooks: [at.repo] })
        expect(printed.filter((line) => /^\d\.|hook/.test(line))).toEqual([`1. ${guide} (limited to this folder of ${at.repo})`, `2. ${at.repo} (hooks on)`, '    hook pre-commit'])
        const page = await paired()
        for (const number of [1, 2]) expect((await page.ask(STATUS, number)).ok).toBe(true)
        // One answer is for both.
        at.git('config', 'alias.x', 'status')
        for (const number of [1, 2]) expect((await page.ask(STATUS, number)).error).toMatchObject({ code: 'not-approved' })
        await approve()
        for (const number of [1, 2]) expect((await page.ask(STATUS, number)).ok).toBe(true)
    })

    it('takes a folder named with --hooks as the approval of its hooks, and keeps it while they are off', async () => {
        mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
        const hook = join(at.repo, '.git', 'hooks', 'pre-commit')
        writeFileSync(hook, '#!/bin/sh\n')
        chmodSync(hook, 0o755)
        await start([at.repo])
        await start([], { hooks: [at.repo] })
        expect(printed).toContain('    hook pre-commit')
        expect((await (await pairAgain()).ask(STATUS)).ok).toBe(true)
        // A setting approved with the hooks off leaves them approved as they were.
        await start([at.repo])
        at.git('config', 'alias.x', 'status')
        await (await pairAgain()).ask(STATUS)
        await approve()
        await start([], { hooks: [at.repo] })
        expect(printed.filter((line) => line.startsWith('    '))).toEqual([])
        expect((await (await pairAgain()).ask(STATUS)).ok).toBe(true)
        writeFileSync(hook, '#!/bin/sh\ntouch x\n')
        await start([], { hooks: [at.repo] })
        expect(printed).toContain('    hook pre-commit')
        expect((await (await pairAgain()).ask(STATUS)).error).toMatchObject({ code: 'not-approved' })
    })

    it('serves the folders it can, and says what is wrong with the one it cannot', async () => {
        const broken = join(at.root, 'broken')
        mkdirSync(broken)
        at.gitIn(broken, 'init', '--quiet')
        writeFileSync(join(broken, '.git', 'config'), '[core\n')
        const plain = join(at.root, 'plain')
        mkdirSync(plain)
        await start([broken, plain, at.repo])
        expect(printed.slice(0, 5)).toEqual([`1. ${broken}`, expect.stringContaining('Git could not read the repository: fatal: bad config'), `2. ${plain}`, '    Not a Git repository yet.', `3. ${at.repo}`])
        const page = await paired()
        expect((await page.ask(STATUS, 1)).error).toMatchObject({ code: 'failed' })
        expect((await page.ask(STATUS, 2)).error).toMatchObject({ code: 'no-repository' })
        expect((await page.ask(STATUS, 3)).ok).toBe(true)
    })

    it('goes on when what it keeps cannot be read, and says so to the browser', async () => {
        await start([at.repo])
        const page = await paired()
        writeFileSync(join(at.root, 'state', 'state.json'), '{')
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'failed' })
        expect((await page.ask(STATUS)).error).toMatchObject({ code: 'failed' })
    })

    it('pulls from a branch of the same repository, which is no remote', async () => {
        at.git('switch', '--quiet', '--create', 'side', '--track', 'main')
        at.git('switch', '--quiet', 'main')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'On main')
        at.git('switch', '--quiet', 'side')
        await start([at.repo])
        const page = await paired()
        expect(await page.ask({ op: 'pull' })).toMatchObject({ ok: true })
        expect(at.git('log', '-1', '--format=%s').trim()).toBe('On main')
        expect((await page.ask({ op: 'push' })).error).toMatchObject({ code: 'push-elsewhere' })
    })

    it('uses a remote over https and ssh alone', async () => {
        at.git('remote', 'add', 'origin', at.repo)
        await start([at.repo])
        expect((await (await paired()).ask({ op: 'fetch' })).error).toMatchObject({ code: 'transport-refused' })
    })

    it('ends what runs when it stops', async () => {
        const marker = join(at.root, 'went-on')
        mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
        writeFileSync(join(at.repo, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch '${marker}-began'\nsleep 1\ntouch '${marker}'\n`)
        chmodSync(join(at.repo, '.git', 'hooks', 'pre-commit'), 0o755)
        await start([], { hooks: [at.repo] })
        const page = await paired()
        at.write('plan.md', 'two\n')
        await page.ask({ op: 'stage', paths: ['plan.md'] } as never)
        void page.ask({ op: 'commit', message: 'x' } as never)
        while (!existsSync(`${marker}-began`)) await new Promise((resolve) => setTimeout(resolve, 20))
        await bridge!.close()
        await new Promise((resolve) => setTimeout(resolve, 1_300))
        expect(existsSync(marker)).toBe(false)
        expect(at.git('log', '--format=%s').trim()).toBe('Start')
        expect(existsSync(join(at.repo, '.git', 'index.lock'))).toBe(false)
    })

    it('takes its Git from outside the folders, the paths typed for them and the repositories around them', async () => {
        const link = join(at.root, 'link')
        symlinkSync(join(at.repo, 'guide'), link)
        let roots: readonly string[] = []
        bridge = await startBridge({ args: { folders: [link], hooks: [], whole: [], origins: [ORIGIN], port: 0 }, state: state(), program: async (given) => ((roots = given), 'git'), processes: new GitProcesses(), print: () => {}, interactive: true })
        expect([...roots].sort()).toEqual([link, at.repo, join(at.repo, 'guide')].sort())
    })

    it('says its port is in use', async () => {
        await start([at.repo])
        const again = startBridge({ args: { folders: [at.repo], hooks: [], whole: [], origins: [ORIGIN], port: bridge!.port }, state: state(), program: async () => 'git', processes: new GitProcesses(), print: () => {}, interactive: true })
        await expect(again).rejects.toBeInstanceOf(PortInUse)
    })
})
