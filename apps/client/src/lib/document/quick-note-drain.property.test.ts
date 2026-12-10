import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { DocumentCreatingStore } from './draft'
import { drainHeldQuickNotes, type DrainDeps } from './quick-note-drain'
import { drainLock, placedLog } from './quick-note-outbox'
import { entryHoldsNote, placeQuickNote } from './quick-note-place'
import type { QuickNote } from './quick-notes'
import type { EditorDocument } from './types'

/**
 * The drain of [[Held Quick Note]]s (ADR 0230) over any held list, with the tab closing at any step
 * of any drain. Whatever happens: no note is lost (it is held, or in the journal as stored), none is
 * stored in the journal twice, and each lands in the entry of the day it was written. Drains run in
 * two tabs, each with its own copy of the held list. Once a drain
 * runs to its end, every note this device moves is in the journal, and every other device's is held.
 *
 * The model of the same protocol, with two devices and two tabs, is spec/quick-note-drain.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

class Closed extends Error {}

/** Days named by the instant's first eight digits, so no time zone decides a run. */
const dayOf = (createdAt: number) => {
    const digits = String(createdAt).slice(0, 8)
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
}

/**
 * A device's storage: journal entries as stored, the writes made since the last store (lost when
 * the tab closes), the held list and the drain's record, which `localStorage` writes at once.
 */
function device(notes: QuickNote[]) {
    const stored = new Map<string, string>()
    let pending = new Map<string, string>()
    const held = [...notes]
    /** Each tab's own copy of the held list: it hears another tab's removals only when `hear` says so. */
    const views = [[...notes], [...notes]]
    const items = new Map<string, string>()
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
    const text = (day: string) => pending.get(day) ?? stored.get(day)
    const store: DocumentCreatingStore = {
        open(target): EditorDocument {
            return {
                id: target,
                getText: () => text(target) ?? '',
                applyChange(change) {
                    const current = text(target) ?? ''
                    pending.set(target, current.slice(0, change.from) + change.insert + current.slice(change.to))
                },
                subscribe: () => () => {},
            }
        },
        whenReady: async () => {},
        async createPage() {
            throw new Error('not a page')
        },
        async createJournal(date, body = '') {
            if (text(date) !== undefined) throw new Error('exists')
            pending.set(date, body)
            return date
        },
    }
    /** Tab `tab`'s copy of the list catches up with the relay's. */
    function hear(tab: number) {
        views[tab] = views[tab].filter((note) => held.some((h) => h.id === note.id))
    }
    /** A drain in tab `tab`, which closes at the `closeAt`th step of the drain, or never. */
    function deps(closeAt: number | null, tab = 0): DrainDeps {
        let steps = 0
        const step = () => {
            steps += 1
            if (closeAt !== null && steps === closeAt) {
                pending = new Map()
                throw new Closed()
            }
        }
        return {
            device: 'device-a',
            held: {
                list: () => [...views[tab]],
                async remove(ids) {
                    step()
                    for (const id of ids) {
                        for (const list of [held, views[tab]]) {
                            const at = list.findIndex((n) => n.id === id)
                            if (at >= 0) list.splice(at, 1)
                        }
                    }
                },
            },
            async place(note) {
                step()
                const placed = await placeQuickNote({ store, sameConcept: (c) => (name) => name === c, template: async () => null, dayOf }, note)
                step()
                return placed
            },
            async stored() {
                step()
                for (const [day, entry] of pending) stored.set(day, entry)
                pending = new Map()
                // The tab can close the moment the write is stored, before the drain hears so.
                step()
            },
            inJournal: async (note) => entryHoldsNote(stored.get(dayOf(note.createdAt)) ?? '', note, (c) => (name) => name === c, dayOf(note.createdAt)),
            log: placedLog('graph-1', storage),
            lock: drainLock('graph-1', undefined),
        }
    }
    /** How many times each note's words are in the stored entry of its own day, and in any other. */
    function count(note: QuickNote): { own: number; elsewhere: number } {
        const words = `- ${note.text}`
        const times = (entry: string | undefined) => (entry ?? '').split('\n').filter((line) => line.trim() === words).length
        let elsewhere = 0
        for (const [day, entry] of stored) if (day !== dayOf(note.createdAt)) elsewhere += times(entry)
        return { own: times(stored.get(dayOf(note.createdAt))), elsewhere }
    }
    return { held, deps, hear, count }
}

const heldNote = fc.record({
    day: fc.constantFrom('20261207', '20261209', '20261210'),
    hour: fc.integer({ min: 10, max: 23 }),
    device: fc.constantFrom('device-a', 'device-b', undefined),
    under: fc.option(fc.constantFrom('Garden', 'Kitchen'), { nil: undefined }),
})

const heldList = fc.array(heldNote, { minLength: 1, maxLength: 6 }).map((drafts) =>
    drafts.map(
        (draft, i): QuickNote => ({
            id: `n${i}`,
            text: `note ${i} about the beans`,
            createdAt: Number(`${draft.day}${draft.hour}`),
            ...(draft.device ? { device: draft.device } : {}),
            ...(draft.under ? { under: draft.under } : {}),
        }),
    ),
)

describe('draining held quick notes', () => {
    it('loses no note, stores none twice, puts each in its own day, and moves all of this device\'s once a drain finishes', async () => {
        // Each drain runs in one of two tabs, whose copies of the held list hear the other's removals
        // only now and then, and may close at any step.
        const drainStep = fc.record({ tab: fc.constantFrom(0, 1), closeAt: fc.option(fc.integer({ min: 1, max: 20 }), { nil: null }), hear: fc.boolean() })
        await fc.assert(
            fc.asyncProperty(heldList, fc.array(drainStep, { maxLength: 6 }), async (notes, drains) => {
                const a = device(notes)
                const check = () => {
                    for (const note of notes) {
                        const { own, elsewhere } = a.count(note)
                        expect(elsewhere).toBe(0)
                        expect(own).toBeLessThanOrEqual(1)
                        // Never lost: still held, or in its own day's entry as stored.
                        expect(own === 1 || a.held.some((h) => h.id === note.id)).toBe(true)
                    }
                }
                for (const { tab, closeAt, hear } of drains) {
                    if (hear) a.hear(tab)
                    await drainHeldQuickNotes(a.deps(closeAt, tab)).catch((error: unknown) => {
                        if (!(error instanceof Closed)) throw error
                    })
                    check()
                }
                // A drain that runs to its end, in a tab that has heard every removal.
                a.hear(0)
                await drainHeldQuickNotes(a.deps(null))
                check()
                for (const note of notes) {
                    const moves = note.device === undefined || note.device === 'device-a'
                    expect(a.count(note).own).toBe(moves ? 1 : 0)
                    expect(a.held.some((h) => h.id === note.id)).toBe(!moves)
                }
            }),
            fuzz(300),
        )
    })
})
