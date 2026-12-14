import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { blockWords } from '../block-link'
import { taskFingerprint } from '../task-reference'
import { foldFingerprint } from '../view/augmentations/fold-memory'
import { namedBullets, nodeLine, nodePlaces, ownIds } from './named-nodes'
import { readMapBlock } from './map-block'
import { nodeTree } from './node-tree'
import { newWrittenId, withoutWrittenId, withWrittenId, writtenIdOf, writtenIdsOf } from './written-id'

describe('a written id (ADR 0238)', () => {
    it('is a space, a caret and five lowercase letters or digits ending the line', () => {
        expect(writtenIdOf('- Tomatoes ^k3j9a')).toBe('k3j9a')
        expect(writtenIdOf('- [[Wheelbarrow]] ^w9x3f  ')).toBe('w9x3f')
        expect(writtenIdOf('- Tomatoes ^k3j9ab')).toBeNull()
        expect(writtenIdOf('- Tomatoes ^K3J9A')).toBeNull()
        expect(writtenIdOf('- Tomatoes^k3j9a')).toBeNull()
        expect(writtenIdOf('- 2 ^ 3 is eight')).toBeNull()
    })

    it('is left out of the words a fingerprint reads, on the first line only', () => {
        expect(withoutWrittenId('- Tomatoes ^k3j9a')).toBe('- Tomatoes')
        expect(withoutWrittenId('- Tomatoes ^k3j9a\n  note ^b2n6d')).toBe('- Tomatoes\n  note ^b2n6d')
    })

    it('replaces any id the line had', () => {
        expect(withWrittenId('- Tomatoes ^k3j9a', 'p0q2z')).toBe('- Tomatoes ^p0q2z')
        expect(withWrittenId('- Tomatoes  ', 'p0q2z')).toBe('- Tomatoes ^p0q2z')
    })

    it('written then left out gives the line back, less trailing spaces, and a bullet with no words still a bullet', () => {
        const lineArb = fc.oneof(fc.string({ maxLength: 30 }), fc.constantFrom('-', '- ', '  - ', '- [ ]', '- [x] ', '-  ', '- ^k3j9a'))
        fc.assert(
            fc.property(lineArb.filter((s) => !s.includes('\n')), (line) => {
                const id = newWrittenId(new Set())
                expect(writtenIdOf(withWrittenId(line, id))).toBe(id)
                const trimmed = withoutWrittenId(line).replace(/[ \t]+$/, '')
                const bare = /^[ \t]*-( \[.\])?$/.test(trimmed)
                expect(withoutWrittenId(withWrittenId(line, id))).toBe(bare ? `${trimmed} ` : trimmed)
            }),
            { seed: 20261210, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    it('a new id is none of those taken', () => {
        let n = 0
        const values = [0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0]
        expect(newWrittenId(new Set(['aaaaa']), () => values[n++ % values.length])).toBe('naaaa')
    })

    it('a new id starts with a letter, so no reader of the block takes it for a number', () => {
        expect(newWrittenId(new Set(), () => 0.999)).toBe('z9999')
    })
})

describe('a bullet with no words and an id', () => {
    it('reads as an empty bullet, and still as a bullet, without its id', () => {
        expect(withoutWrittenId('- ^k3j9a')).toBe('- ')
        expect(withoutWrittenId('  - [ ] ^k3j9a')).toBe('  - [ ] ')
        expect(withoutWrittenId('-  ^k3j9a')).toBe('- ')
        expect(withoutWrittenId('- Beans ^k3j9a')).toBe('- Beans')
    })
})

describe('every fingerprint reads a bullet without its written id (ADR 0238, amending ADR 0016, 0191, 0209)', () => {
    it('a block link’s words', () => {
        expect(blockWords('  - Tomatoes ^k3j9a')).toBe(blockWords('  - Tomatoes'))
        expect(blockWords('- [ ] #P2 Sharpen the spade ^w9x3f')).toBe(blockWords('- [ ] #P2 Sharpen the spade'))
    })

    it('a Task Reference’s fingerprint', async () => {
        expect(await taskFingerprint('#P2 Sharpen the spade ^w9x3f')).toBe(await taskFingerprint('#P2 Sharpen the spade'))
    })

    it('a Fold’s fingerprint, on every line of its path', () => {
        expect(foldFingerprint('Garden ^b2n6d\nTomatoes ^k3j9a')).toBe(foldFingerprint('Garden\nTomatoes'))
    })
})

describe('a run of written ids: a bullet two devices named while apart', () => {
    it('every id of the run is the bullet’s, and the last is the one new records use', () => {
        expect(writtenIdsOf('- Tomatoes ^k3j9a ^w9x3f')).toEqual(['k3j9a', 'w9x3f'])
        expect(writtenIdOf('- Tomatoes ^k3j9a ^w9x3f')).toBe('w9x3f')
        expect(writtenIdsOf('- Tomatoes ^k3j9a and ^w9x3f')).toEqual(['w9x3f'])
        expect(writtenIdsOf('- Tomatoes')).toEqual([])
    })

    it('the whole run is left out of the words a fingerprint reads', () => {
        expect(withoutWrittenId('- Tomatoes ^k3j9a ^w9x3f')).toBe('- Tomatoes')
        expect(withoutWrittenId('- ^k3j9a ^w9x3f')).toBe('- ')
        expect(blockWords('- Tomatoes ^k3j9a ^w9x3f')).toBe(blockWords('- Tomatoes'))
    })

    it('a place under either id is the bullet’s, and the one under the last id counts', () => {
        const lines = ['- Garden', '  - Beans ^b2n6d ^w9x3f', '', '```mindmap.map', '- {place: w9x3f, v: 1, px: 3, py: 4}', '- {place: b2n6d, v: 9, px: 1, py: 2}', '```']
        const named = namedBullets(lines)
        expect(nodeLine(named, 'b2n6d')).toBe(1)
        expect(nodeLine(named, 'w9x3f')).toBe(1)
        expect([...nodePlaces(readMapBlock(lines), named, lines)]).toEqual([[1, { x: 3, y: 4 }]])
        expect(nodeTree(lines).byLine.get(1)!.id).toBe('w9x3f')
    })
})

describe('an id two bullets carry: a block copied, pasted or made from a Template', () => {
    const lines = ['- Garden', '  - Beans ^b2n6d', '  - Beans ^b2n6d', '- Shed ^s2222 ^b2n6d']

    it('is the first one’s in the page', () => {
        const named = namedBullets(lines)
        expect(nodeLine(named, 'b2n6d')).toBe(1)
        expect(ownIds(named, lines[1], 1)).toEqual(['b2n6d'])
        expect(ownIds(named, lines[2], 2)).toEqual([])
        expect(ownIds(named, lines[3], 3)).toEqual(['s2222'])
    })

    it('leaves the copies with no id of their own', () => {
        expect(nodeTree(lines).nodes.map((node) => node.id)).toEqual([null, 'b2n6d', null, 's2222'])
    })
})
