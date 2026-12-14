/**
 * A rebase the Git Bridge may continue.
 *
 * What is left to do of a rebase is a file in `.git`, and one of the things it can name is a program
 * to run. So the Git Bridge continues only a rebase that its own pull or continue left stopped, as
 * it left it, and only while every step left picks a commit. A rebase that applies patches keeps
 * options for another program too, so the Git Bridge starts none (`rebase.backend`) and continues none.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const STEPS = new Set(['pick', 'p', 'reword', 'r', 'edit', 'e', 'squash', 's', 'fixup', 'f', 'drop', 'd', 'noop', 'break', 'b', 'label', 'l', 'reset', 't', 'merge', 'm', 'update-ref', 'u'])
const STRATEGIES = new Set(['ort', 'recursive', 'resolve', 'octopus', 'ours', 'subtree'])

function text(path: string): string | null {
    try {
        return readFileSync(path, 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
    }
}

function files(dir: string, under = ''): string[] {
    let names: string[]
    try {
        names = readdirSync(join(dir, under)).sort()
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    }
    return names.flatMap((name) => {
        const path = under === '' ? name : `${under}/${name}`
        return statSync(join(dir, path)).isDirectory() ? files(dir, path) : [path]
    })
}

/** The stopped rebase as it is now, or null with none. */
export function rebaseFingerprint(gitDir: string): string | null {
    const dir = join(gitDir, 'rebase-merge')
    const found = files(dir)
    if (found.length === 0) return null
    const hash = createHash('sha256')
    for (const path of found) hash.update(`${path}\0`).update(createHash('sha256').update(readFileSync(join(dir, path))).digest())
    return hash.digest('hex')
}

/** Whether every step of it is one of Git's own that runs no program. A step this does not know is not. */
export function runsNoProgram(gitDir: string, signs: boolean): boolean {
    const steps = ['git-rebase-todo', 'done'].flatMap((name) => (text(join(gitDir, 'rebase-merge', name)) ?? '').split('\n'))
    const known = steps.every((step) => step.trim() === '' || step.trim().startsWith('#') || STEPS.has(step.trim().split(/\s/)[0]))
    const strategy = text(join(gitDir, 'rebase-merge', 'strategy'))
    // Git runs a program named after a strategy that is not one of its own.
    // The person's key signs what it names, so it is there only where their settings sign a commit.
    const signing = text(join(gitDir, 'rebase-merge', 'gpg_sign_opt'))
    if (text(join(gitDir, 'rebase-merge', 'strategy_opts')) !== null || (signing !== null && (!signs || signing.trim() !== '-S'))) return false
    return known && (strategy === null || STRATEGIES.has(strategy.trim()))
}
