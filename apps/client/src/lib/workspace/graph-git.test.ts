import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { armourProtected, keyFingerprint, sealProtected } from '#lib/crypto/index.js'
import { protectDocumentText } from '#lib/document/protection/cipher-fence.js'
import type { OpenGitOptions } from '#lib/git/git-session.svelte.js'

const git = vi.hoisted(() => ({ options: undefined as unknown, closed: 0, refreshed: 0, onDisk: false }))

vi.mock('#lib/git/git-session.svelte.js', () => ({
    diffKey: (target: { side: string; path: string }) => `${target.side}:${target.path}`,
    gitWorkspace: { current: { session: { refresh: () => void git.refreshed++ } } },
    openGitWorkspace: (options: unknown) => {
        git.options = options
        return () => void git.closed++
    },
}))
vi.mock('#lib/git/views.js', () => ({
    COMMIT_HISTORY_VIEW: { kind: 'commit-history', target: 'repository' },
    GIT_KEYBINDINGS: [{ key: 'Alt+V', command: 'git.show' }, { key: 'Alt+H', command: 'git.history' }],
    SHOW_COMMIT_HISTORY: 'git.history',
    SHOW_GIT: 'git.show',
    gitDiffView: (key: string) => ({ kind: 'git-diff', target: key }),
}))
vi.mock('#lib/storage/index.js', () => ({ isFolderOnDisk: async () => git.onDisk, browserHandleOf: (folder: unknown) => folder }))

const { openGraphGit, repositoryFolder } = await import('./graph-git')

const KEY = new Uint8Array(32).fill(7)
async function protectedText(plain: string): Promise<string> {
    return protectDocumentText('', armourProtected(await sealProtected({ key: KEY, fingerprint: await keyFingerprint(KEY), plaintext: plain, writtenAt: 1_757_000_000_000 })))
}

/** A folder of files by their paths. A file set to an error cannot be read. */
function folderOf(files: Map<string, string | Error>, at = ''): FileSystemDirectoryHandle {
    const gone = () => new DOMException('gone', 'NotFoundError')
    return {
        async getDirectoryHandle(name: string) {
            const below = `${at}${name}/`
            if (![...files.keys()].some((path) => path.startsWith(below))) throw gone()
            return folderOf(files, below)
        },
        async getFileHandle(name: string) {
            const held = files.get(`${at}${name}`)
            if (held === undefined) throw gone()
            if (held instanceof Error) throw held
            return { getFile: async () => new Blob([held]) }
        },
    } as unknown as FileSystemDirectoryHandle
}

function opened(contents: Record<string, string | Error> = {}) {
    const files = new Map(Object.entries(contents))
    let conflict: { target: string } | null = null
    let save: () => Promise<void> = async () => {}
    let onChange: () => void = () => {}
    const log: string[] = []
    const registered = new Map<string, () => void>()
    const close = openGraphGit({
        root: folderOf(files),
        folder: {
            listDocuments: () => [
                { concept: 'Garden', subdir: 'pages', fileName: 'Garden.md' },
                { concept: 'Kitchen', subdir: 'pages', fileName: 'Kitchen.md' },
            ],
            flushAll: () => {
                log.push('flush')
                return save()
            },
            reconcile: async () => void log.push('reconcile'),
            onChange: (listener: () => void) => {
                onChange = listener
                return () => (onChange = () => {})
            },
        } as never,
        graphId: 'g1',
        name: '',
        commands: { register: (id: string, run: () => void) => void registered.set(id, run), execute: async (id: string) => registered.get(id)?.() } as never,
        keybindings: { add: (binding) => (log.push(`+${binding.key}`), () => void log.push(`-${binding.key}`)) },
        conflict: () => conflict,
        openDocument: (concept) => void log.push(`open ${concept}`),
        openView: (view) => void log.push(`view ${view.kind} ${view.target}`),
        showGit: () => void log.push('show'),
    })
    return {
        options: git.options as OpenGitOptions,
        files,
        log,
        registered,
        close,
        conflictIn: (target: string | null) => (conflict = target === null ? null : { target }),
        onSave: (next: () => Promise<void>) => (save = next),
        change: () => onChange(),
    }
}

beforeEach(() => Object.assign(git, { options: undefined, closed: 0, refreshed: 0, onDisk: false }))
afterEach(() => void vi.useRealTimers())

describe('saving before an operation', () => {
    it('saves every document, and goes on', async () => {
        const at = opened()
        expect(await at.options.host.settle()).toBeNull()
        expect(at.log).toContain('flush')
    })

    it('stops for a document whose save is in conflict, before saving and after', async () => {
        const at = opened()
        at.conflictIn('Garden')
        expect(await at.options.host.settle()).toBe('Finish the conflict in Garden first.')
        expect(at.log).not.toContain('flush')
        // Saving is what finds one.
        at.conflictIn(null)
        at.onSave(async () => void at.conflictIn('Kitchen'))
        expect(await at.options.host.settle()).toBe('Finish the conflict in Kitchen first.')
    })

    it('stops when a document could not be saved, with the reason', async () => {
        const at = opened()
        at.onSave(async () => {
            throw new Error('The disk is full.')
        })
        expect(await at.options.host.settle()).toBe('The disk is full.')
    })
})

describe('a protected document', () => {
    it('is one that is protected now, or in either text read', async () => {
        const secret = await protectedText('the plan')
        const at = opened({ 'pages/Garden.md': secret, 'pages/Kitchen.md': '- water the beans\n', 'notes.txt': secret })
        expect(await at.options.isProtected('pages/Garden.md', ['the plan', null])).toBe(true)
        expect(await at.options.isProtected('pages/Kitchen.md', ['one', 'two'])).toBe(false)
        expect(await at.options.isProtected('pages/Kitchen.md', ['one', secret])).toBe(true)
        expect(await at.options.isProtected('pages/Kitchen.md', [secret, null])).toBe(true)
        // A document that was removed since is one only by the texts read.
        at.files.delete('pages/Garden.md')
        expect(await at.options.isProtected('pages/Garden.md', ['the plan', null])).toBe(false)
    })

    it('is one however large it is', async () => {
        const at = opened({ 'pages/Garden.md': await protectedText('x'.repeat(3 * 1024 * 1024)) })
        expect(await at.options.isProtected('pages/Garden.md', ['the plan', 'the plan as it was'])).toBe(true)
    })

    it('is not known when the file cannot be read, and the question fails rather than say no', async () => {
        const at = opened({ 'pages/Garden.md': new DOMException('shut', 'NotReadableError') })
        await expect(at.options.isProtected('pages/Garden.md', ['the plan', null])).rejects.toThrow('shut')
    })

    it('is shown as it is kept', async () => {
        const secret = await protectedText('the plan')
        const at = opened({ 'pages/Garden.md': secret, 'picture.png': 'a\0b' })
        expect(await at.options.readWorking('pages/Garden.md')).toBe(secret)
        expect(await at.options.readWorking('picture.png')).toBeNull()
        expect(await at.options.readWorking('none.md')).toBeNull()
    })
})

describe('the graph\'s workspace', () => {
    it('lists a document by its name, and any other file by its own', () => {
        const { labelOf } = opened().options
        expect(labelOf('pages/Garden.md')).toEqual({ title: 'Garden', detail: 'pages/Garden.md' })
        expect(labelOf('assets/plan.png')).toEqual({ title: 'plan.png', detail: 'assets' })
        expect(labelOf('notes.txt')).toEqual({ title: 'notes.txt', detail: '' })
    })

    it('opens a document, and says when the file is not one', () => {
        const at = opened()
        expect(at.options.openFile('pages/Garden.md')).toBe(true)
        expect(at.options.openFile('assets/plan.png')).toBe(false)
        expect(at.log.filter((each) => each.startsWith('open'))).toEqual(['open Garden'])
    })

    it('opens the Views, and reads the folder again when Git changed it', () => {
        const at = opened()
        expect(at.options).toMatchObject({ name: 'g1', host: { id: 'g1' } })
        at.registered.get('git.show')!()
        at.options.openHistory()
        at.options.openDiff({ side: 'staged', path: 'a.md' })
        at.options.host.changed()
        expect(at.log.filter((each) => !each.startsWith('+'))).toEqual(['show', 'view commit-history repository', 'view git-diff staged:a.md', 'reconcile'])
    })

    it('reads the repository again once after a run of saves, and not after it closed', () => {
        vi.useFakeTimers()
        const at = opened()
        for (let i = 0; i < 5; i++) {
            at.change()
            vi.advanceTimersByTime(300)
        }
        expect(git.refreshed).toBe(0)
        vi.advanceTimersByTime(100)
        expect(git.refreshed).toBe(1)
        at.change()
        at.close()
        at.change()
        vi.advanceTimersByTime(10_000)
        expect(git.refreshed).toBe(1)
        expect(git.closed).toBe(1)
        expect(at.log.filter((each) => each.startsWith('-'))).toEqual(['-Alt+V', '-Alt+H'])
    })
})

describe('the folder that may be in a repository', () => {
    it('is one on disk, or one that holds a .git', async () => {
        const plain = folderOf(new Map([['a.md', 'x']]))
        const repository = folderOf(new Map([['.git/HEAD', 'x']]))
        expect(await repositoryFolder(plain)).toBeUndefined()
        expect(await repositoryFolder(repository)).toBe(repository)
        git.onDisk = true
        expect(await repositoryFolder(plain)).toBe(plain)
    })
})
