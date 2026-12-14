import { describe, expect, it } from 'vitest'

import type { GitOp } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { failure } from './errors'

const fail = (op: GitOp, stderr: string, stdout = '') => failure(op, { code: 1, stderr, stdout: Buffer.from(stdout) })

describe('what a failed command means', () => {
    it('is read from Git\'s words', () => {
        for (const [op, words, code] of [
            ['fetch', "fatal: transport 'ext' not allowed", 'transport-refused'],
            ['push', 'fatal: could not read Username for https://example.com: terminal prompts disabled', 'sign-in-needed'],
            ['pull', 'git@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'sign-in-needed'],
            ['push', ' ! [rejected]        main -> main (fetch first)', 'push-refused'],
            ['switch', 'error: Your local changes to the following files would be overwritten by checkout:\n\tplan.md\nPlease commit', 'would-overwrite'],
            ['create-branch', "fatal: a branch named 'main' already exists", 'branch-exists'],
            ['pull', 'fatal: Need to specify how to reconcile divergent branches.', 'diverged'],
            ['pull', 'There is no tracking information for the current branch.', 'no-upstream'],
            ['fetch', "fatal: '/x' does not appear to be a git repository", 'no-remote'],
            ['commit', '*** Please tell me who you are.', 'identity-needed'],
            ['continue', 'error: Committing is not possible because you have unmerged files.', 'conflicts'],
            ['pull', 'fatal: You have not concluded your merge (MERGE_HEAD exists).', 'in-progress'],
            ['stage', "fatal: Unable to create '/x/.git/index.lock': File exists.", 'lock'],
            ['stage', 'fatal: anything else', 'failed'],
        ] as const) expect([words, fail(op, words).code]).toEqual([words, code])
        expect(fail('commit', '', 'On branch main\nnothing to commit, working tree clean').code).toBe('nothing-staged')
        expect(fail('pull', '', 'CONFLICT (content): Merge conflict in plan.md').code).toBe('conflicts')
    })

    it('is not read from what a hook wrote', () => {
        for (const words of ['Authentication failed is not a heading', 'eslint: rule foo already exists', 'lint: 3 lines would be overwritten by the formatter', 'a message must not say [rejected]', 'CONFLICT (of style): tabs']) {
            expect([words, fail('commit', words).code]).toEqual([words, 'failed'])
            expect(fail('amend', `check:\n  ${words}`).code).toBe('failed')
        }
        expect(fail('push', 'pre-push: identity: Please tell me who you are').code).toBe('failed')
    })

    it('keeps Git\'s words, without a password', () => {
        const error = fail('push', "fatal: unable to access 'https://sam:pass-word@example.com/x.git/'")
        expect(error.message).toBe("fatal: unable to access 'https://…@example.com/x.git/'")
        expect(fail('stage', 'x'.repeat(9_000)).message).toHaveLength(4_000)
    })

    it('names every file that would be overwritten, however long the list', () => {
        const names = Array.from({ length: 300 }, (_, i) => `a rather long folder name/note ${i}.md`)
        expect(fail('switch', `error: Your local changes to the following files would be overwritten by checkout:\n${names.map((name) => `\t${name}`).join('\n')}`).names).toEqual(names)
    })
})
