/**
 * The browser's own reader of a repository: its status, its history and a file's content at a
 * commit, over files it can only read (ADR 0201). `isomorphic-git` reads the objects and the refs.
 * The index and the folder are compared here (read-status.ts).
 */
import * as git from 'isomorphic-git'

import { type GitBlob, type GitCommit, type GitCommitDetails, type GitCommitFile, type GitLog, type GitRef, type GitStatus, GIT_CHANGES_LIMIT, blobOf } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type GitReadSource, ReaderError } from '../source'
import { type Apart, apart } from './apart'
import { type ReadCommit, readCommitObject, taggedOid } from './commit-object'
import { NewestFirst, inDateOrder } from './commit-order'
import { type IndexEntry, IndexError, readIndex } from './index-file'
import { type HeadFile, readWorkingTree } from './read-status'
import { type RepoFiles, libraryFiles } from './repo-files'
import { followedRef, shortRef } from './upstream'

const DIR = '/'
const GITDIR = '/.git'
/** Packs are read whole, so their sum is what the browser must hold. */
const MAX_PACK_BYTES = 512 * 1024 * 1024
/** Larger than the index of any repository the browser should read: it is read whole before it is parsed. */
const MAX_INDEX_BYTES = 256 * 1024 * 1024
const MAX_INDEX_ENTRIES = 100_000
/** How many symbolic refs are followed from one to the next. */
const MAX_REF_DEPTH = 8
const OID = /^[0-9a-f]{40}$/
const REF_KINDS = [['branch', 'refs/heads'], ['remote', 'refs/remotes'], ['tag', 'refs/tags']] as const

const text = new TextDecoder()
const isNotFound = (error: unknown) => (error as { code?: string } | null)?.code === 'NotFoundError'

export function createReader(files: RepoFiles): GitReadSource {
    const fs = libraryFiles(files)
    const at = { fs, dir: DIR, gitdir: GITDIR }
    // Holds the packs and their indexes, and the commits read, between reads. Let go when the packs
    // or the edge of the history change, since what is held of a pack that is gone would otherwise stay.
    let cache = {}
    let heldFor = ''
    const commits = new Map<string, ReadCommit>()
    /** The commits at the edge of a history cut short: their parents are not here. */
    let shallow: ReadonlySet<string> = new Set()

    /** The repository keeps its objects and refs in the forms the library reads. */
    async function checkFormat(): Promise<void> {
        const objects = (await git.getConfig({ ...at, path: 'extensions.objectformat' })) ?? 'sha1'
        const refs = (await git.getConfig({ ...at, path: 'extensions.refstorage' })) ?? 'files'
        if (objects !== 'sha1' || refs !== 'files') throw new ReaderError('unsupported')
    }

    async function checkPacks(): Promise<void> {
        const names = ((await files.list('.git/objects/pack')) ?? []).map((entry) => entry.name).filter((name) => name.endsWith('.pack'))
        const edge = text.decode((await files.read('.git/shallow')) ?? new Uint8Array())
        const now = [...names.sort(), edge].join('/')
        if (now !== heldFor) {
            heldFor = now
            cache = {}
            commits.clear()
            shallow = new Set(edge.split('\n'))
        }
        let size = 0
        for (const name of names) size += (await files.stat(`.git/objects/pack/${name}`))?.size ?? 0
        if (size > MAX_PACK_BYTES) throw new ReaderError('too-large')
    }

    async function checkReadable(): Promise<void> {
        const kind = await files.kind('.git')
        if (kind === 'file') throw new ReaderError('worktree')
        if (kind === null || (await files.kind('.git/HEAD')) !== 'file') throw new ReaderError('none')
        await checkFormat()
        await checkPacks()
    }

    /** Errors as the View knows them. What Git's files did not say is `unreadable`, with the library's words. */
    async function reading<T>(work: () => Promise<T>): Promise<T> {
        try {
            await checkReadable()
            return await work()
        } catch (error) {
            if (error instanceof ReaderError) throw error
            if (error instanceof IndexError) throw new ReaderError('unsupported', error.message)
            throw new ReaderError('unreadable', error instanceof Error ? error.message : String(error))
        }
    }

    const branchNow = async (): Promise<string | null> => {
        const held = text.decode((await files.read('.git/HEAD')) ?? new Uint8Array())
        return /^ref: refs\/heads\/(.+?)\s*$/.exec(held)?.[1] ?? null
    }

    /** The object a ref comes to, or null when there is no such ref. */
    async function resolve(ref: string): Promise<string | null> {
        try {
            const oid = await git.resolveRef({ ...at, ref, depth: MAX_REF_DEPTH })
            return OID.test(oid) ? oid : null
        } catch (error) {
            if (isNotFound(error)) return null
            throw error
        }
    }

    /** An object's bytes. A tag is read through to what it names. */
    async function objectAt(oid: string): Promise<{ oid: string; type: string; bytes: Uint8Array }> {
        const read = await git.readObject({ ...at, cache, oid, format: 'content' })
        const bytes = read.object as Uint8Array
        const tagged = read.type === 'tag' ? taggedOid(bytes) : null
        return tagged === null ? { oid, type: read.type, bytes } : objectAt(tagged)
    }

    /** The commit an object is, or null when it is something else. */
    async function readCommit(oid: string): Promise<ReadCommit | null> {
        const held = commits.get(oid)
        if (held) return held
        const object = await objectAt(oid)
        if (object.type !== 'commit') return null
        const read = readCommitObject(object.oid, object.bytes)
        // Git takes a commit at the edge of a history cut short as one with no parent.
        if (shallow.has(object.oid)) read.commit.parents = []
        commits.set(oid, read)
        return read
    }

    async function commitAt(oid: string): Promise<ReadCommit> {
        const read = await readCommit(oid)
        if (read === null) throw new Error(`The object ${oid} is not a commit.`)
        return read
    }
    const listedAt = async (oid: string): Promise<GitCommit> => (await commitAt(oid)).commit

    async function headFiles(oid: string | null): Promise<Map<string, HeadFile>> {
        const out = new Map<string, HeadFile>()
        if (oid === null) return out
        await git.walk({
            ...at,
            cache,
            trees: [git.TREE({ ref: (await commitAt(oid)).tree })],
            map: async (path, [entry]) => {
                if (entry && (await entry.type()) !== 'tree') out.set(path, { oid: await entry.oid(), mode: await entry.mode() })
                return true
            },
        })
        return out
    }

    async function indexNow(): Promise<{ entries: IndexEntry[]; timeMs: number }> {
        const stat = await files.stat('.git/index')
        if (stat !== null && stat.size > MAX_INDEX_BYTES) throw new ReaderError('too-large')
        const bytes = await files.read('.git/index')
        if (stat === null || bytes === null) return { entries: [], timeMs: 0 }
        const entries = readIndex(bytes)
        if (entries.length > MAX_INDEX_ENTRIES) throw new ReaderError('too-large')
        return { entries, timeMs: stat.mtimeMs }
    }

    const setting = async (path: string): Promise<string[]> => (await git.getConfigAll({ ...at, path })).map(String)

    /** `core.ignorecase`: false unless the repository's own settings say true. */
    const ignoresCase = async (): Promise<boolean> => /^(true|yes|on)$/i.test((await setting('core.ignorecase').catch(() => [])).at(-1) ?? '')

    /** The branch this one follows, and how many commits each has that the other does not. */
    async function upstreamOf(branch: string | null, head: string | null): Promise<GitStatus['upstream']> {
        if (branch === null) return null
        const remote = (await setting(`branch.${branch}.remote`)).at(-1)
        const [merge] = await setting(`branch.${branch}.merge`)
        if (!remote || !merge) return null
        const ref = followedRef(remote, merge, await setting(`remote.${remote}.fetch`))
        if (ref === null) return null
        const name = shortRef(ref)
        const theirs = await resolve(ref)
        // Before the first commit there is nothing to count from, which says nothing of the remote.
        if (theirs === null || head === null) return { name, ahead: null, behind: null, gone: head !== null }
        return { name, ...(await countApart(head, theirs)), gone: false }
    }

    /** A commit that is not here leaves the counts unknown, and the rest of the status as it is. */
    async function countApart(head: string, theirs: string): Promise<Apart> {
        try {
            return await apart(listedAt, head, theirs)
        } catch (error) {
            if (isNotFound(error)) return { ahead: null, behind: null }
            throw error
        }
    }

    async function operationNow(): Promise<GitStatus['operation']> {
        const number = async (path: string) => {
            const bytes = await files.read(`.git/${path}`)
            return bytes === null ? null : Number.parseInt(text.decode(bytes), 10) || null
        }
        if ((await files.kind('.git/rebase-merge')) !== null) return { kind: 'rebase', step: await number('rebase-merge/msgnum'), total: await number('rebase-merge/end') }
        // `git am` and a rebase by patches keep their place in one folder, and a file says which it is.
        const applying = (await files.kind('.git/rebase-apply/applying')) !== null
        if ((await files.kind('.git/rebase-apply')) !== null) return { kind: applying ? 'am' : 'rebase', step: await number('rebase-apply/next'), total: await number('rebase-apply/last') }
        for (const [file, kind] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']] as const) {
            if ((await files.kind(`.git/${file}`)) !== null) return { kind, step: null, total: null }
        }
        return null
    }

    async function status(): Promise<GitStatus> {
        const branch = await branchNow()
        const head = await resolve('HEAD')
        const index = await indexNow()
        const excluded = await files.read('.git/info/exclude')
        const tree = await readWorkingTree(files, await headFiles(head), index.entries, {
            exclude: excluded === null ? null : text.decode(excluded),
            ignorecase: await ignoresCase(),
            indexTimeMs: index.timeMs,
        })
        return {
            branch,
            head,
            upstream: await upstreamOf(branch, head),
            changes: tree.changes.slice(0, GIT_CHANGES_LIMIT),
            ignored: tree.ignored,
            nested: tree.nested,
            operation: await operationNow(),
            prefix: '',
            // The browser reads only a repository whose top is the folder.
            limit: null,
            truncated: tree.partial || tree.changes.length > GIT_CHANGES_LIMIT,
        }
    }

    /** A ref at the commit it names, or null: a symbolic ref, which repeats another, a broken one, or a tag of something else. */
    async function refAt(kind: GitRef['kind'], folder: string, name: string): Promise<GitRef | null> {
        const held = await git.resolveRef({ ...at, ref: `${folder}/${name}`, depth: 1 }).catch(() => '')
        const read = OID.test(held) ? await readCommit(held) : null
        return read === null ? null : { kind, name, oid: read.commit.oid }
    }

    /** Every branch, remote branch and tag, at the commit it names. */
    async function allRefs(): Promise<GitRef[]> {
        const refs: GitRef[] = []
        for (const [kind, folder] of REF_KINDS) {
            // A name cannot end so: it is Git's lock on a ref it is writing, or the commit a packed tag is read through to.
            const names = (await git.listRefs({ ...at, filepath: folder })).filter((name) => !/(\.lock|\^\{\})$/.test(name))
            for (const name of names) {
                const ref = await refAt(kind, folder, name)
                if (ref !== null) refs.push(ref)
            }
        }
        return refs
    }

    async function log(limit: number): Promise<GitLog> {
        const refs = await allRefs()
        const head = await resolve('HEAD')
        const queue = new NewestFirst()
        const seen = new Set<string>()
        const add = async (oid: string) => {
            if (seen.has(oid)) return
            seen.add(oid)
            queue.push(await listedAt(oid))
        }
        if (head !== null) await add(head)
        for (const ref of refs) await add(ref.oid)
        const found: GitCommit[] = []
        while (queue.size > 0 && found.length < limit) {
            const commit = queue.pop()!
            found.push(commit)
            for (const parent of commit.parents) await add(parent)
        }
        return { commits: inDateOrder(found), refs, head, branch: await branchNow(), more: queue.size > 0 }
    }

    /** A tree's entry as a file, or null: nothing there, or a folder. */
    async function fileOf(entry: git.WalkerEntry | null | undefined): Promise<HeadFile | null> {
        return entry && (await entry.type()) !== 'tree' ? { oid: await entry.oid(), mode: await entry.mode() } : null
    }

    async function sameEntry(a: git.WalkerEntry | null | undefined, b: git.WalkerEntry | null | undefined): Promise<boolean> {
        return (await a?.oid()) === (await b?.oid()) && (await a?.mode()) === (await b?.mode())
    }

    /** The files that differ between two trees. Equal folders are not read. */
    async function treeFiles(tree: string, before: string | null): Promise<GitCommitFile[]> {
        const added: Array<{ path: string; oid: string }> = []
        const deleted: Array<{ path: string; oid: string }> = []
        const out: GitCommitFile[] = []
        await git.walk({
            ...at,
            cache,
            trees: [git.TREE({ ref: tree }), ...(before === null ? [] : [git.TREE({ ref: before })])],
            map: async (path, [now, then]) => {
                const [nowFile, beforeFile] = [await fileOf(now), await fileOf(then)]
                // Null leaves a folder unread.
                if (await sameEntry(now, then)) return null
                if (nowFile && beforeFile) out.push({ path, from: null, kind: 'modified' })
                else if (nowFile) added.push({ path, oid: nowFile.oid })
                else if (beforeFile) deleted.push({ path, oid: beforeFile.oid })
                return true
            },
        })
        for (const file of added) {
            const from = deleted.findIndex((gone) => gone.oid === file.oid)
            if (from < 0) out.push({ path: file.path, from: null, kind: 'added' })
            else out.push({ path: file.path, from: deleted.splice(from, 1)[0].path, kind: 'renamed' })
        }
        for (const file of deleted) out.push({ path: file.path, from: null, kind: 'deleted' })
        return out.sort((a, b) => (a.path < b.path ? -1 : 1))
    }

    async function commitDetails(oid: string, parent: string | null): Promise<GitCommitDetails> {
        const read = await commitAt(oid)
        const before = parent === null ? null : (await commitAt(parent)).tree
        const message = read.message.replaceAll('\r', '').replace(/^\n+/, '').trimEnd()
        return { oid, message, files: await treeFiles(read.tree, before), outside: 0 }
    }

    /** The content of a file at a path of a tree, or null when the tree has no file there. */
    async function oidInTree(tree: string, path: string): Promise<string | null> {
        const [name, ...below] = path.split('/')
        const entry = (await git.readTree({ ...at, cache, oid: tree })).tree.find((each) => each.path === name)
        if (below.length === 0) return entry?.type === 'blob' ? entry.oid : null
        return entry?.type === 'tree' ? oidInTree(entry.oid, below.join('/')) : null
    }

    async function blobOidAt(rev: string, path: string): Promise<string | null> {
        if (rev === 'index') return (await indexNow()).entries.find((each) => each.path === path && each.stage === 0)?.oid ?? null
        const oid = rev === 'HEAD' ? await resolve('HEAD') : rev
        return oid === null ? null : oidInTree((await commitAt(oid)).tree, path)
    }

    /** `missing` is a path with no file there. A file whose content is not here, as in a partial clone, is an error. */
    async function blob(rev: string, path: string): Promise<GitBlob> {
        const oid = await blobOidAt(rev, path)
        if (oid === null) return { kind: 'missing' }
        try {
            return blobOf((await git.readBlob({ ...at, cache, oid })).blob)
        } catch (error) {
            if (isNotFound(error)) throw new ReaderError('unreadable', 'This copy of the repository does not have this version of the file.')
            throw error
        }
    }

    return {
        status: () => reading(status),
        log: (limit) => reading(() => log(limit)),
        commitDetails: (oid, parent) => reading(() => commitDetails(oid, parent)),
        blob: (rev, path) => reading(() => blob(rev, path)),
    }
}
