/**
 * The program settings and the hooks of a repository (ADR 0202, decisions 6 and 7).
 *
 * A repository's own config can name programs Git runs, and a page with the folder open can write
 * that config. So the Git Bridge keeps what the config said when the person allowed the folder, and
 * runs nothing for it once that differs, until they approve the change in the terminal.
 *
 * What is kept is every setting of the repository's own, less a short list that cannot name a
 * program or a place. A list of the dangerous ones would be out of date with the next Git release.
 *
 * Two repositories can have the same settings, so where the repository is kept is part of it too.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'

import type { GitOp } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { Repository } from './folders'
import { type GitContext, runGit } from './run-git'

export interface Setting {
    key: string
    value: string
}

/** What a folder's approval covers. Values are kept as hashes: a config can hold a password. */
export interface Approval {
    /** The repository's top, and the directories its state is in. */
    top: string
    gitDir: string
    commonDir: string
    /** The SHA-256 of the list of other places its objects are read from, or null with none. */
    alternates: string | null
    /** `key` and the SHA-256 of its value, one for each setting, in order. */
    settings: Array<[key: string, hash: string]>
    /** Each hook's name and the SHA-256 of its file, or of its command. Null where hooks are off. */
    hooks: Array<[name: string, hash: string]> | null
}

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

interface ScopedSetting extends Setting {
    scope: string
}

/** `git config --list --null --show-scope --includes`: every setting Git would use, with the files a config includes. */
export function parseSettings(text: string): ScopedSetting[] {
    const fields = text.split('\0')
    const out: ScopedSetting[] = []
    for (let i = 0; i + 1 < fields.length; i += 2) {
        const newline = fields[i + 1].indexOf('\n')
        // A key with no value is true, as Git has it.
        out.push({ scope: fields[i], ...(newline < 0 ? { key: fields[i + 1], value: 'true' } : { key: fields[i + 1].slice(0, newline), value: fields[i + 1].slice(newline + 1) }) })
    }
    return out
}

/** The repository's own settings, which a page with the folder open can write. */
export const ownSettings = (settings: readonly ScopedSetting[]): Setting[] => settings.filter(({ scope }) => scope === 'local' || scope === 'worktree').map(({ key, value }) => ({ key, value }))

/** A setting's "no", as Git reads one. */
export const isNo = (value: string): boolean => /^(false|no|off|0*)$/i.test(value)

/** A hook named in Git's settings and not by a file (Git 2.54). */
export interface SettingsHook {
    name: string
    events: string[]
    command: string
    enabled: boolean
}

/**
 * The hooks the settings name, the person's own among them: theirs can run a script of the folder.
 * An empty event takes back the ones before it, as Git has it.
 */
export function settingsHooks(settings: readonly Setting[]): SettingsHook[] {
    const found = new Map<string, SettingsHook>()
    for (const { key, value } of settings) {
        const match = /^hook\.(.+)\.(command|event|enabled)$/s.exec(key)
        if (!match) continue
        const hook = found.get(match[1]) ?? { name: match[1], events: [], command: '', enabled: true }
        found.set(match[1], hook)
        if (match[2] === 'command') hook.command = value
        else if (match[2] === 'enabled') hook.enabled = !isNo(value)
        else hook.events = value === '' ? [] : [...hook.events, value]
    }
    return [...found.values()]
}

/** The remotes a config names. */
export function remoteNames(settings: readonly Setting[]): Set<string> {
    return new Set(settings.map(({ key }) => /^remote\.(.+)\.url$/.exec(key)?.[1]).filter((name): name is string => name !== undefined))
}

/**
 * A setting that cannot name a program or a place, and that Git itself writes as a person works. A
 * branch's remote is one only while it names a remote the config has: Git also takes a URL there.
 */
export function isFreeSetting(setting: Setting, remotes: ReadonlySet<string>): boolean {
    if (/^user\.(name|email)$/.test(setting.key)) return true
    if (/^branch\..+\.(merge|rebase|description|vscode-merge-base)$/.test(setting.key)) return true
    return /^branch\..+\.remote$/.test(setting.key) && (setting.value === '.' || remotes.has(setting.value))
}

export function guardedSettings(settings: readonly Setting[]): Setting[] {
    const remotes = remoteNames(settings)
    return settings.filter((setting) => !isFreeSetting(setting, remotes))
}

/**
 * A setting that names a program Git may start: a command, a driver, a helper, an editor or a hook,
 * or a shell alias. Matched by the last part of its key, so a setting of a newer Git with such a
 * name counts too.
 */
export function namesProgram({ key, value }: Setting): boolean {
    if (/^alias\./.test(key)) return value.trimStart().startsWith('!')
    if (/^(hook|filter|credential|gpg|include|includeif)\./.test(key)) return true
    return /\.(command|cmd|program|driver|helper|editor|pager|textconv|external|askpass|sshcommand|fsmonitor|hookspath|gitproxy|receivepack|uploadpack|vcs|packobjectshook|alternaterefscommand|clean|smudge|process)$/.test(key)
}

/** A setting that says where Git connects or reads from: a remote's address, a rewrite of one, a proxy, a file. */
export function namesPlace({ key }: Setting): boolean {
    return /^(url|http|submodule)\./.test(key) || /\.(url|pushurl|insteadof|pushinsteadof|proxy|path|file|worktree|attributesfile|excludesfile)$/.test(key)
}

/**
 * Words as the terminal shows them. A control character, or one that turns the direction of text,
 * would move the cursor over what was printed before it.
 */
export const forTerminal = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')

const withoutPassword = (address: string): string => address.replace(/(\w+:\/\/)[^/@\s]*@/g, '$1…@')

/**
 * A setting as the terminal shows it. A value that is itself a secret is not shown: the last part of
 * its key says so. A password is left out of an address and of nothing else, since what looks like
 * one in a command is part of the command.
 */
export function describeSetting({ key, value }: Setting): string {
    const last = key.slice(key.lastIndexOf('.') + 1)
    const shownKey = /^(url|http|credential)\./.test(key) ? withoutPassword(key) : key
    const shownValue = /extraheader|token|passw|secret/i.test(last) ? '(not shown)' : /^(url|pushurl|proxy|insteadof|pushinsteadof)$/.test(last) ? withoutPassword(value) : value
    return forTerminal(`${shownKey} = ${shownValue}`)
}

/** Where a repository's hooks are, whatever the Git Bridge is told to run with. */
export async function hooksDirectory(context: GitContext): Promise<string> {
    const { stdout } = await runGit({ ...context, noHooksDir: null }, { args: ['rev-parse', '--git-path', 'hooks'] })
    const path = stdout.toString('utf8').replace(/\r?\n$/, '')
    return isAbsolute(path) ? path : join(context.cwd, path)
}

/** The hooks Git would run: executable files, less the samples a new repository is given. */
export async function presentHooks(context: GitContext): Promise<string[]> {
    const dir = await hooksDirectory(context)
    const names = await readdir(dir).catch(() => [] as string[])
    const out: string[] = []
    for (const name of names) {
        if (name.endsWith('.sample') || name.startsWith('.')) continue
        const info = await stat(join(dir, name)).catch(() => null)
        if (!info?.isFile()) continue
        // Windows has no executable bit: Git runs whatever is there, a program of that name too.
        if (process.platform === 'win32') out.push(name.replace(/\.exe$/i, ''))
        else if ((info.mode & 0o111) !== 0) out.push(name)
    }
    return out.sort()
}

export async function readSettings(context: GitContext): Promise<ScopedSetting[]> {
    const { code, stdout, stderr } = await runGit(context, { args: ['config', '--list', '--null', '--show-scope', '--includes'] })
    if (code !== 0) throw new Error(`git config: ${stderr.trim()}`)
    return parseSettings(stdout.toString('utf8'))
}

async function textOfFile(path: string): Promise<string | null> {
    try {
        return await readFile(path, 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
    }
}

/** What a repository holds now. */
export interface Snapshot {
    /** In the form an approval is kept. */
    approval: Approval
    /** The repository's own settings that count, as the terminal lists them. */
    settings: Setting[]
    /** Every setting Git would use, the person's own among them. */
    all: Setting[]
    /** The hooks named in settings, whoever's they are. */
    settingsHooks: SettingsHook[]
    /** Where the repository is kept or reads its objects, when that is not in the folder and does not name the folder itself. */
    elsewhere: string[]
}

/**
 * The places a repository has that its folder only says it has. A linked worktree's directory names
 * the worktree, and a submodule's names its files, and neither is in the folder for a page to write.
 */
async function elsewhereOf(repository: Repository, own: readonly Setting[], alternates: string | null): Promise<string[]> {
    const { top, gitDir, commonDir } = repository
    const out: string[] = []
    const named = async () => (await readFile(join(gitDir, 'gitdir'), 'utf8').catch(() => '')).trim()
    const isOwn = gitDir === join(top, '.git') || own.some(({ key }) => key === 'core.worktree')
    if (!isOwn && resolve(gitDir, (await named()) || '.') !== join(top, '.git')) out.push(gitDir)
    if (commonDir !== gitDir && !gitDir.startsWith(join(commonDir, 'worktrees') + sep)) out.push(commonDir)
    for (const line of (alternates ?? '').split('\n')) if (line.trim() !== '') out.push(line.trim())
    return out
}

export async function snapshot(context: GitContext, repository: Repository, hooksOn: boolean): Promise<Snapshot> {
    const all = await readSettings(context)
    const own = ownSettings(all)
    const settings = guardedSettings(own)
    const alternates = await textOfFile(join(repository.commonDir, 'objects', 'info', 'alternates'))
    const named = settingsHooks(all)
    const hooks: Array<[string, string]> = []
    if (hooksOn) {
        const dir = await hooksDirectory(context)
        for (const name of await presentHooks(context)) hooks.push([name, hash(await readFile(join(dir, name)))])
        for (const hook of named) if (hook.enabled) hooks.push([`${hook.name} (in Git's settings)`, hash(JSON.stringify([hook.events, hook.command]))])
    }
    return {
        approval: {
            top: repository.top,
            gitDir: repository.gitDir,
            commonDir: repository.commonDir,
            alternates: alternates === null ? null : hash(alternates),
            settings: settings.map(({ key, value }) => [key, hash(value)]),
            hooks: hooksOn ? hooks : null,
        },
        settings,
        all,
        settingsHooks: named,
        elsewhere: await elsewhereOf(repository, own, alternates),
    }
}

/** A word for a POSIX shell: Git runs `core.sshCommand` through one. */
const shellWord = (text: string) => `'${text.replace(/'/g, "'\\''")}'`

/**
 * The settings that name a program a write can start, as Git would use them when they were checked,
 * to be given to each command so that a setting the page writes after the check names no program
 * (ADR 0202, decision 6). Where none was set, Git's own default is given, so that one written later
 * is not used either. Hooks and drivers named in settings are not here: the check just before the
 * command, and the check after it, cover them (operations.ts).
 */
export function pinnedPrograms(all: readonly Setting[], env: NodeJS.ProcessEnv = process.env): Array<[string, string]> {
    const last = (key: string) => all.filter((setting) => setting.key === key).at(-1)?.value ?? null
    const helpers = all.filter((setting) => setting.key === 'credential.helper').map(({ value }) => value)
    const gpg = last('gpg.program') ?? 'gpg'
    // GIT_SSH_COMMAND wins over the setting, and GIT_SSH loses to it.
    const ssh = env.GIT_SSH_COMMAND ? null : (last('core.sshcommand') ?? (env.GIT_SSH ? shellWord(env.GIT_SSH) : 'ssh'))
    return [
        // An empty value clears the list a config file made, and the checked list follows.
        ['credential.helper', ''],
        ...helpers.map((helper): [string, string] => ['credential.helper', helper]),
        ...(ssh === null ? [] : [['core.sshCommand', ssh] as [string, string]]),
        ['gpg.program', gpg],
        ['gpg.openpgp.program', last('gpg.openpgp.program') ?? gpg],
        ['gpg.x509.program', last('gpg.x509.program') ?? 'gpgsm'],
        ['gpg.ssh.program', last('gpg.ssh.program') ?? 'ssh-keygen'],
        ['commit.gpgSign', last('commit.gpgsign') ?? 'false'],
        ['tag.gpgSign', last('tag.gpgsign') ?? 'false'],
    ]
}

export interface Difference {
    /** What the folder's repository is now, where it is not the one that was approved. */
    place: string | null
    /** Whether its objects are read from another place than before. */
    alternates: boolean
    added: Setting[]
    removed: string[]
    /** Whether the same settings are there in another order. The last value of a setting wins. */
    reordered: boolean
    hooks: string[]
}

const pairs = (list: ReadonlyArray<readonly [string, string]>) => list.map(([key, value]) => `${key}\0${value}`)
const same = (a: ReadonlyArray<readonly [string, string]>, b: ReadonlyArray<readonly [string, string]>) => pairs(a).join('\n') === pairs(b).join('\n')

/** The hooks that are not as they were approved. An approval made with hooks off says nothing of them, so turning them on asks. */
function changedHooks(approved: Approval['hooks'], now: Approval['hooks']): string[] {
    if (now === null || (approved !== null && same(approved, now))) return []
    const before = new Map(approved ?? [])
    const after = new Map(now)
    return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name)).sort()
}

/** What changed since the approval, or null when nothing did. Null for an approval says the folder had no repository. */
export function difference(approved: Approval | null, now: Pick<Snapshot, 'approval' | 'settings'>): Difference | null {
    const is = now.approval
    const samePlace = approved !== null && approved.top === is.top && approved.gitDir === is.gitDir && approved.commonDir === is.commonDir
    const before = approved?.settings ?? []
    const sameSettings = same(before, is.settings)
    const hooksSame = is.hooks === null || (approved !== null && approved.hooks !== null && same(approved.hooks, is.hooks))
    const sameAlternates = (approved?.alternates ?? null) === is.alternates
    if (samePlace && sameSettings && sameAlternates && hooksSame) return null
    const had = new Set(pairs(before))
    const has = new Set(pairs(is.settings))
    const added = now.settings.filter(({ key, value }) => !had.has(`${key}\0${hash(value)}`))
    const removed = before.filter(([key, value]) => !has.has(`${key}\0${value}`)).map(([key]) => key)
    return { place: samePlace ? null : is.gitDir, alternates: !sameAlternates, added, removed, reordered: !sameSettings && added.length + removed.length === 0, hooks: changedHooks(approved?.hooks ?? null, is.hooks) }
}

const EVERY_WRITE = ['reference-transaction', 'post-index-change']
const COMMITTING = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit']

/** The hooks an operation would run. */
export function hooksOf(op: GitOp): string[] {
    switch (op) {
        case 'status':
        case 'log':
        case 'commit-details':
        case 'blob':
        case 'branches':
        case 'mark':
        case 'unmark':
            return []
        case 'stage':
            return ['post-index-change']
        case 'unstage':
        case 'discard':
        case 'switch':
        case 'create-branch':
            return [...EVERY_WRITE, 'post-checkout']
        case 'commit':
            return [...EVERY_WRITE, ...COMMITTING]
        case 'amend':
            return [...EVERY_WRITE, ...COMMITTING, 'post-rewrite']
        case 'fetch':
            return ['reference-transaction']
        case 'push':
            return ['pre-push', 'reference-transaction']
        case 'pull':
        case 'continue':
        case 'abort':
            return [...EVERY_WRITE, ...COMMITTING, 'pre-merge-commit', 'post-merge', 'pre-rebase', 'post-rewrite', 'post-checkout', 'pre-auto-gc', 'applypatch-msg', 'pre-applypatch', 'post-applypatch']
    }
}
