import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type FormerName, followFormerName, recordFormerName } from './former-names'

/**
 * For any sequence of renames that update the links, pages created and pages deleted, over a few
 * names that collide and differ only in case: a name a Document answers to is never led away from
 * it; a Former Name leads only to a page there is now; and a Former Name whose page is still there
 * leads to that page under its name now, the page the most recent rename away from the name moved,
 * through any chain of later renames and renames back.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.NAVIGATION_FUZZ_SEED
    return { numRuns: Number(process.env.NAVIGATION_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const NAMES = ['Garden', 'garden', 'Vegetable Garden', 'Allotment', 'Kitchen', 'KITCHEN', 'Shed']
const key = (name: string) => name.toLowerCase()

type Op = { kind: 'rename'; page: number; to: number } | { kind: 'create'; name: number } | { kind: 'delete'; page: number }

const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 5, arbitrary: fc.record({ kind: fc.constant('rename' as const), page: fc.nat(), to: fc.nat({ max: NAMES.length - 1 }) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('create' as const), name: fc.nat({ max: NAMES.length - 1 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('delete' as const), page: fc.nat() }) },
)

describe('Former Names, over any sequence of renames, creations and deletions', () => {
    it('never hide a Document, lead only to pages there are, and follow the page a name was taken from', () => {
        fc.assert(
            fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
                // The graph: each page's id and its name now. A name belongs to one page at most.
                const pages = new Map<number, string>([[0, 'Garden']])
                let nextId = 1
                const owner = (name: string) => [...pages].find(([, n]) => key(n) === key(name))
                const named = (name: string) => owner(name)?.[1] ?? null
                const formerNames = new Map<string, FormerName>()
                let clock = 0
                // The oracle: for each name, the page the most recent rename away from it moved.
                const lastLeft = new Map<string, number>()

                for (const step of ops) {
                    const ids = [...pages.keys()]
                    if (step.kind === 'create') {
                        const name = NAMES[step.name]
                        if (!named(name)) pages.set(nextId++, name)
                    } else if (step.kind === 'delete') {
                        if (ids.length > 0) pages.delete(ids[step.page % ids.length])
                    } else if (ids.length > 0) {
                        const id = ids[step.page % ids.length]
                        const from = pages.get(id)!
                        const to = NAMES[step.to]
                        // A rename onto another page's name merges the two: not modelled here.
                        const taken = owner(to)
                        if (taken && taken[0] !== id) continue
                        pages.set(id, to)
                        recordFormerName(formerNames, from, to, clock++)
                        if (key(from) !== key(to)) lastLeft.set(key(from), id)
                    }

                    for (const name of NAMES) {
                        const reached = followFormerName(formerNames, name, named)
                        // A Document answers to the name: nothing leads away from it.
                        if (named(name) !== null) expect(reached).toBeNull()
                        // What a Former Name leads to is a page there is now.
                        if (reached !== null) expect(named(reached)).toBe(reached)
                        // The page last renamed away from the name, while it is still there.
                        const left = lastLeft.get(key(name))
                        if (named(name) === null && left !== undefined && pages.has(left)) expect(reached).toBe(pages.get(left))
                    }
                }
            }),
            fuzz(500),
        )
    })
})
