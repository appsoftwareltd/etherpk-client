import { describe, expect, it } from 'vitest'

import { followedRef, shortRef } from './upstream'

describe('the ref that holds the branch another follows', () => {
    it.each([
        ['+refs/heads/*:refs/remotes/origin/*', 'refs/heads/main', 'refs/remotes/origin/main'],
        ['refs/heads/*:refs/remotes/origin/*', 'refs/heads/deep/er', 'refs/remotes/origin/deep/er'],
        ['+refs/heads/main:refs/remotes/origin/kept', 'refs/heads/main', 'refs/remotes/origin/kept'],
        ['+refs/heads/main:refs/remotes/origin/kept', 'refs/heads/mainly', null],
        ['+refs/heads/*-draft:refs/remotes/drafts/*', 'refs/heads/plan-draft', 'refs/remotes/drafts/plan'],
        ['+refs/heads/*-draft:refs/remotes/drafts/*', 'refs/heads/plan', null],
        ['+refs/heads/ab*ba:refs/remotes/x/*', 'refs/heads/aba', null],
        ['+refs/heads/*:refs/remotes/$&/*', 'refs/heads/$&', 'refs/remotes/$&/$&'],
        ['refs/heads/*', 'refs/heads/main', null],
        ['+refs/heads/*:refs/remotes/origin/*', 'refs/tags/v1', null],
    ])('%s keeps %s at %s', (spec, merge, kept) => {
        expect(followedRef('origin', merge, [spec])).toBe(kept)
    })

    it('is the first that keeps it, and its own in this repository', () => {
        expect(followedRef('origin', 'refs/heads/b', ['+refs/heads/a:refs/remotes/o/a', '+refs/heads/*:refs/remotes/all/*'])).toBe('refs/remotes/all/b')
        expect(followedRef('origin', 'refs/heads/b', [])).toBeNull()
        expect(followedRef('.', 'refs/heads/b', [])).toBe('refs/heads/b')
    })

    it('is printed short', () => {
        expect(['refs/heads/a/b', 'refs/remotes/origin/main', 'refs/tags/v1', 'refs/other/x', 'main'].map(shortRef)).toEqual(['a/b', 'origin/main', 'v1', 'other/x', 'main'])
    })
})
