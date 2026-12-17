import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { inDefaultOrder, PRIMARY_VIEW_ORDER } from './residents'

/**
 * The Views extensions add to the Primary Sidebar are listed in a default order, whatever order
 * the catalogue has them in. So for any catalogue: every View is listed exactly once, the Views
 * that come with EtherPK are in the order of `PRIMARY_VIEW_ORDER` and ahead of every other, and
 * the others keep the order they came in, so installing an extension moves nothing.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SIDEBAR_FUZZ_SEED
    return { numRuns: Number(process.env.SIDEBAR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261217 : Number(seed) }
}

/** A catalogue: some of the Views that come with EtherPK and some installed ones, in any order. */
const catalogue = fc
    .tuple(fc.subarray([...PRIMARY_VIEW_ORDER]), fc.uniqueArray(fc.stringMatching(/^[a-z]{3,6}\.[a-z]{3,6}$/), { maxLength: 5 }))
    .chain(([bundled, installed]) => fc.shuffledSubarray([...bundled, ...installed.filter((kind) => !PRIMARY_VIEW_ORDER.includes(kind))], { minLength: bundled.length + installed.filter((kind) => !PRIMARY_VIEW_ORDER.includes(kind)).length }))

describe('the default order of the Primary Sidebar_s extension Views', () => {
    it('lists every View once, the bundled ones first in their order, and the others as they came', () => {
        fc.assert(
            fc.property(catalogue, (kinds) => {
                const ordered = inDefaultOrder(kinds.map((kind) => ({ kind }))).map((view) => view.kind)

                expect([...ordered].sort()).toEqual([...kinds].sort())
                const bundled = ordered.filter((kind) => PRIMARY_VIEW_ORDER.includes(kind))
                const others = ordered.filter((kind) => !PRIMARY_VIEW_ORDER.includes(kind))
                expect(ordered).toEqual([...bundled, ...others])
                expect(bundled).toEqual(PRIMARY_VIEW_ORDER.filter((kind) => kinds.includes(kind)))
                expect(others).toEqual(kinds.filter((kind) => !PRIMARY_VIEW_ORDER.includes(kind)))
            }),
            fuzz(300),
        )
    })
})
