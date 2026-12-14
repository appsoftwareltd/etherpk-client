import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { GitChange, GitChangeKind, GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

import {
    STATE_ORDER, amendQuestion, apartWords, canDiscard, changedListings, deletedSide, discardOf, discardQuestion, foldersAbove, hasConflictMarkers, inStageAll, isNamable, labelIn, marksOf, moreOutside,
    pathsToStage, pathsToUnstage, sameRefs, sections, servedLabel, stateOf, toPushWords,
} from './model'

const change = (path: string, staged: GitChangeKind | null, unstaged: GitChangeKind | null, from: string | null = null): GitChange => ({ path, from, staged, unstaged })
const status = (changes: GitChange[], extra: Partial<GitStatus> = {}): GitStatus => ({
    branch: 'main', head: null, upstream: null, changes, ignored: [], nested: [], operation: null, prefix: '', limit: null, truncated: false, ...extra,
})

describe('a file\'s state', () => {
    it('is what the folder holds now, and a new or renamed file stays so when edited', () => {
        expect(stateOf(change('a', null, 'modified'))).toBe('modified')
        expect(stateOf(change('a', 'modified', 'deleted'))).toBe('deleted')
        expect(stateOf(change('a', 'added', 'modified'))).toBe('added')
        expect(stateOf(change('a', 'renamed', 'modified', 'b'))).toBe('renamed')
        expect(stateOf(change('a', null, 'untracked'))).toBe('untracked')
        expect(stateOf(change('a', null, 'conflicted'))).toBe('conflicted')
        expect(stateOf(change('a', 'modified', null))).toBe('modified')
    })
})

describe('marks', () => {
    it('are by the folder\'s own paths, and leave out what is outside it', () => {
        const marks = marksOf(status([change('guide/a.md', null, 'modified'), change('other.md', null, 'modified')], { prefix: 'guide/', ignored: ['guide/build/', 'dist/'], nested: ['guide/inner'] }))
        expect([...marks.files]).toEqual([['a.md', 'modified']])
        expect(marks.isIgnored('build')).toBe(true)
        expect(marks.isIgnored('build/deep/x.js')).toBe(true)
        expect(marks.isIgnored('building')).toBe(false)
        expect(marks.isIgnored('dist')).toBe(false)
        expect([...marks.nested]).toEqual(['inner'])
    })

    const part = fc.constantFrom('a', 'b', 'c', 'notes', 'deep')
    const path = fc.array(part, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/'))
    const side = fc.constantFrom<GitChangeKind>('modified', 'deleted', 'added', 'renamed', 'untracked', 'conflicted')
    const changes = fc.uniqueArray(fc.tuple(path, side), { selector: ([at]) => at, maxLength: 12 }).map((list) => list.map(([at, kind]) => change(at, null, kind)))

    it('give a folder the strongest state of the files in it, and no folder without one', () => {
        fc.assert(
            fc.property(changes, (list) => {
                const marks = marksOf(status(list))
                for (const [folder, state] of marks.folders) {
                    const inside = list.filter((each) => each.path.startsWith(`${folder}/`)).map(stateOf)
                    expect(inside.length).toBeGreaterThan(0)
                    expect(state).toBe(STATE_ORDER.find((each) => inside.includes(each)))
                }
                for (const each of list) for (const folder of foldersAbove(each.path)) expect(marks.folders.has(folder)).toBe(true)
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 300), seed: 20_261_123 },
        )
    })

    it('filtered to what changed, list exactly the changed files and the folders above them', () => {
        fc.assert(
            fc.property(changes, (list) => {
                // One name cannot be a file and a folder at once.
                const real = list.filter((each) => !list.some((other) => other.path.startsWith(`${each.path}/`)))
                const listings = changedListings(marksOf(status(real)))
                const files: string[] = []
                const folders: string[] = []
                for (const [dir, entries] of listings) for (const entry of entries) (entry.kind === 'file' ? files : folders).push(dir === '' ? entry.name : `${dir}/${entry.name}`)
                expect(files.sort()).toEqual(real.map((each) => each.path).sort())
                expect(folders.sort()).toEqual([...new Set(real.flatMap((each) => foldersAbove(each.path)))].sort())
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 300), seed: 20_261_123 },
        )
    })
})

describe('the Git View\'s lists', () => {
    it('hold a file changed on both sides twice, and each in order', () => {
        const both = change('b.md', 'modified', 'modified')
        const { staged, changes } = sections(status([both, change('a.md', 'added', null), change('c.md', null, 'untracked')]))
        expect(staged.map((each) => each.path)).toEqual(['a.md', 'b.md'])
        expect(changes.map((each) => each.path)).toEqual(['b.md', 'c.md'])
    })

    it('unstage both paths of a rename', () => {
        expect(pathsToUnstage([change('new.md', 'renamed', null, 'old.md'), change('a.md', 'modified', null)])).toEqual(['new.md', 'old.md', 'a.md'])
        expect(pathsToUnstage([change('new.md', 'renamed', 'modified', 'old.md')])).toEqual(['new.md', 'old.md'])
    })

    it('stage the old path of a rename only while the rename itself is not staged', () => {
        // The index has no old path any more, and Git refuses a path it does not have.
        expect(pathsToStage([change('garden.md', 'renamed', 'modified', 'plan.md'), change('list.md', null, 'modified')])).toEqual(['garden.md', 'list.md'])
        expect(pathsToStage([change('garden.md', null, 'renamed', 'plan.md')])).toEqual(['garden.md', 'plan.md'])
    })

    it('leave a conflict, and a name that is not text, out of Stage all', () => {
        expect([change('a', null, 'modified'), change('b', null, 'conflicted'), change('c\uFFFD.md', null, 'untracked'), change('d', null, 'renamed', 'e\uFFFD')].filter(inStageAll).map((each) => each.path)).toEqual(['a'])
        expect([isNamable(change('c\uFFFD.md', null, 'untracked')), isNamable(change('c.md', null, 'untracked'))]).toEqual([false, true])
    })
})

describe('conflict markers', () => {
    it('are a whole conflict as Git writes one', () => {
        expect(hasConflictMarkers('a\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> side\nb\n')).toBe(true)
        expect(hasConflictMarkers('<<<<<<< HEAD\r\nours\r\n=======\r\ntheirs\r\n>>>>>>> side\r\n')).toBe(true)
        // A heading underlined in Markdown, and a diff someone pasted a part of.
        expect(hasConflictMarkers('Title\n=======\n')).toBe(false)
        expect(hasConflictMarkers('<<<<<<< HEAD\nours\n')).toBe(false)
        expect(hasConflictMarkers('<<<<<<< HEAD\nours\n=======\ntheirs\n')).toBe(false)
        expect(hasConflictMarkers('<<<<<<< HEAD\nours\n>>>>>>> side\n')).toBe(false)
        expect(hasConflictMarkers('  <<<<<<< HEAD\n=======\n>>>>>>> side\n')).toBe(false)
    })
})

describe('a discard', () => {
    it('deletes what was never committed, puts the rest back, and leaves a conflict alone', () => {
        expect(discardOf([change('a', null, 'modified'), change('b', null, 'deleted'), change('c', null, 'untracked'), change('d', null, 'conflicted')])).toEqual({ tracked: ['a', 'b'], untracked: ['c'] })
    })

    it('is not offered for a file the index has no content of, nor for a name that is not text', () => {
        expect((['added', 'renamed', 'conflicted'] as const).map((kind) => canDiscard(change('a', null, kind)))).toEqual([false, false, false])
        expect(discardOf([change('later.md', null, 'added'), change('x\uFFFD', null, 'untracked')])).toEqual({ tracked: [], untracked: [] })
        expect((['modified', 'deleted', 'untracked'] as const).map((kind) => canDiscard(change('a', null, kind)))).toEqual([true, true, true])
    })

    it('says what is lost', () => {
        const edited = (path: string) => change(path, null, 'modified')
        const deleted = (path: string) => change(path, null, 'deleted')
        const fresh = (path: string) => change(path, null, 'untracked')
        expect(discardQuestion([fresh('x/report.md')])).toEqual({ title: 'Delete report.md?', message: 'The file was never committed and cannot be restored.', confirm: 'Delete', destructive: true })
        expect(discardQuestion([fresh('a'), fresh('b')])).toMatchObject({ title: 'Delete 2 files?', message: 'The files were never committed and cannot be restored.' })
        expect(discardQuestion(['a', 'b', 'c'].map(edited))).toEqual({ title: 'Discard changes to 3 files?', message: 'Edits to the files are lost and cannot be restored.', confirm: 'Discard changes', destructive: true })
        expect(discardQuestion([edited('notes/a.md'), fresh('b'), fresh('c'), change('d', null, 'conflicted')])).toMatchObject({ title: 'Discard changes to a.md?', message: 'Edits to the file are lost and cannot be restored. 2 files that have never been committed are deleted.' })
        // A deleted file is put back: nothing of it is lost.
        expect(discardQuestion([deleted('notes/a.md')])).toEqual({ title: 'Restore a.md?', message: 'The deleted file is put back.', confirm: 'Restore', destructive: false })
        expect(discardQuestion([deleted('a'), deleted('b')])).toMatchObject({ title: 'Restore 2 files?', message: 'The deleted files are put back.' })
        expect(discardQuestion([deleted('a'), edited('b')]).message).toBe('Edits to 1 file are lost and cannot be restored. 1 deleted file is put back.')
        expect(discardQuestion([deleted('notes/a.md'), fresh('b')])).toMatchObject({ title: 'Discard changes to a.md?', message: '1 deleted file is put back. 1 file that has never been committed is deleted.' })
    })
})

describe('the branch it follows', () => {
    const upstream = (ahead: number | null, behind: number | null, gone = false) => ({ upstream: { name: 'origin/main', ahead, behind, gone }, limit: null })

    it('is said with the numbers that are known, and no others', () => {
        expect(apartWords(upstream(3, 2))).toBe('3 to push, 2 to pull (origin/main)')
        expect(apartWords(upstream(0, 0))).toBe('Up to date with origin/main')
        expect(apartWords(upstream(null, 2))).toBe('2 to pull (origin/main)')
        expect(apartWords(upstream(0, null))).toBe('Follows origin/main')
        expect(apartWords(upstream(null, null))).toBe('Follows origin/main')
        expect(apartWords({ upstream: null, limit: null })).toBeNull()
    })

    it('is said to be gone when the remote has it no more', () => {
        expect(apartWords(upstream(null, null, true))).toBe('This branch follows origin/main, which is not on the remote any more.')
    })

    it('has the last commit, as far as is known, before an amend', () => {
        expect(amendQuestion(upstream(0, 4))).toEqual({
            title: 'Amend a commit that was pushed?',
            message: 'The last commit is already in origin/main. After the commit is amended, your branch and origin/main differ, and a push is refused until you pull.',
            confirm: 'Amend',
        })
        expect(amendQuestion(upstream(null, null))).toEqual({
            title: 'Amend the last commit?',
            message: 'The last commit can already be in origin/main. After a pushed commit is amended, your branch and origin/main differ, and a push is refused until you pull.',
            confirm: 'Amend',
        })
        expect([amendQuestion(upstream(1, 0)), amendQuestion(upstream(null, null, true)), amendQuestion({ upstream: null })]).toEqual([null, null, null])
    })
})

describe('one of the Git Bridge\'s folders', () => {
    const served = (id: string, name: string, parent: string | null, number: number) => ({ id, name, parent, number, hooks: false, probe: { names: '', files: {} } })

    it('is named as far as it takes to tell it from the others', () => {
        const alone = served('a', 'garden', null, 1)
        const work = served('b', 'handbook', 'work', 2)
        const home = served('c', 'handbook', 'home', 3)
        const twin = served('d', 'handbook', 'work', 4)
        expect([alone, work, home].map((each) => servedLabel(each, [alone, work, home]))).toEqual(['garden', 'work/handbook', 'home/handbook'])
        expect([work, home, twin].map((each) => servedLabel(each, [alone, work, home, twin]))).toEqual(['work/handbook, number 2 in the terminal', 'home/handbook', 'work/handbook, number 4 in the terminal'])
    })
})

describe('two reads of the history', () => {
    const log = (head: string, refs: Array<[string, string]>, commits = 0) => ({
        head, branch: 'main', more: false,
        refs: refs.map(([name, oid]) => ({ kind: 'branch' as const, name, oid })),
        commits: Array.from({ length: commits }, (_, at) => ({ oid: String(at), parents: [], author: 'Sam', time: at, subject: 'x' })),
    })

    it('are of one history while its branches, tags and commit checked out are the same', () => {
        const held = log('a', [['main', 'a'], ['side', 'b']], 900)
        expect(sameRefs(held, log('a', [['side', 'b'], ['main', 'a']], 1))).toBe(true)
        expect(sameRefs(held, log('a', [['main', 'a'], ['side', 'c']], 1))).toBe(false)
        expect(sameRefs(held, log('a', [['main', 'a']], 1))).toBe(false)
        expect(sameRefs(held, log('b', [['main', 'a'], ['side', 'b']], 1))).toBe(false)
    })
})

describe('a deleted file', () => {
    it('shows the side of its change that is there', () => {
        const at = status([change('a', null, 'deleted'), change('b', 'deleted', null)])
        expect([deletedSide(at, 'a'), deletedSide(at, 'b'), deletedSide(null, 'a')]).toEqual(['unstaged', 'staged', 'staged'])
    })
})

describe('a limited folder', () => {
    const limited = (toPush: number | null, outsideToPush: number | null, upstream: GitStatus['upstream'] = null) => ({ upstream, limit: { repository: 'app', toPush, outsideToPush } })

    it('says what a push would send, when some of it is of other files', () => {
        expect(toPushWords(limited(3, 1))).toBe('3 commits to push. 1 of the commits changed files outside this folder.')
        expect(toPushWords(limited(3, 3))).toBe('3 commits to push. All of the commits changed files outside this folder.')
        expect(toPushWords(limited(1, 1))).toBe('1 commit to push. The commit changed files outside this folder.')
        expect(toPushWords(limited(3, 0))).toBeNull()
        expect(toPushWords({ limit: null })).toBeNull()
    })

    it('says so when the numbers are not known', () => {
        expect(toPushWords(limited(null, null))).toBe('The number of commits to push is not known. The commits can include changes to files outside this folder.')
        expect(toPushWords(limited(3, null))).toBe('3 commits to push. How many of the commits changed files outside this folder is not known.')
        expect(toPushWords(limited(1, null))).toBe('1 commit to push. Whether the commit changed files outside this folder is not known.')
        expect(toPushWords(limited(null, 2))).toBe('The number of commits to push is not known. 2 of the commits changed files outside this folder.')
        expect([toPushWords(limited(0, null)), toPushWords(limited(null, 0))]).toEqual([null, null])
    })

    it('says it once, beside what there is to pull', () => {
        const upstream = { name: 'origin/main', ahead: 3, behind: 2, gone: false }
        expect(apartWords(limited(3, 0, upstream))).toBe('3 to push, 2 to pull (origin/main)')
        expect(apartWords(limited(3, 1, upstream))).toBe('2 to pull (origin/main)')
        expect(apartWords(limited(3, 1, { ...upstream, behind: 0 }))).toBeNull()
        expect(apartWords(limited(3, null, upstream))).toBe('2 to pull (origin/main)')
        expect(apartWords({ upstream, limit: null })).toBe('3 to push, 2 to pull (origin/main)')
        expect(apartWords({ upstream: { ...upstream, ahead: 0, behind: 0 }, limit: null })).toBe('Up to date with origin/main')
        expect(apartWords({ upstream: null, limit: null })).toBeNull()
    })

    it('counts the files of a commit it does not show', () => {
        expect([0, 1, 3].map(moreOutside)).toEqual([null, '1 more file outside this folder', '3 more files outside this folder'])
    })

    it('is ignored whole where the repository ignores it', () => {
        const marks = marksOf(status([], { prefix: 'build/notes/', ignored: ['build/notes/'] }))
        expect([marks.isIgnored('a.md'), marks.isIgnored('b/a.md')]).toEqual([true, true])
        expect(marksOf(status([], { prefix: 'build/notes/', ignored: ['build/notes/b/'] })).isIgnored('a.md')).toBe(false)
    })
})

describe('a changed file\'s label', () => {
    // As a Folder Graph names one: by its own path in the folder.
    const labelOf = (path: string) => (path === 'pages/Kitchen.md' ? { title: 'Kitchen', detail: path } : { title: path.slice(path.lastIndexOf('/') + 1), detail: path.slice(0, Math.max(0, path.lastIndexOf('/'))) })
    const limit = { repository: 'app', toPush: 0, outsideToPush: 0 }

    it('is by the folder\'s own path, at the top of a repository and in a limited folder', () => {
        expect(labelIn({ prefix: '', limit: null }, 'pages/Kitchen.md', labelOf)).toEqual({ title: 'Kitchen', detail: 'pages/Kitchen.md' })
        expect(labelIn({ prefix: 'notes/', limit }, 'notes/pages/Kitchen.md', labelOf)).toEqual({ title: 'Kitchen', detail: 'pages/Kitchen.md' })
        expect(labelIn({ prefix: 'notes/', limit }, 'notes/a.md', labelOf)).toEqual({ title: 'a.md', detail: '' })
        expect(labelIn(null, 'a.md', labelOf)).toEqual({ title: 'a.md', detail: '' })
    })

    it('says where in the repository with the whole of it, and takes a file outside for no document', () => {
        const whole = { prefix: 'notes/', limit: null }
        expect(labelIn(whole, 'notes/pages/Kitchen.md', labelOf)).toEqual({ title: 'Kitchen', detail: 'notes/pages/Kitchen.md' })
        expect(labelIn(whole, 'notes/a.md', labelOf)).toEqual({ title: 'a.md', detail: 'notes' })
        expect(labelIn(whole, 'pages/Kitchen.md', labelOf)).toEqual({ title: 'Kitchen.md', detail: 'pages' })
    })
})
