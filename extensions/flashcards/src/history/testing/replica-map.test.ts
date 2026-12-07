import { describe, expect, it } from 'vitest'

import { ReplicaGroup } from './replica-map'

/**
 * The stand-in Y.Map behaves as Yjs's does in the ways the Review History relies on. If one of
 * these fails, the property tests of the protocol are testing against the wrong map.
 */
describe('ReplicaGroup', () => {
    it('gives a set made after seeing another the key, whatever the client ids', () => {
        const group = new ReplicaGroup([2, 1])
        const [high, low] = group.replicas
        high.set('garden', 'first')
        group.deliverAll()
        low.set('garden', 'second')
        group.deliverAll()
        expect(high.get('garden')).toBe('second')
        expect(low.get('garden')).toBe('second')
    })

    it('gives two sets made at the same moment to the greater client id on every replica', () => {
        const group = new ReplicaGroup([1, 2])
        const [low, high] = group.replicas
        high.set('garden', 'from the greater client')
        low.set('garden', 'from the lesser client')
        group.deliverAll()
        expect(low.get('garden')).toBe('from the greater client')
        expect(high.get('garden')).toBe('from the greater client')
    })

    it('keeps a set made while another replica removed the value it held', () => {
        const group = new ReplicaGroup([1, 2])
        const [a, b] = group.replicas
        a.set('garden', 'old')
        group.deliverAll()
        b.remove('garden')
        a.set('garden', 'new')
        group.deliverAll()
        expect(a.get('garden')).toBe('new')
        expect(b.get('garden')).toBe('new')
    })

    it('removes a value everywhere once the remove arrives', () => {
        const group = new ReplicaGroup([1, 2])
        const [a, b] = group.replicas
        a.set('garden', 'beans')
        group.deliverAll()
        b.remove('garden')
        expect(a.get('garden')).toBe('beans')
        group.deliverAll()
        expect(a.get('garden')).toBeUndefined()
        expect(a.keys()).toEqual([])
    })

    it('holds an update back until the ones it builds on arrive, and applies a delete at once', () => {
        const group = new ReplicaGroup([1, 2, 3])
        const [a, b, c] = group.replicas
        a.set('garden', 'one') // a's update 0
        a.set('garden', 'two') // a's update 1
        group.deliver(0, 2, 1)
        expect(c.get('garden')).toBeUndefined()
        expect(c.pending).toBe(1)
        group.deliver(0, 1, 0)
        b.remove('garden') // deletes 'one', which c has not got yet
        group.deliver(1, 2, 0)
        group.deliver(0, 2, 0)
        expect(c.pending).toBe(0)
        expect(c.get('garden')).toBe('two')
        group.deliverAll()
        expect(a.get('garden')).toBe('two')
        expect(b.get('garden')).toBe('two')
    })

    it('sends one transaction as one update', () => {
        const group = new ReplicaGroup([1, 2])
        const [a] = group.replicas
        a.transact(() => {
            a.set('garden', 'beans')
            a.set('kitchen', 'bread')
            a.remove('garden')
        })
        expect(a.sent).toHaveLength(1)
        expect(group.undelivered()).toEqual([{ from: 0, to: 1, index: 0 }])
    })

    it('hands out copies, so a change to a value got does not reach the map', () => {
        const group = new ReplicaGroup([1, 2])
        const [a] = group.replicas
        const value = { beans: 1 }
        a.set('garden', value)
        value.beans = 2
        ;(a.get('garden') as { beans: number }).beans = 3
        expect(a.get('garden')).toEqual({ beans: 1 })
    })
})
