/**
 * The Protected Document wrapper over a real Folder graph store, under any order of pages made,
 * renamed, deleted, opened and typed into over a few names. The wrapper keeps one editor
 * document per name, so the rule is that a name always reaches the document that holds it now:
 *
 *   - what an editor opens for a name is what the store opens for it, and holds that page's text;
 *   - every keystroke reaches the file of the page it was typed into, and no other file, a
 *     rename made while it waits for its autosave included.
 *
 * The oracle is a list of pages, each with the words it was made with and the words typed into it.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { conceptKey } from '../../storage/fs/identity'
import { createFilesystemDocumentStore } from '../../storage/fs/filesystem-store'
import { createMemoryDirectoryAdapter } from '../../storage/fs/memory-adapter'
import { createProtectedDocumentStore } from './protected-store'

function runs(count: number) {
    const seed = process.env.PROTECTED_STORE_FUZZ_SEED
    return { numRuns: Number(process.env.PROTECTED_STORE_FUZZ_RUNS ?? count), seed: seed === undefined ? 20261209 : Number(seed) }
}

const NAMES = ['Garden', 'Shed', 'Kitchen', 'Pantry']

type Step =
    | { kind: 'create'; name: string }
    | { kind: 'rename'; from: string; to: string }
    | { kind: 'delete'; name: string }
    | { kind: 'type'; name: string }

const name = fc.constantFrom(...NAMES)
const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('create' as const), name }),
    fc.record({ kind: fc.constant('rename' as const), from: name, to: name }),
    fc.record({ kind: fc.constant('delete' as const), name }),
    fc.record({ kind: fc.constant('type' as const), name }),
)

/** A page as the oracle has it: the words it was made with, and every word typed into it since. */
interface Page {
    words: string[]
}

describe('the wrapper reaches the page that holds a name now (Folder graph)', () => {
    it('under any order of pages made, renamed, deleted, opened and typed into', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), async (steps) => {
                const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
                await adapter.ensureSkeleton()
                const conflicts: string[] = []
                const inner = createFilesystemDocumentStore(adapter, { autosaveMs: 5, onConflict: (c) => conflicts.push(c.target) })
                await inner.scan()
                const store = createProtectedDocumentStore(inner, { encrypt: async (text) => text, decryptEnvelope: async (text) => text })

                const holder = new Map<string, Page>() // by concept key
                let word = 0
                const fresh = () => `word${++word}`

                /** Open `name` as an editor does, and check it shows the page that holds the name. */
                const opened = async (name: string) => {
                    const doc = store.open(name)
                    await inner.whenReady(name)
                    const page = holder.get(conceptKey(name))!
                    expect(doc.getText()).toBe(inner.open(name).getText())
                    for (const one of page.words) expect(doc.getText()).toContain(one)
                    return doc
                }

                for (const one of steps) {
                    if (one.kind === 'create') {
                        if (holder.has(conceptKey(one.name))) continue
                        const page = { words: [fresh()] }
                        await inner.createPage(one.name, `- ${page.words[0]}\n`)
                        holder.set(conceptKey(one.name), page)
                        await opened(one.name)
                    } else if (one.kind === 'rename') {
                        // Onto a free name: a rename onto a taken one is a Merge, which this does not judge.
                        const page = holder.get(conceptKey(one.from))
                        if (!page || holder.has(conceptKey(one.to))) continue
                        // No flush first: typing still waiting for its autosave goes with the page.
                        await inner.renamePage(one.from, one.to, { strategy: 'rewrite' })
                        holder.delete(conceptKey(one.from))
                        holder.set(conceptKey(one.to), page)
                    } else if (one.kind === 'delete') {
                        if (!holder.has(conceptKey(one.name))) continue
                        await inner.deleteDocument(one.name)
                        holder.delete(conceptKey(one.name))
                    } else {
                        const page = holder.get(conceptKey(one.name))
                        if (!page) continue
                        const doc = await opened(one.name)
                        const typed = fresh()
                        const end = doc.getText().length
                        doc.applyChange({ from: end, to: end, insert: `- ${typed}\n` })
                        page.words.push(typed)
                    }
                }

                await inner.flushAll()
                expect(conflicts).toEqual([])
                const all = [...holder.values()].flatMap((page) => page.words)
                for (const [key, page] of holder) {
                    const entry = inner.listDocuments().find((e) => e.key === key)!
                    const file = (await adapter.read(entry.subdir, entry.fileName)).text
                    for (const one of page.words) expect(file).toContain(one)
                    for (const other of all) if (!page.words.includes(other)) expect(file).not.toMatch(new RegExp(`\\b${other}\\b`))
                }
            }),
            runs(300),
        )
    })
})
