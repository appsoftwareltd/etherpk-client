import { isAbsolute, join, sep } from 'node:path'

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { homePath } from './home-path'

const RUNS = Number(process.env.GIT_FUZZ_RUNS ?? 300)
const SEED = 20_261_216

const HOME = join(sep, 'home', 'sam')
/** Paths of the shapes a person types, with `~` in each place it can be. */
const part = fc.oneof(fc.constantFrom('~', '~sam', 'src', 'garden notes', '.', '..', ''), fc.string({ maxLength: 8 }))
const typed = fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.array(part, { maxLength: 5 }).map((parts) => parts.join('/')),
    fc.array(part, { maxLength: 5 }).map((parts) => `/${parts.join('/')}`),
)
/** Whether `~` is the whole of the path's first part. */
const startsAtHome = (path: string) => path === '~' || path.startsWith('~/') || path.startsWith(`~${sep}`)

describe('homePath', () => {
    it('changes a path only when ~ is the whole of its first part', () => {
        fc.assert(
            fc.property(typed, (path) => {
                if (!startsAtHome(path)) expect(homePath(path, HOME)).toBe(path)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('gives a whole path that the shell would give for the same path with no quotes', () => {
        fc.assert(
            fc.property(typed, (rest) => {
                const read = homePath(`~/${rest}`, HOME)
                expect(isAbsolute(read)).toBe(true)
                expect(read).toBe(join(HOME, rest))
                // Read a second time, as when a path was already made whole, it stays as it is.
                expect(homePath(read, HOME)).toBe(read)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
