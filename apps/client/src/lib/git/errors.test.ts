import { describe, expect, it, vi } from 'vitest'

import { type GitBridgeError, gitErrorCodes } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { BridgeGone, GitBridgeFailure } from './bridge/connection'
import { READER_WORDS, canFinish, describeFailure, describeGitError, gitWords, limitedOperation, operationWords, partDone } from './errors'
import { ReaderError, readerRefusals } from './source'

const error = (code: GitBridgeError['code'], detail = '', names: string[] = [], count: number | null = null): GitBridgeError => ({ code, detail, names, count })

describe('what went wrong, in words', () => {
    it('is a whole sentence for every code, with no code and no contraction in it', () => {
        for (const code of gitErrorCodes) {
            const words = describeGitError('commit', error(code, '', [], 3))
            expect(words, code).toMatch(/^[A-Z0-9].*\.$/s)
            expect(words).not.toContain(code.includes('-') ? code : '§')
            expect(words).not.toMatch(/\b\w+n't\b|;|—/)
        }
    })

    it('names the hook, the file and what to do', () => {
        expect(describeGitError('commit', error('hooks-off', '', ['pre-commit']))).toBe(
            'This repository has a pre-commit hook, and hooks are off for this folder. The commit was not created. Start the Git Bridge with hooks allowed for this folder, or use a terminal.',
        )
        expect(describeGitError('switch', error('would-overwrite', '', ['plan.md']))).toContain('your changes to plan.md would be overwritten')
        expect(describeGitError('switch', error('would-overwrite', '', ['a', 'b']))).toContain('your changes to 2 files')
    })

    it('says what a folder\'s limit refused, and what to do', () => {
        const staged = (count: number, op: 'commit' | 'amend' = 'commit') => describeGitError(op, error('staged-outside', '', [], count))
        expect(staged(3)).toBe('3 files outside this folder are staged, so the commit was not created. Unstage those files or commit from a terminal.')
        expect(staged(1)).toBe('1 file outside this folder is staged, so the commit was not created. Unstage the file or commit from a terminal.')
        expect(staged(3, 'amend')).toBe('3 files outside this folder are staged, so the commit was not changed. Unstage those files or amend the commit from a terminal.')
        expect(describeGitError('amend', error('amend-outside'))).toBe('The last commit changed files outside this folder, so the commit was not changed. Amend the commit from a terminal.')
        expect(describeGitError('pull', error('limited'))).toBe('Nothing was pulled. EtherPK is limited to this folder. To use the whole repository, start the Git Bridge with --whole-repository for this folder.')
        expect(describeGitError('commit', error('operation-limited'))).toBe('The commit was not created, because a merge or a rebase is not finished. Finish the merge or the rebase from a terminal, or start the Git Bridge with --whole-repository for this folder.')
        expect(limitedOperation('rebase')).toBe('You can fix and stage files in this folder. Finish the rebase from a terminal, or start the Git Bridge with --whole-repository for this folder.')
    })

    it('names both branches of a push that would go elsewhere, and how to say where', () => {
        expect(describeGitError('push', error('push-elsewhere', '', ['roses', 'origin/main']))).toBe(
            'The branch roses follows origin/main, so nothing was pushed. To push to a branch named roses, run git push -u origin roses in a terminal. To choose another branch to follow, use git branch --set-upstream-to.',
        )
        expect(describeGitError('push', error('push-elsewhere'))).toBe('This branch follows a branch of another name, so nothing was pushed. Choose the branch to push to in a terminal with git push.')
    })

    it('leaves what was started elsewhere to a terminal', () => {
        expect(describeGitError('continue', error('started-elsewhere'))).toBe('EtherPK continues only a merge, or a rebase that EtherPK started and nothing else changed. Finish the operation in a terminal.')
        expect(describeGitError('stage', error('nested-repository', '', ['guide/inner']))).toBe('The changes were not staged, because guide/inner is a repository of its own, with settings EtherPK does not check. Use a terminal.')
    })

    it('suggests git init only where the Git Bridge found no repository', () => {
        for (const code of gitErrorCodes) expect(describeGitError('status', error(code)).includes('git init'), code).toBe(code === 'no-repository')
    })

    it('is words for whatever was thrown: never a code, and never the error itself', () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        expect(describeFailure('log', new GitBridgeFailure(error('timeout')))).toBe('The history could not be read, because Git took too long. Try again from a terminal.')
        expect(describeFailure('commit-details', new GitBridgeFailure(error('not-approved')))).toContain('type approve')
        expect(describeFailure('branches', new GitBridgeFailure(error('failed', 'fatal: bad thing')))).toBe('The branches could not be read. Git said: bad thing')
        expect(describeFailure('push', new BridgeGone('x'))).toContain('The Git Bridge stopped before it answered.')
        expect(describeFailure('push', new BridgeGone('x', true))).toContain('EtherPK disconnected')
        for (const reason of readerRefusals) expect(describeFailure('log', new ReaderError(reason, 'ENOENT'))).toBe(READER_WORDS[reason])
        expect(logged).not.toHaveBeenCalled()
        expect(describeFailure('blob', new TypeError('x is not a function'))).toBe('The changes could not be read. Reload EtherPK, then check what was done.')
        expect(logged).toHaveBeenCalledTimes(1)
        logged.mockRestore()
    })

    it('says what stopped part way, how far it was, and the way out of it', () => {
        expect(operationWords({ kind: 'rebase', step: 2, total: 5 }, false)).toBe('Rebase in progress, 2 of 5. Fix and stage the files marked with !, then press Continue.')
        expect(operationWords({ kind: 'merge', step: null, total: null }, true)).toContain('Merge in progress. You can fix and stage files in this folder. Finish the merge from a terminal')
        for (const limited of [true, false]) {
            expect(operationWords({ kind: 'am', step: 1, total: 3 }, limited)).toBe('Applying patches stopped, 1 of 3. Finish applying the patches in a terminal with git am --continue, or stop with git am --abort.')
            for (const kind of ['am', 'cherry-pick', 'revert'] as const) expect(canFinish({ kind, step: null, total: null }, limited)).toBe(false)
            expect(operationWords({ kind: 'cherry-pick', step: null, total: null }, limited)).toBe('Cherry-pick in progress. Finish the cherry-pick in a terminal with git cherry-pick --continue, or stop with git cherry-pick --abort.')
        }
        expect([canFinish({ kind: 'merge', step: null, total: null }, false), canFinish({ kind: 'merge', step: null, total: null }, true)]).toEqual([true, false])
    })

    it('says how much of a list was done, for what is sent in parts', () => {
        expect(partDone('stage', 2_000, 3_000)).toEqual({ done: '2,000 of 3,000 paths were staged. ', doing: 'The others were not staged' })
        expect(partDone('push', 0, 0)).toEqual({ done: '', doing: undefined })
    })

    it('gives Git\'s own words when there are no better ones, less its advice', () => {
        expect(gitWords('hint: try this\nfatal: bad thing\n\nerror: worse\n')).toBe('bad thing worse')
        expect(describeGitError('fetch', error('failed', 'fatal: bad thing'))).toBe('Nothing was fetched. Git said: bad thing')
    })
})
