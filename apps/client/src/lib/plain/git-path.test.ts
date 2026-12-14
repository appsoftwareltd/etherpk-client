import { describe, expect, it } from 'vitest'

import type { FolderTreeAdapter } from './folder-tree-adapter'
import { createMemoryTreeAdapter } from './memory-tree-adapter'
import { isGitPath } from './plain-path'
import { createWebTreeAdapter } from './web-tree-adapter'

/** A handle nothing may be asked of: a refused write must not reach it. */
const untouched = new Proxy({} as FileSystemDirectoryHandle, {
    get: (_target, name) => {
        throw new Error(`the folder was asked for ${String(name)}`)
    },
})

describe('Git\'s own directory', () => {
    it('is any part of a path called .git, however it is written', () => {
        for (const path of ['.git', '.git/config', 'inner/.git/hooks/pre-commit', '.GIT/x', 'a/.Git']) expect(isGitPath(path), path).toBe(true)
        for (const path of ['', '.gitignore', '.github/x.yml', 'a/git/x', 'my.git/x', '.gitattributes']) expect(isGitPath(path), path).toBe(false)
    })

    const adapters: Array<[string, FolderTreeAdapter]> = [
        ['a directory handle', createWebTreeAdapter(untouched)],
        ['memory', createMemoryTreeAdapter({ now: () => 1, seed: { '.git/config': 'x', 'a.md': 'x' } })],
    ]
    for (const [name, tree] of adapters) {
        it(`is never written, moved or removed through ${name}`, async () => {
            for (const work of [
                () => tree.write('.git/hooks/pre-commit', new Uint8Array()),
                () => tree.createDirectory('.git/hooks'),
                () => tree.remove('.git'),
                () => tree.remove('inner/.git/config'),
                () => tree.move('.git/config', 'config.txt'),
                () => tree.move('a.md', '.git/config'),
            ]) {
                await expect(work()).rejects.toMatchObject({ name: 'NotAllowedError' })
            }
        })
    }
})
