import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type Fact, declaredCondition } from '@appsoftwareltd/etherpk-extension-api'

describe('a declared condition', () => {
    it('answers as the function it replaces, whatever the facts', () => {
        // A condition built at random, with the JavaScript it stands for beside it.
        type Built = { text: string; run(facts: Record<string, Fact>): boolean }
        const truthy = (value: Fact) => value === true || (typeof value === 'number' && value !== 0) || (typeof value === 'string' && value !== '')
        const names = ['kind', 'task', 'garden.beds', 'missing']
        const leaf: fc.Arbitrary<Built> = fc.oneof(
            fc.constantFrom(...names).map((name) => ({ text: name, run: (given: Record<string, Fact>) => truthy(given[name]) })),
            fc.tuple(fc.constantFrom(...names), fc.constantFrom("'wikilink'", "'tab'", '3', '0', 'true', 'false'), fc.boolean()).map(([name, literal, equal]) => {
                const value: Fact = literal.startsWith("'") ? literal.slice(1, -1) : literal === 'true' ? true : literal === 'false' ? false : Number(literal)
                return { text: `${name} ${equal ? '==' : '!='} ${literal}`, run: (given: Record<string, Fact>) => (given[name] === value) === equal }
            }),
        )
        const { tree } = fc.letrec<{ tree: Built }>((tie) => ({
            tree: fc.oneof(
                { depthSize: 'small' },
                leaf,
                tie('tree').map((inner) => ({ text: `!(${inner.text})`, run: (given: Record<string, Fact>) => !inner.run(given) })),
                fc.tuple(tie('tree'), tie('tree'), fc.boolean()).map(([left, right, and]) => ({
                    text: `(${left.text}) ${and ? '&&' : '||'} (${right.text})`,
                    run: (given: Record<string, Fact>) => (and ? left.run(given) && right.run(given) : left.run(given) || right.run(given)),
                })),
            ),
        }))
        const given = fc.record({ kind: fc.constantFrom('wikilink', 'tab', ''), task: fc.boolean(), 'garden.beds': fc.constantFrom(0, 3, 7) }, { requiredKeys: [] })
        fc.assert(
            fc.property(tree, given, (built, set) => {
                expect(declaredCondition(built.text)(set)).toBe(built.run(set))
            }),
            { seed: 20261212, numRuns: Number(process.env.FRAME_FUZZ_RUNS ?? 500) },
        )
    })
})
