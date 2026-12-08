import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type AssetByteReadiness, type AssetDeleteInputs, planAssetDelete, planFileDelete } from './asset-delete'

const runs = Number(process.env.STORAGE_FUZZ_RUNS ?? 300)
const seed = 20261208

const situation = fc.record({
    indexed: fc.boolean(),
    documents: fc.array(fc.constantFrom('Garden', 'Watering', 'Soil', 'Compost'), { maxLength: 4 }),
    quickNotes: fc.nat(2),
    hidden: fc.nat(2),
    locked: fc.nat(2),
    readiness: fc.constantFrom<AssetByteReadiness>({ ready: true }, { ready: false, reason: 'offline' }, { ready: false, reason: 'behind' }),
    own: fc.constantFrom<0 | 1>(0, 1),
    permanent: fc.boolean(),
})

describe('a delete a person asks for, over many graphs', () => {
    it('is refused only offline, or for a permanent delete while the index builds; and is allowed wherever the automatic rule allows it', async () => {
        await fc.assert(
            fc.asyncProperty(situation, async (s) => {
                const shared: AssetDeleteInputs = {
                    usage: async () => (s.indexed ? { references: s.documents.length, documents: s.documents.map((concept) => ({ concept, kind: 'page' as const, references: 1 })) } : null),
                    protectedUsage: async () => ({ references: s.hidden, documents: Array.from({ length: s.hidden }, (_, n) => ({ concept: `Vault ${n}`, kind: 'page' as const, references: 1 })), locked: s.locked, unread: 0 }),
                    readiness: async () => s.readiness,
                    ownReferences: s.own,
                    quickNoteReferences: () => s.quickNotes,
                }
                const person = await planFileDelete({ ...shared, permanent: s.permanent })
                const automatic = await planAssetDelete(shared)

                const offline = !s.readiness.ready && s.readiness.reason === 'offline'
                const waits = s.permanent && !s.indexed
                expect(person.allowed).toBe(!offline && !waits)
                if (!person.allowed) expect(person.blockedBy).toBe(waits ? 'index-building' : 'offline')
                // Never stricter than the rule that deletes on its own.
                if (automatic.deleteBytes) expect(person.allowed).toBe(true)
                // A link is told, never a refusal: every reference past the delete's own is a link.
                if (s.indexed && person.allowed) {
                    const references = s.documents.length + s.quickNotes + s.hidden
                    expect(person.references).toBe(references)
                    expect(person.linked).toBe(references > s.own)
                    expect(person.usageKnown).toBe(true)
                }
            }),
            { numRuns: runs, seed },
        )
    })
})
